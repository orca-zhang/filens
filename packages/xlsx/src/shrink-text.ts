import { cellTextContext, cellTextFont } from './cell-text-metrics';

function availableWidth(style: CSSStyleDeclaration, width: number, indent: number, hasIcon: boolean, fontSize: number): number {
  const borders = ((Number.parseFloat(style.borderLeftWidth) || 0) + (Number.parseFloat(style.borderRightWidth) || 0)) / 2;
  return width - 16 - indent - Math.max(1, borders) - (hasIcon ? 1.3 * fontSize : 0);
}

export function createShrinkTextFitter(document: Document) {
  const canvas = cellTextContext(document);
  let probe: HTMLDivElement | undefined;
  const annotations: { value: HTMLSpanElement; sample: HTMLDivElement; available: number; style: CSSStyleDeclaration }[] = [];

  function frame(style: CSSStyleDeclaration, available: number, scale: number, height: string) {
    const fitted = document.createElement('span');
    fitted.className = 'xlsxv-shrink-text';
    fitted.style.width = `${available}px`;
    fitted.style.height = height;
    if (style.textAlign === 'right') fitted.style.marginLeft = 'auto';
    else if (style.textAlign === 'center') fitted.style.marginInline = 'auto';
    const glyphs = document.createElement('span');
    // Shape at the saved font size before scaling. Very small CSS fonts can change advances.
    glyphs.style.transform = `scale(${scale})`;
    glyphs.style.textDecorationLine = style.textDecorationLine;
    glyphs.style.textDecorationStyle = style.textDecorationStyle;
    fitted.append(glyphs);
    return { fitted, glyphs };
  }

  function fit(cell: HTMLTableCellElement, width: number, indent: number, richText: boolean, hasIcon: boolean,
    formatted?: { width: number; paint?: () => void }) {
    const text = cell.textContent ?? '';
    if (!canvas || !text || /[\n\r]/.test(text)) return;

    const base = cell.style, fontSize = Number.parseFloat(base.fontSize) || 12;
    const available = availableWidth(base, width, indent, hasIcon, fontSize);
    if (available <= 0) return;

    let measured = formatted?.width ?? 0, tallestFont = fontSize;
    if (!formatted) {
      canvas.direction = cell.dir === 'rtl' ? 'rtl' : 'ltr';
      const measure = (value: string, style?: CSSStyleDeclaration) => {
        const size = Number.parseFloat(style?.fontSize ?? '') || fontSize;
        tallestFont = Math.max(tallestFont, size);
        canvas.font = cellTextFont(base, size, style);
        const sections = value.split('\t');
        measured += canvas.measureText(sections[0]).width;
        if (sections.length < 2) return;
        const tab = canvas.measureText('        ').width;
        for (const section of sections.slice(1)) {
          if (tab) measured = (Math.floor(measured / tab) + 1) * tab;
          measured += canvas.measureText(section).width;
        }
      };
      if (richText && cell.firstElementChild) {
        for (const run of cell.firstElementChild.children) measure(run.textContent ?? '', (run as HTMLElement).style);
      } else {
        measure(cell.classList.contains('xlsxv-formatted-value') ? text : text.replace(/[\t ]+/g, ' ').replace(/^ | $/g, ''));
      }
    }
    // Canvas and inline layout can round individual advances at different boundaries.
    const required = measured * 1.003;
    if (required <= available || !Number.isFinite(required)) return;
    const scale = available / required;
    const { fitted, glyphs } = frame(base, available, scale, `calc(${scale * tallestFont / fontSize} * 1lh)`);
    formatted?.paint?.();
    glyphs.append(...cell.childNodes);
    cell.append(fitted);
    return true;
  }

  function addAnnotated(cell: HTMLTableCellElement, width: number, indent: number, hasIcon: boolean, compact: boolean): void {
    const style = cell.style, fontSize = Number.parseFloat(style.fontSize) || 12;
    const available = availableWidth(style, width, indent, hasIcon, fontSize);
    if (available <= 0 || /[\r\n]/.test(cell.textContent ?? '') || !cell.querySelector('ruby')) return;
    const value = document.createElement('span'), sample = document.createElement('div');
    value.append(...cell.childNodes);
    cell.append(value);
    sample.style.cssText = 'width:max-content;white-space:pre';
    sample.style.font = cellTextFont(style, fontSize);
    sample.style.lineHeight = compact ? '1.15' : '1.3';
    sample.dir = cell.dir || 'ltr';
    sample.append(value.cloneNode(true));
    if (!probe) {
      probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;contain:strict';
    }
    probe.append(sample);
    annotations.push({ value, sample, available, style });
  }

  function finish(): void {
    if (!probe) return;
    document.body.append(probe);
    try {
      // The browser positions both ruby levels. Measure the whole line once per cell in one layout pass.
      const bounds = annotations.map(({ sample }) => sample.getBoundingClientRect());
      for (const [index, { value, available, style }] of annotations.entries()) {
        const { width, height } = bounds[index];
        if (width <= available) continue;
        const scale = available / width;
        const { fitted, glyphs } = frame(style, available, scale, `${height * scale}px`);
        value.replaceWith(fitted);
        glyphs.append(value);
      }
    } finally {
      probe.remove();
    }
  }

  return { fit, addAnnotated, finish };
}
