import type { ParsedSheet } from './types';

const MAX_BLOCK_FIELDS = 4096;
const MAX_BLOCK_TEXT = 0xffff;
const ROW_BLOCK_SIZE = 4096;

interface CsvFieldBlock {
  first: number;
  text: string;
  offsets: Uint16Array | Uint32Array;
}

interface CsvRowBlock {
  first: number;
  width: number;
  ends?: number[];
}

/** Store preview text separately from the public row and cell model. */
export class CsvPreviewData {
  private readonly rowBlocks: CsvRowBlock[] = [];
  private rowCount = 0;
  private readonly blocks: CsvFieldBlock[] = [];
  private readonly pending: string[] = [];
  private firstPending = 0;
  private pendingLength = 0;

  appendRow(record: readonly string[]): void {
    const index = this.rowCount++ % ROW_BLOCK_SIZE;
    const first = this.firstPending + this.pending.length;
    if (!index) this.rowBlocks.push({ first, width: record.length });
    const block = this.rowBlocks[this.rowBlocks.length - 1];
    // A ragged block needs explicit row ends. Later blocks can still use a fixed width.
    if (!block.ends && record.length !== block.width) {
      block.ends = Array.from({ length: index }, (_, row) => block.first + (row + 1) * block.width);
    }
    block.ends?.push(first + record.length);
    for (const field of record) {
      // A field longer than the block budget occupies its own block.
      if (this.pending.length === MAX_BLOCK_FIELDS || this.pendingLength + field.length > MAX_BLOCK_TEXT) this.finishBlock();
      this.pending.push(field);
      this.pendingLength += field.length;
    }
  }

  /** Field offset after the first `rows` records. */
  rowOffset(rows: number): number {
    if (rows <= 0 || rows > this.rowCount) return 0;
    const row = rows - 1, index = row % ROW_BLOCK_SIZE;
    const block = this.rowBlocks[Math.floor(row / ROW_BLOCK_SIZE)];
    return block.ends?.[index] ?? block.first + (index + 1) * block.width;
  }

  finishBlock(): void {
    if (!this.pending.length) return;
    const OffsetArray = this.pendingLength <= MAX_BLOCK_TEXT ? Uint16Array : Uint32Array;
    const offsets = new OffsetArray(this.pending.length + 1);
    for (let i = 0; i < this.pending.length; i++) offsets[i + 1] = offsets[i] + this.pending[i].length;
    this.blocks.push({ first: this.firstPending, text: this.pending.join(''), offsets });
    this.firstPending += this.pending.length;
    this.pending.length = 0;
    this.pendingLength = 0;
  }

  valueAt(index: number): string {
    if (index >= this.firstPending) return this.pending[index - this.firstPending];
    let first = 0, last = this.blocks.length;
    while (first + 1 < last) {
      const middle = (first + last) >>> 1;
      if (this.blocks[middle].first <= index) first = middle;
      else last = middle;
    }
    const block = this.blocks[first];
    const field = index - block.first;
    return block.text.slice(block.offsets[field], block.offsets[field + 1]);
  }
}

export const csvPreviewData = new WeakMap<ParsedSheet, CsvPreviewData>();
