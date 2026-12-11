import type { EmbeddingCapability, EmbeddingRequest, InferenceClient } from '@filens/core/inference';
import { createWasmCoreRunner, type WasmCoreRunnerOptions } from './wasi-runner';

export type SearchMode = 'bm25' | 'exact' | 'files' | 'glob' | 'vector' | 'hybrid';

export interface SearchSource {
  readonly path: string;
  readonly relativePath?: string;
  readonly text: string;
  readonly textOnly?: boolean;
  readonly sha256?: string;
  readonly complete: boolean;
  readonly layout?: object | null;
  readonly document?: object | null;
  readonly archive?: object | null;
  readonly warnings?: readonly string[];
}

export interface SearchRequest {
  readonly query: string;
  readonly files: readonly SearchSource[];
  readonly mode?: SearchMode;
  readonly limit?: number;
  readonly maxChunks?: number;
  readonly signal?: AbortSignal;
}

export interface SearchExcerpt {
  readonly id: string;
  readonly text: string;
  readonly score: number;
  readonly startByte: number;
  readonly endByte: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly blocks: readonly Record<string, unknown>[];
  readonly layout: {
    readonly blocks: readonly Record<string, unknown>[];
    readonly pages: readonly Record<string, unknown>[] | null;
    readonly images: readonly Record<string, unknown>[] | null;
  };
}

export interface SearchResult {
  readonly version: string;
  readonly method: 'bm25-exact' | 'filename-bm25' | 'filename-glob' | 'literal' | 'vector-cosine' | 'bm25-vector-rrf';
  readonly semantic: boolean;
  readonly query: string;
  readonly indexedFiles: number;
  readonly matchedFiles: number;
  readonly returnedFiles: number;
  readonly chunks: number;
  readonly complete: boolean;
  readonly truncated: boolean;
  readonly noLexicalMatch?: boolean;
  readonly embeddingModel?: EmbeddingCapability['model'];
  readonly results: readonly {
    readonly path: string;
    readonly sha256: string | null;
    readonly score: number;
    readonly sourceComplete: boolean;
    readonly archive?: object;
    readonly warnings: readonly string[];
    readonly excerpts: readonly SearchExcerpt[];
  }[];
}

export interface WasmSearchOptions extends Pick<WasmCoreRunnerOptions, 'wasm' | 'simdWasm' | 'fetch'> {
  readonly inference?: Pick<InferenceClient, 'getCapabilities' | 'embedBatches'>;
}

const MAX_CORPUS_BYTES = 64 * 1024 * 1024;
const MAX_VECTOR_CHUNKS = 4096;
const MAX_FLOATS_PER_BATCH = 262_144;
const CORPUS = '/work/corpus.json';
const OPTIONS = '/work/options.json';
const RESULT = '/work/result.json';

