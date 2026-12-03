const PDF_PAGE_REF_GROUP_SIZE = 256;

function packRef({ num, gen }) {
  return num > 0 && (num >>> 0) === num && (gen & 65535) === gen ? num * 65536 + gen : 0;
}

export class PdfPageRefs {
  #groups = new Map();
  #sparse = new Map();

  constructor(getRef) { this.getRef = getRef; }

  get(index) {
    const group = this.#groups.get(Math.floor(index / PDF_PAGE_REF_GROUP_SIZE));
    const code = typeof group === 'object' ? group[index % PDF_PAGE_REF_GROUP_SIZE] : 0;
    return code ? this.getRef(Math.floor(code / 65536), code % 65536) : this.#sparse.get(index);
  }

  set(index, ref) {
    const key = Math.floor(index / PDF_PAGE_REF_GROUP_SIZE), group = this.#groups.get(key);
    if (typeof group === 'object') {
      const code = packRef(ref);
      group[index % PDF_PAGE_REF_GROUP_SIZE] = code;
      if (code) this.#sparse.delete(index);
      else this.#sparse.set(index, ref);
      return;
    }
    const count = (group ?? 0) + Number(!this.#sparse.has(index));
    this.#sparse.set(index, ref);
    if (count < PDF_PAGE_REF_GROUP_SIZE / 4) {
      this.#groups.set(key, count);
      return;
    }
    // A populated group stores object and generation numbers in contiguous slots.
    const packed = new Float64Array(PDF_PAGE_REF_GROUP_SIZE), start = key * PDF_PAGE_REF_GROUP_SIZE;
    for (let i = 0; i < PDF_PAGE_REF_GROUP_SIZE; i++) {
      const ref = this.#sparse.get(start + i);
      if (ref && (packed[i] = packRef(ref))) this.#sparse.delete(start + i);
    }
    this.#groups.set(key, packed);
  }

  delete(index) {
    const key = Math.floor(index / PDF_PAGE_REF_GROUP_SIZE), group = this.#groups.get(key);
    const removed = this.#sparse.delete(index);
    if (typeof group === 'object') group[index % PDF_PAGE_REF_GROUP_SIZE] = 0;
    else if (removed) {
      if (group > 1) this.#groups.set(key, group - 1);
      else this.#groups.delete(key);
    }
  }
}
