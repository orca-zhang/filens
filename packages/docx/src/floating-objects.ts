/** Move page-relative, no-wrap DOCX anchors out of the text line that owns them. */
export function positionDocxFloatingAnchors(wrapper: Element): void {
  const anchors = Array.from(wrapper.querySelectorAll<HTMLElement>('[data-docx-anchor]'));
  for (const anchor of anchors) {
    if (anchor.dataset.docxAnchorWrap !== 'wrapNone') continue;
    const page = anchor.closest<HTMLElement>('section.docx');
    if (!page) continue;

    const horizontal = anchor.dataset.docxAnchorHRelative;
    const vertical = anchor.dataset.docxAnchorVRelative;
    const hAlign = anchor.dataset.docxAnchorHAlign ?? 'left';
    const vAlign = anchor.dataset.docxAnchorVAlign ?? 'top';
    const hOffset = parseCssLength(anchor.dataset.docxAnchorHOffset);
    const vOffset = parseCssLength(anchor.dataset.docxAnchorVOffset);
    const styles = getComputedStyle(page);
    const marginLeft = parseFloat(styles.paddingLeft) || 0;
    const marginRight = parseFloat(styles.paddingRight) || 0;
    const marginTop = parseFloat(styles.paddingTop) || 0;
    const marginBottom = parseFloat(styles.paddingBottom) || 0;

    anchor.remove();
    anchor.style.position = 'absolute';
    anchor.style.display = 'block';
    anchor.style.zIndex = anchor.dataset.docxAnchorBehind === 'true' ? '0' : '2';
    anchor.style.transform = '';
    anchor.style.left = '';
    anchor.style.right = '';
    anchor.style.top = '';
    anchor.style.bottom = '';

    if (hAlign === 'center') {
      anchor.style.left = `${relativeInset(horizontal, marginLeft, hOffset)}px`;
      anchor.style.transform = 'translateX(-50%)';
    } else if (hAlign === 'right') {
      anchor.style.right = `${relativeInset(horizontal, marginRight, -hOffset)}px`;
    } else {
      anchor.style.left = `${relativeInset(horizontal, marginLeft, hOffset)}px`;
    }
    if (vAlign === 'center') {
      anchor.style.top = `${relativeInset(vertical, marginTop, vOffset)}px`;
      anchor.style.transform = `${anchor.style.transform} translateY(-50%)`.trim();
    } else if (vAlign === 'bottom') {
      anchor.style.bottom = `${relativeInset(vertical, marginBottom, -vOffset)}px`;
    } else {
      anchor.style.top = `${relativeInset(vertical, marginTop, vOffset)}px`;
    }
    page.appendChild(anchor);
  }
}

function parseCssLength(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) return 0;
  return value.trim().endsWith('pt') ? parsed * 4 / 3 : parsed;
}

function relativeInset(relative: string | undefined, leading: number, offset: number): number {
  return relative === 'page' || relative === 'paper' ? offset : leading + offset;
}
