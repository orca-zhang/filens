// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderEmbeddedTexMath } from '../src/render/embedded-tex';

describe('renderEmbeddedTexMath', () => {
  it('renders display and inline TeX math to MathML while ignoring currency and code', async () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <p>Inline: $x_i = \\alpha + 1$ and \\(\\beta^2\\).</p>
      <p>Display: $$\\frac{a}{b}$$ and \\[\\sum_{k=1}^{n} k\\]</p>
      <p>Prices: $100 to $200 and $50 only.</p>
      <pre><code>$x^2 + y^2$</code></pre>
    `;
    const count = await renderEmbeddedTexMath(root);
    expect(count).toBe(4);
    const maths = root.querySelectorAll('math');
    expect(maths.length).toBe(4);
    expect(root.querySelectorAll('p')[2].textContent).toBe('Prices: $100 to $200 and $50 only.');
    expect(root.querySelector('code')?.textContent).toBe('$x^2 + y^2$');
  });

  it('fast-paths cleanly when no TeX delimiters exist', async () => {
    const root = document.createElement('div');
    root.textContent = 'Plain office paragraph with no math.';
    expect(await renderEmbeddedTexMath(root)).toBe(0);
    expect(root.querySelectorAll('math').length).toBe(0);
  });
});
