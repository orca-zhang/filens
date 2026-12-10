import { describe, expect, it } from 'vitest';
import { textGeometry } from '../src/paragraph-lines';
import { paragraphText } from '../src/pagination';

describe('DOCX paragraph pagination text mapping', () => {
  it('keeps text offsets through tabs and zero-text inline markers', () => {
    expect(paragraphText([{
      type: 'run',
      children: [
        { type: 'text', text: 'Before' },
        { type: 'tab' },
        { type: 'commentRangeStart' },
        { type: 'drawing' },
        { type: 'commentRangeEnd' },
        { type: 'text', text: 'After' }
      ]
    }])).toBe('Before\u2003After');
  });

  it('keeps tracked deleted text in the measured source offset', () => {
    expect(paragraphText([
      { type: 'deleted', children: [{ type: 'run', children: [{ type: 'deletedText', text: 'Removed ' }] }] },
      { type: 'run', children: [{ type: 'text', text: 'kept' }] }
    ])).toBe('Removed kept');
  });

  it('treats omitted field runs as zero-text inline nodes', () => {
    expect(paragraphText([
      { type: 'run', children: [{ type: 'text', text: 'Before ' }] },
      { type: 'simpleField' },
      { type: 'run', children: [{ type: 'text', text: ' after ' }] },
      { type: 'complexField' },
      { type: 'instruction', text: ' PAGE ' },
      { type: 'altChunk' },
      { type: 'text', text: 'tail' }
    ])).toBe('Before  after tail');
  });

  it('excludes comment UI from rendered paragraph geometry', () => {
    const paragraph = document.createElement('p');
    paragraph.append('Before');
    const reference = document.createElement('span');
    reference.className = 'filens-docx-7-comment-ref';
    reference.textContent = '💬';
    paragraph.append(reference);
    const popover = document.createElement('div');
    popover.className = 'filens-docx-7-comment-popover';
    popover.textContent = 'Author and comment body';
    paragraph.append(popover, 'After');
    const original = (Range.prototype as Range & { getBoundingClientRect?: unknown }).getBoundingClientRect;
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 })
    });
    try {
      expect(textGeometry(paragraph)?.text).toBe('BeforeAfter');
    } finally {
      Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: original });
    }
  });
});