/** Searches an extracted corpus using the optional converter-text WASM. */
export function createWasmSearchClient({ inference, ...options }: WasmSearchOptions) {
  const run = createWasmCoreRunner({
    ...options,
    imports: { filens_text: { host_call: () => { throw new Error('Corpus search requires only extracted text.'); } } }
  });

  async function invoke<T>(corpus: Uint8Array, signal?: AbortSignal, vectorOptions?: { maxChunks: number; scores?: number[] }): Promise<T> {
    const args = ['converter-text', '--operation', 'search-text', '--input', CORPUS,
      '--output', '/work/output', '--source', 'json', '--target', 'text', '--result', RESULT];
    const files: Record<string, Uint8Array> = { [CORPUS]: corpus };
    if (vectorOptions) {
      args.push('--options', OPTIONS);
      files[OPTIONS] = encode(vectorOptions);
    }
    let output: Uint8Array | undefined;
    try {
      const result = await run({ args, files, readFiles: [RESULT], signal, sensitive: true });
      output = result.files[RESULT];
      if (!output) throw new Error(`Text WASM returned no search result (exit ${result.exitCode}).`);
      const wire = JSON.parse(new TextDecoder().decode(output)) as { ok: boolean; payload?: T; errorMessage?: string };
      if (!wire.ok || !wire.payload) throw new Error(wire.errorMessage || 'Text WASM rejected the search.');
      return wire.payload;
    } finally {
      output?.fill(0);
      files[OPTIONS]?.fill(0);
    }
  }

  return {
    async search({ query, files, mode = 'bm25', limit = 10, maxChunks = 256, signal }: SearchRequest): Promise<SearchResult> {
      signal?.throwIfAborted();
      const queryBytes = new TextEncoder().encode(query);
      const queryBytesLength = queryBytes.length;
      queryBytes.fill(0);
      if (!query.trim() || query.length > 4096 || queryBytesLength > 4096
          || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new RangeError('Expected a non-empty UTF-8 query of up to 4096 bytes and a result limit from 1 to 100.');
      }
      let size = 0;
      for (const file of files) {
        size += file.text.length;
        if (size > MAX_CORPUS_BYTES) throw new RangeError('Search corpus exceeds 64 MiB.');
      }
      const corpus = encode({ query, files, mode, limit, format: 'json' });
      try {
        if (corpus.length > MAX_CORPUS_BYTES) throw new RangeError('Search corpus exceeds 64 MiB.');
        if (mode !== 'vector' && mode !== 'hybrid') {
          return (await invoke<{ search: SearchResult }>(corpus, signal)).search;
        }
        if (!Number.isInteger(maxChunks) || maxChunks < 1 || maxChunks > MAX_VECTOR_CHUNKS) {
          throw new RangeError('Vector chunk limit must be from 1 to 4096.');
        }
        const embedding = inference?.getCapabilities().embedding;
        if (!inference || embedding?.status !== 'available') {
          throw new Error(`Embedding provider is ${embedding?.status ?? 'missing'}.`);
        }
        const { chunks } = await invoke<{ chunks: string[] }>(corpus, signal, { maxChunks });
        if (!Array.isArray(chunks) || chunks.length > maxChunks) {
          throw new Error('Text WASM is missing shared search chunk support.');
        }
        const scores = await scoreChunks(inference, embedding.capability, query, chunks, signal);
        const { search } = await invoke<{ search: SearchResult }>(corpus, signal, { maxChunks, scores });
        return { ...search, embeddingModel: embedding.capability.model };
      } finally {
        corpus.fill(0);
      }
    }
  };
}

function encode(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

async function scoreChunks(
  inference: NonNullable<WasmSearchOptions['inference']>, capability: EmbeddingCapability,
  query: string, chunks: readonly string[], signal?: AbortSignal
): Promise<number[]> {
  if (!chunks.length) return [];
  const { model, limits } = capability;
  const maxItems = Math.min(limits.maxItems, Math.floor(MAX_FLOATS_PER_BATCH / model.dimensions));
  if (!Number.isSafeInteger(maxItems) || maxItems < 1 || !Number.isSafeInteger(limits.maxTextBytes) || limits.maxTextBytes < 1) {
    throw new RangeError('Embedding capability exceeds the search batch budget.');
  }
  const encoder = new TextEncoder();
  const batches: EmbeddingRequest[] = [{ kind: 'query', texts: [query] }];
  let texts: string[] = [];
  let bytes = 0;
  for (const chunk of chunks) {
    const encodedChunk = encoder.encode(chunk);
    const length = encodedChunk.length;
    encodedChunk.fill(0);
    if (length > limits.maxTextBytes) throw new RangeError('Embedding provider cannot accept a shared chunk within its byte limit.');
    if (texts.length === maxItems || bytes + length > limits.maxTextBytes) {
      batches.push({ kind: 'document', texts });
      texts = [];
      bytes = 0;
    }
    texts.push(chunk);
    bytes += length;
  }
  if (texts.length) batches.push({ kind: 'document', texts });

  let queryVector: Float32Array | undefined;
  let queryNorm = 0;
  const scores: number[] = [];
  try {
    await inference.embedBatches(batches, result => {
      if (result.model.id !== model.id || result.model.version !== model.version
          || result.model.dimensions !== model.dimensions || result.model.normalization !== model.normalization) {
        throw new Error('Embedding model changed during the search.');
      }
      if (!queryVector) {
        queryVector = result.vectors[0];
        queryNorm = Math.sqrt(queryVector.reduce((sum, value) => sum + value * value, 0));
        return;
      }
      for (const vector of result.vectors) {
        try {
          let dot = 0;
          let squaredNorm = 0;
          for (let i = 0; i < vector.length; i++) {
            dot += queryVector[i] * vector[i];
            squaredNorm += vector[i] * vector[i];
          }
          const norm = queryNorm * Math.sqrt(squaredNorm);
          scores.push(norm ? Math.min(1, Math.max(-1, dot / norm)) : 0);
        } finally {
          vector.fill(0);
        }
      }
    }, signal);
  } finally {
    queryVector?.fill(0);
  }
  if (scores.length !== chunks.length) throw new Error('Embedding provider did not score all shared chunks.');
  return scores;
}
