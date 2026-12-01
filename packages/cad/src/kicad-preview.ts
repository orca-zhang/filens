import { parseKicadBoard, type Expression } from './kicad-sexpr';
import type { FabricationDrawing } from './fabrication-worker';

type Point = [number, number];
type Placement = { origin: Point; angle: number };
type Layer = { id: string; name: string; color: string; visible: boolean; shapes: string[] };

const zero: Point = [0, 0];
const identity: Placement = { origin: zero, angle: 0 };
const drills = 'Drill holes';
const fullTurn = 2 * Math.PI;
const palette: Record<string, string> = {
  'F.Cu': '#be2b31', 'B.Cu': '#2461aa', 'F.SilkS': '#263b45', 'B.SilkS': '#5c4887',
  'Edge.Cuts': '#7b621b', 'F.Mask': '#8a2b81', 'B.Mask': '#355d2d',
  'F.Paste': '#a05429', 'B.Paste': '#34737c', [drills]: '#44566d'
};
const innerColors = ['#078363', '#b16e29', '#6754b3', '#1180a0'];
const initialLayers = /^(?:F\.Cu|[FB]\.SilkS|Edge\.Cuts)$/;
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function children(expr: Expression | undefined, name?: string): Expression[] {
  return (expr ?? []).filter((part): part is Expression => Array.isArray(part) && (!name || part[0] === name));
}

function field(expr: Expression | undefined, name: string): Expression | undefined {
  return expr?.find((part): part is Expression => Array.isArray(part) && part[0] === name);
}

function atom(expr: Expression | undefined, index = 1): string {
  const value = expr?.[index];
  return typeof value === 'string' ? value : '';
}

function number(expr: Expression | undefined, index = 1): number | undefined {
  const value = atom(expr, index);
  const result = Number(value);
  return numeric.test(value) && Math.abs(result) <= 1_000_000 ? result : undefined;
}

function point(expr: Expression | undefined): Point | undefined {
  const x = number(expr);
  const y = number(expr, 2);
  return x !== undefined && y !== undefined ? [x, y] : undefined;
}

function rotate([x, y]: Point, angle: number): Point {
  const sin = Math.sin(angle * Math.PI / 180);
  const cos = Math.cos(angle * Math.PI / 180);
  return [x * cos - y * sin, x * sin + y * cos];
}

function place(local: Point, { origin, angle }: Placement): Point {
  const [x, y] = angle ? rotate(local, angle) : local;
  return [x + origin[0], y + origin[1]];
}

function format(value: number): number { return Math.round(value * 1e6) / 1e6; }
function pair([x, y]: Point): string { return `${format(x)} ${format(y)}`; }
function transform({ origin, angle }: Placement): string {
  return `translate(${pair(origin)})${angle ? ` rotate(${format(angle)})` : ''}`;
}

