import { expect, it, vi } from 'vitest';
import { PdfOutlineControls, type PdfOutlineBatch } from '../src/outline';

it('restarts only visible bookmark reads and ignores the results of cancelled reads', async () => {
  const outline = new PdfOutlineControls(document.createElement('div'), message => message);
  const requests: { start: string; signal: AbortSignal; complete: (batch: PdfOutlineBatch) => void }[] = [];
  outline.setSource({
    read(signal, start) {
      if (!start) return Promise.resolve({ items: [{ title: 'Chapter', url: null, items: [
        { title: 'Section A', url: null, child: 'a' }, { title: 'Section B', url: null, child: 'b' }
      ] }] });
      return new Promise(complete => requests.push({ start, signal, complete }));
    },
    navigate: async () => false
  });
  const toggle = (label: string) => outline.element.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  outline.element.open = true;
  outline.element.dispatchEvent(new Event('toggle'));
  await vi.waitFor(() => expect(toggle('Expand Chapter')).toBeTruthy());
  toggle('Expand Chapter').click();
  toggle('Expand Section A').click();
  toggle('Expand Section B').click();
  toggle('Collapse Section B').click();
  const chapter = toggle('Collapse Chapter');
  chapter.click();
  chapter.click();

  expect(requests.map(({ start, signal }) => [start, signal.aborted])).toEqual([['a', true], ['b', true], ['a', false]]);
  const section = toggle('Collapse Section A').parentElement!.nextElementSibling!;
  requests[0].complete({ items: [{ title: 'Cancelled A', url: null }] });
  requests[1].complete({ items: [{ title: 'Cancelled B', url: null }] });
  await Promise.resolve();
  expect(section.getAttribute('aria-busy')).toBe('true');
  expect(section.textContent).toBe('Loading document...');

  requests[2].complete({ items: [{ title: 'Current A', url: null }] });
  await vi.waitFor(() => expect(section.textContent).toBe('Current A'));
  expect(section.hasAttribute('aria-busy')).toBe(false);
  expect(outline.element.textContent).not.toContain('Cancelled');
  toggle('Expand Section B').click();
  expect(requests.map(({ start }) => start)).toEqual(['a', 'b', 'a', 'b']);
  outline.setSource();
  expect(requests[3].signal.aborted).toBe(true);
  requests[3].complete({ items: [{ title: 'Old document', url: null }] });
  await Promise.resolve();
  expect(outline.element.textContent).not.toContain('Old document');
});
