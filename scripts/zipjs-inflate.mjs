import { createInflateState, initInflate, inflateStep } from 'filens:zipjs-inflate-kernel';

const outputBytes = 64 * 1024;
const emptyInput = new Uint8Array();

export class Inflate {
  constructor({ raw = false } = {}) {
    this.stream = createInflateState();
    if (initInflate(this.stream, raw ? -15 : 47) !== 0) throw new Error('Could not initialize DEFLATE reader.');
  }

  onError(error) { throw error; }

  push(input, final) {
    const stream = this.stream;
    if (!stream || (!input.length && !final)) return;
    stream.next_in = input.length ? input : emptyInput;
    stream.next_in_index = 0;
    stream.avail_in = input.length;
    do {
      if (!stream.avail_out) {
        stream.next_out = new Uint8Array(outputBytes);
        stream.next_out_index = 0;
        stream.avail_out = outputBytes;
      }
      const status = inflateStep(stream, 0);
      if (status !== 0 && status !== 1 && !(status === -5 && stream.avail_in === 0)) {
        this.stream = undefined;
        this.onError(new Error(stream.msg || 'Invalid DEFLATE data.'));
        return;
      }
      if (stream.next_out_index && (!stream.avail_out || status === 1)) {
        this.onData(stream.next_out.subarray(0, stream.next_out_index));
      }
      if (status === 1) {
        this.stream = undefined;
        return;
      }
    } while (stream.avail_in || !stream.avail_out);
    if (final) {
      this.stream = undefined;
      this.onError(new Error('Truncated DEFLATE data.'));
    }
  }
}

export function inflate(bytes) {
  const reader = new Inflate(), chunks = [];
  let size = 0;
  reader.onData = chunk => { chunks.push(chunk); size += chunk.length; };
  reader.push(bytes, true);
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

export default { Inflate, inflate };