function xml(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function circle(origin: Point, radius: number): string {
  return `<circle cx="${format(origin[0])}" cy="${format(origin[1])}" r="${format(radius)}"/>`;
}

export function renderKicadBoard(text: string): FabricationDrawing {
  const board = parseKicadBoard(text);
  const layers = new Map<string, Layer>();
  const warnings = new Set<string>();
  const unsupported = new Set<string>();
  let outputLength = 0;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const warn = (message: string) => { if (warnings.size < 20) warnings.add(message); };
  const skip = (name: string) => { if (unsupported.size < 16) unsupported.add(name.slice(0, 60)); };
  const include = ([x, y]: Point, margin: number) => {
    left = Math.min(left, x - margin); top = Math.min(top, y - margin);
    right = Math.max(right, x + margin); bottom = Math.max(bottom, y + margin);
  };
  const layer = (id: string, name = id): Layer => {
    if (!id || id.length > 128 || layers.size >= 128) throw new Error('Invalid KiCad board layer table.');
    const color = Object.prototype.hasOwnProperty.call(palette, id) ? palette[id]
      : id.endsWith('.Cu') ? innerColors[(Number(id.match(/^In(\d+)/)?.[1] ?? 1) + 3) % 4] : '#596b82';
    const entry = { id, name, color, visible: initialLayers.test(id) || id === drills, shapes: [] };
    layers.set(id, entry);
    return entry;
  };
  for (const item of children(field(board, 'layers'))) {
    const id = atom(item);
    const name = atom(item, 3);
    if (id && id !== drills && !layers.has(id)) layer(id, name && name !== 'hide' ? `${name} (${id})` : id);
  }
  const version = atom(field(board, 'version'));
  if (!/^[1-9]\d{0,7}$/.test(version) || !layers.size) throw new Error('KiCad board is missing its version or layer table.');
  const copper = [...layers.keys()].filter(id => id.endsWith('.Cu'));
  const setup = field(board, 'setup');
  const append = (id: string, svg: string) => {
    if (!id) { skip('objects without a layer'); return; }
    outputLength += svg.length;
    if (outputLength > 16 * 1024 * 1024) throw new Error('KiCad preview output exceeds its size limit.');
    (layers.get(id) ?? layer(id)).shapes.push(svg);
  };
  const path = (d: string, width: number, fill = false, dash = ''): string =>
    `<path d="${d}" fill="${fill ? 'currentColor' : 'none'}"${width > 0
      ? ` stroke="currentColor" stroke-width="${format(width)}"${dash}` : ''}/>`;

  function arc(start: Point, mid: Point, end: Point, width: number): string {
    const a = mid[0] - start[0], b = mid[1] - start[1];
    const c = end[0] - start[0], d = end[1] - start[1];
    const twiceCross = 2 * (a * d - b * c);
    include(mid, width / 2);
    include(end, width / 2);
    if (Math.abs(twiceCross) < 1e-12) return `L${pair(mid)}L${pair(end)}`;
    const aa = a * a + b * b, cc = c * c + d * d;
    const center: Point = [start[0] + (d * aa - b * cc) / twiceCross, start[1] + (a * cc - c * aa) / twiceCross];
    const radius = Math.hypot(start[0] - center[0], start[1] - center[1]);
    if (radius > 2_000_000) return `L${pair(mid)}L${pair(end)}`;
    const angle = ([x, y]: Point) => Math.atan2(y - center[1], x - center[0]);
    const direction = Math.sign(twiceCross);
    const from = angle(start);
    const travel = (to: number) => (direction * (to - from) + fullTurn) % fullTurn;
    const sweep = travel(angle(end));
    for (let i = 0; i < 4; i++) {
      const at = i * Math.PI / 2;
      if (travel(at) <= sweep) include([center[0] + Math.cos(at) * radius, center[1] + Math.sin(at) * radius], width / 2);
    }
    return `A${format(radius)} ${format(radius)} 0 ${sweep > Math.PI ? 1 : 0} ${direction > 0 ? 1 : 0} ${pair(end)}`;
  }

  function polygon(points: Expression | undefined, frame: Placement, width: number): string {
    let d = '';
    for (const item of children(points)) {
      if (item[0] === 'arc') {
        const start = point(field(item, 'start')), mid = point(field(item, 'mid')), end = point(field(item, 'end'));
        if (!start || !mid || !end) continue;
        const from = place(start, frame);
        include(from, width / 2);
        d += `${d ? 'L' : 'M'}${pair(from)}${arc(from, place(mid, frame), place(end, frame), width)}`;
      } else {
        const xy = point(item);
        if (!xy || item[0] !== 'xy') continue;
        const at = place(xy, frame);
        include(at, width / 2);
        d += `${d ? 'L' : 'M'}${pair(at)}`;
      }
    }
    return d.length ? d + 'Z' : '';
  }

  function graphic(item: Expression, frame: Placement, id = atom(field(item, 'layer'))): void {
    const type = atom(item, 0).replace(/^(gr|fp)_/, '');
    const stroke = field(item, 'stroke');
    let width = Math.max(0, number(stroke && field(stroke, 'width')) ?? number(field(item, 'width')) ?? 0.1);
    const filled = /^(?:solid|yes)$/.test(atom(field(item, 'fill')));
    if (!filled && !width) width = 0.1;
    const dashLengths: Record<string, number[]> = { dash: [4, 3], dot: [1, 3], dash_dot: [4, 3, 1, 3], dash_dot_dot: [4, 3, 1, 3, 1, 3] };
    const pattern = dashLengths[atom(field(stroke, 'type'))];
    const dash = Array.isArray(pattern) ? ` stroke-dasharray="${pattern.map(length => format(length * width)).join(' ')}"` : '';
    const start = point(field(item, 'start')), end = point(field(item, 'end'));
    let d = '';
    if (type === 'poly') {
      d = polygon(field(item, 'pts'), frame, width);
    } else if (type === 'circle') {
      const localCenter = point(field(item, 'center'));
      if (localCenter && end) {
        const center = place(localCenter, frame);
        const radius = Math.hypot(end[0] - localCenter[0], end[1] - localCenter[1]);
        include(center, radius + width / 2);
        append(id, `<g fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="${format(width)}"${dash}>${circle(center, radius)}</g>`);
        return;
      }
    } else if (type === 'curve') {
      const points = children(field(item, 'pts'), 'xy').map(point);
      if (points.length === 4 && points.every((p): p is Point => p !== undefined)) {
        const [a, b, c, dEnd] = points.map(p => place(p, frame));
        for (const p of [a, b, c, dEnd]) include(p, width / 2);
        d = `M${pair(a)}C${pair(b)} ${pair(c)} ${pair(dEnd)}`;
      }
    } else if (start && end) {
      const a = place(start, frame), b = place(end, frame);
      if (type === 'line' || type === 'segment') {
        include(a, width / 2); include(b, width / 2);
        d = `M${pair(a)}L${pair(b)}`;
      } else if (type === 'rect') {
        const corners = [a, place([end[0], start[1]], frame), b, place([start[0], end[1]], frame)];
        for (const corner of corners) include(corner, width / 2);
        d = `M${corners.map(pair).join('L')}Z`;
      } else if (type === 'arc') {
        const mid = point(field(item, 'mid'));
        const legacyAngle = number(field(item, 'angle'));
        if (mid) {
          include(a, width / 2);
          d = `M${pair(a)}${arc(a, place(mid, frame), b, width)}`;
        } else if (legacyAngle !== undefined) {
          const swing = Math.max(-360, Math.min(360, legacyAngle));
          const delta: Point = [b[0] - a[0], b[1] - a[1]];
          const at = (angle: number) => place(rotate(delta, angle), { origin: a, angle: 0 });
          const half = at(swing / 2);
          include(b, width / 2);
          d = `M${pair(b)}${arc(b, at(swing / 4), half, width)}${arc(half, at(swing * 3 / 4), at(swing), width)}`;
        }
      }
    }
    if (d) append(id, path(d, width, filled, dash));
    else skip(type);
  }

  function zone(item: Expression, frame: Placement): void {
    const fills = children(item, 'filled_polygon');
    const id = atom(field(item, 'layer')) || atom(field(item, 'layers'));
    if (!fills.length) {
      if (field(item, 'keepout') || children(item, 'polygon').length) skip('zones without saved copper fill');
      return;
    }
    const width = atom(field(item, 'filled_areas_thickness')) === 'no' ? 0 : number(field(item, 'min_thickness')) ?? 0;
    for (const fill of fills) {
      const d = polygon(field(fill, 'pts'), frame, width);
      if (d) append(atom(field(fill, 'layer')) || id, path(d, width, true));
    }
  }

  function padLayers(item: Expression): string[] {
    const result = new Set<string>();
    for (const id of field(item, 'layers')?.slice(1) ?? []) {
      if (typeof id !== 'string') continue;
      if (id === 'F&B.Cu') { result.add('F.Cu'); result.add('B.Cu'); }
      else if (id.startsWith('*.')) {
        for (const name of layers.keys()) if (name.endsWith(id.slice(1))) result.add(name);
      } else result.add(id);
    }
    return [...result];
  }

  function oval(size: Point, rx: number, frame: Placement): string {
    const [w, h] = size;
    for (const x of [-w / 2, w / 2]) {
      for (const y of [-h / 2, h / 2]) include(place([x, y], frame), 0);
    }
    return `<rect x="${format(-w / 2)}" y="${format(-h / 2)}" width="${format(w)}" height="${format(h)}" rx="${format(rx)}" transform="${transform(frame)}"/>`;
  }

  function pad(item: Expression, footprint: Expression, frame: Placement): void {
    const at = field(item, 'at');
    const pos = point(at), size = point(field(item, 'size'));
    if (!pos || !size || size.some(value => value <= 0)) { skip('pads with invalid geometry'); return; }
    const placement = { origin: place(pos, frame), angle: -(number(at, 3) ?? 0) };
    const drill = field(item, 'drill');
    const slotted = atom(drill) === 'oval';
    const diameter = number(drill, slotted ? 2 : 1) ?? 0;
    if (diameter > 0) {
      const height = slotted ? number(drill, 3) ?? diameter : diameter;
      if (height > 0) append(drills, oval([diameter, height], Math.min(diameter, height) / 2, placement));
    }
    const padPlacement = { ...placement, origin: place(point(field(drill, 'offset')) ?? zero, placement) };
    const shape = atom(item, 3);
    const anchor = shape === 'custom' ? atom(field(field(item, 'options'), 'anchor')) : shape;
    const smd = atom(item, 2) === 'smd';
    if (field(item, 'padstack') || field(item, 'chamfer') || shape === 'trapezoid' || item.includes('remove_unused_layers')
      || field(item, 'remove_unused_layers')) warn('Some pad shapes or per-layer pad settings are approximated.');
    const margin = (name: string, defaultName = name) => number(field(item, name))
      ?? number(field(footprint, name)) ?? number(field(setup, defaultName)) ?? 0;
    for (const id of padLayers(item)) {
      if (atom(item, 2) === 'np_thru_hole' && id.endsWith('.Cu')) continue;
      const mask = id.endsWith('.Mask'), paste = smd && id.endsWith('.Paste');
      const extra = mask ? margin('solder_mask_margin', 'pad_to_mask_clearance')
        : paste ? margin('solder_paste_margin', 'pad_to_paste_clearance') : 0;
      const ratio = paste ? number(field(item, 'solder_paste_margin_ratio'))
        ?? number(field(footprint, 'solder_paste_margin_ratio')) ?? number(field(footprint, 'solder_paste_ratio'))
        ?? number(field(setup, 'pad_to_paste_clearance_ratio')) ?? 0 : 0;
      const [w, h] = size.map(value => value * (1 + ratio) + 2 * extra);
      if (w <= 0 || h <= 0) continue;
      const radius = anchor === 'circle' || anchor === 'oval' ? Math.min(w, h) / 2
        : anchor === 'roundrect' ? Math.min(w, h) * Math.max(0, Math.min(0.5, number(field(item, 'roundrect_rratio')) ?? 0)) : 0;
      append(id, oval([w, h], radius, padPlacement));
      if (shape === 'custom') {
        if (extra || ratio) warn('Custom pad openings use the saved primitive geometry.');
        for (const primitive of children(field(item, 'primitives'))) graphic(primitive, padPlacement, id);
      }
    }
  }

  function via(item: Expression): void {
    const at = point(field(item, 'at'));
    const diameter = number(field(item, 'size')) ?? 0;
    const hole = number(field(item, 'drill')) ?? 0;
    if (!at || diameter <= 0) { skip('vias with invalid geometry'); return; }
    const ends = padLayers(item).map(id => copper.indexOf(id)).filter(index => index >= 0);
    if (!ends.length) { skip('vias with unknown copper layers'); return; }
    include(at, Math.max(diameter, hole) / 2);
    const annulus = circle(at, diameter / 2);
    if (item.includes('remove_unused_layers') || field(item, 'remove_unused_layers')) {
      warn('Some via annuli may appear on unused layers.');
    }
    for (const id of copper.slice(Math.min(...ends), Math.max(...ends) + 1)) append(id, annulus);
    if (hole > 0) append(drills, circle(at, hole / 2));
  }

  function label(item: Expression, frame: Placement, value: string): void {
    const effects = field(item, 'effects');
    if (!value || item.slice(atom(item, 0) === 'gr_text' ? 2 : 3).includes('hide') || effects?.includes('hide')
      || atom(field(item, 'hide')) === 'yes' || atom(field(effects, 'hide')) === 'yes') return;
    const at = field(item, 'at');
    const local = point(at);
    if (!local) return;
    const id = atom(field(item, 'layer'));
    if (!id) return;
    const cache = children(field(item, 'render_cache'), 'polygon');
    if (cache.length) {
      const paths = cache.map(poly => polygon(field(poly, 'pts'), identity, 0)).filter(Boolean);
      if (paths.length) { append(id, path(paths.join(''), 0, true)); return; }
    }
    const [w, h] = point(field(field(effects, 'font'), 'size')) ?? [1, 1];
    if (w <= 0 || h <= 0) return;
    const justify = field(effects, 'justify');
    const width = w * 0.7, height = h * 1.25;
    const lines = value.slice(0, 4000).split('\n');
    const longest = Math.max(...lines.map(line => [...line].length));
    const anchor = justify?.includes('left') ? 'start' : justify?.includes('right') ? 'end' : 'middle';
    const offset = justify?.includes('top') ? h / 2 : justify?.includes('bottom')
      ? h / 2 - lines.length * height : -(lines.length - 1) * height / 2;
    let angle = -(number(at, 3) ?? 0) % 360;
    if (frame !== identity && !at?.includes('unlocked')) angle = ((angle + 270) % 180 + 180) % 180 - 90;
    const origin = place(local, frame);
    const mirror = justify?.includes('mirror') ? -1 : 1;
    const minX = mirror * longest * width * (anchor === 'start' ? 0 : anchor === 'end' ? -1 : -0.5);
    const maxX = minX + mirror * longest * width;
    for (const x of [minX, maxX]) {
      for (const y of [offset - height / 2, offset + (lines.length - 0.5) * height]) include(place([x, y], { origin, angle }), 0);
    }
    const content = lines.map((line, i) => `<tspan x="0" y="${format(offset + i * height)}">${xml(line)}</tspan>`).join('');
    if (field(item, 'layer')?.includes('knockout')) warn('KiCad knockout text is shown with ordinary fill.');
    append(id, `<text transform="${transform({ origin, angle })} scale(${format(mirror * w / h)} 1)" font-family="monospace" font-size="${format(h)}" text-anchor="${anchor}" dominant-baseline="central" xml:space="preserve">${content}</text>`);
  }

  const items = children(board);
  for (const item of items) if (item[0] === 'zone') zone(item, identity);
  for (const item of items) {
    const name = atom(item, 0);
    if (name === 'footprint' || name === 'module') {
      const at = field(item, 'at');
      const frame = { origin: point(at) ?? zero, angle: -(number(at, 3) ?? 0) };
      const parts = children(item);
      const reference = parts.find(part => (part[0] === 'property' && part[1] === 'Reference')
        || (part[0] === 'fp_text' && part[1] === 'reference'));
      const value = parts.find(part => (part[0] === 'property' && part[1] === 'Value')
        || (part[0] === 'fp_text' && part[1] === 'value'));
      for (const part of parts) {
        const type = atom(part, 0);
        if (type === 'pad') pad(part, item, frame);
        else if (type === 'zone') zone(part, identity);
        else if (type === 'fp_text' || type === 'property') label(part, frame, atom(part, 2)
          .replace(/\$\{REFERENCE\}|%R/g, () => atom(reference, 2)).replace(/\$\{VALUE\}|%V/g, () => atom(value, 2)));
        else if (type.startsWith('fp_')) graphic(part, frame);
      }
    } else if (name === 'via') via(item);
    else if (name === 'gr_text') label(item, identity, atom(item));
    else if (name.startsWith('gr_') || name === 'arc' || name === 'segment') graphic(item, identity);
    else if (name === 'dimension' || name === 'image' || name === 'table') skip(name);
  }
  if (!outputLength || !Number.isFinite(left)) throw new Error('KiCad board has no supported drawable geometry.');
  if (unsupported.size) warn(`KiCad objects omitted: ${[...unsupported].join(', ')}.`);
  const padding = Math.max(right - left, bottom - top, 1) * 0.025;
  const width = format(right - left + padding * 2), height = format(bottom - top + padding * 2);
  const origin: Point = [format(left - padding), format(top - padding)];
  const viewBox = `${pair(origin)} ${width} ${height}`;
  const z = (id: string) => id === drills ? 300 : id === 'Edge.Cuts' ? 200
    : id.endsWith('.Cu') ? 100 - copper.indexOf(id) : id.startsWith('F.') ? 150 : 130;
  const rendered = [...layers.values()].filter(entry => entry.shapes.length).sort((a, b) => z(a.id) - z(b.id));
  if (!rendered.some(entry => entry.visible && entry.id !== drills)) {
    for (const entry of rendered) entry.visible = true;
  }
  return {
    origin, width, height, units: 'mm', warnings: [...warnings],
    layers: rendered.map(({ shapes, ...entry }) => ({ ...entry, svg:
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" color="${entry.color}" fill="${entry.id === drills ? '#f8fafc' : 'currentColor'}" fill-rule="evenodd" stroke-linecap="round" stroke-linejoin="round"${entry.id === drills ? ' stroke="currentColor" stroke-width=".035"' : ''}>${shapes.join('')}</svg>`
    }))
  };
}
