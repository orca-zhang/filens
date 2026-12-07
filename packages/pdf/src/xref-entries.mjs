const XREF_GROUP_SIZE = 256;
// An exact double holds 35 offset bits, 16 generation bits and two bits for type and presence.
const XREF_OFFSET_STRIDE = 2 ** 35;
const XREF_ARRAY_LIMIT = 0xffffffff;

function packXRefEntry(offset, gen, type) {
  return offset >= 0 && offset < XREF_OFFSET_STRIDE && gen >= 0 && gen <= 0xffff
    ? (gen * 4 + type + 1) * XREF_OFFSET_STRIDE + offset : 0;
}

function xrefEntry(offset, gen, type) {
  return { offset, gen, type, free: type === 0, uncompressed: type === 1 };
}

export class PdfXRefEntries {
  #sparse = new Map();
  #groups = new Map();
  length = 0;

  get(index) {
    const group = this.#groups.get(Math.floor(index / XREF_GROUP_SIZE));
    const code = typeof group === 'object' ? group[index % XREF_GROUP_SIZE] : 0;
    if (!code) return this.#sparse.get(index);
    const header = Math.floor(code / XREF_OFFSET_STRIDE);
    return xrefEntry(code % XREF_OFFSET_STRIDE, header >>> 2, (header & 3) - 1);
  }

  set(index, offset, gen, type, keepExisting = false) {
    const key = Math.floor(index / XREF_GROUP_SIZE), slot = index % XREF_GROUP_SIZE;
    if (index < 0 || index >= XREF_ARRAY_LIMIT) {
      if (!keepExisting || !this.#sparse.has(index)) this.#sparse.set(index, xrefEntry(offset, gen, type));
      return;
    }
    const group = this.#groups.get(key);
    const packed = typeof group === 'object';
    this.length = Math.max(this.length, index + 1);
    if (packed) {
      const previous = group[slot];
      if (keepExisting && (previous || this.#sparse.has(index))) return;
      const code = group[slot] = packXRefEntry(offset, gen, type);
      if (!code) this.#sparse.set(index, xrefEntry(offset, gen, type));
      else if (!previous && !keepExisting) this.#sparse.delete(index);
      return;
    }
    const existing = this.#sparse.has(index);
    if (keepExisting && existing) return;
    this.#sparse.set(index, xrefEntry(offset, gen, type));
    if (existing) return;
    const count = (group ?? 0) + 1;
    if (count < XREF_GROUP_SIZE / 4) {
      this.#groups.set(key, count);
      return;
    }
    // Store a double per object only once the group is sufficiently populated.
    const values = new Float64Array(XREF_GROUP_SIZE), start = key * XREF_GROUP_SIZE;
    for (let i = 0; i < values.length; i++) {
      const value = this.#sparse.get(start + i);
      if (value && (values[i] = packXRefEntry(value.offset, value.gen, value.type))) this.#sparse.delete(start + i);
    }
    this.#groups.set(key, values);
  }

  keys() {
    const indices = [], unusual = [];
    for (const index of this.#sparse.keys()) {
      (index >= 0 && index < XREF_ARRAY_LIMIT ? indices : unusual).push(index);
    }
    for (const [key, group] of this.#groups) {
      if (typeof group !== 'object') continue;
      for (let i = 0; i < group.length; i++) if (group[i]) indices.push(key * XREF_GROUP_SIZE + i);
    }
    return indices.sort((a, b) => a - b).concat(unusual);
  }

  clear() {
    this.#groups.clear();
    this.#sparse.clear();
    this.length = 0;
  }
}
