import { parentPort } from 'node:worker_threads';
import { gzipAsync } from '@gfx/zopfli';
import { joinGzipParts } from './preview-gzip-parts.mjs';

parentPort.once('message', async ({ bytes, bootstrapBytes, assetIterations, iterations, checksum }) => {
  try {
    const assets = await gzipAsync(bytes.subarray(0, bootstrapBytes), { numiterations: assetIterations, blocksplittingmax: 0 });
    const body = await gzipAsync(bytes.subarray(bootstrapBytes), { numiterations: iterations, blocksplittingmax: 0 });
    parentPort.postMessage({ bytes: joinGzipParts(Buffer.from(assets), Buffer.from(body), bytes.length, checksum) });
  } catch (error) { parentPort.postMessage({ error: String(error) }); }
});
