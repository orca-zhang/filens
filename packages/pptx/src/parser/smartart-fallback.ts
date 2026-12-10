import type { ItemTransform, ShapeItem, ThemeModel } from '@filens/core/presentation-support';

type XmlRecord = Record<string, unknown>;

interface DiagramNode {
  id: string;
  text: string;
  children: DiagramNode[];
}

export type SmartArtFallbackKind = 'process' | 'cycle' | 'hierarchy' | 'matrix' | 'list';

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function asRecord(value: unknown): XmlRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as XmlRecord) : undefined;
}

function readText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  const rec = asRecord(value);
  if (!rec) return '';
  if (typeof rec['#text'] === 'string') return rec['#text'];
  if (typeof rec['#text'] === 'number') return String(rec['#text']);
  return '';
}

function extractPointText(pt: XmlRecord): string {
  const tNode = asRecord(pt['dgm:t']);
  if (!tNode) return '';
  const paragraphs = asArray(tNode['a:p']);
  const lines = paragraphs
    .map((p) => {
      const pRec = asRecord(p);
      if (!pRec) return '';
      const runs = asArray(pRec['a:r']);
      const fields = asArray(pRec['a:fld']);
      return [...runs, ...fields].map((r) => readText(asRecord(r)?.['a:t'])).join('');
    })
    .filter((line) => line.trim().length > 0);
  return lines.join('\n').trim();
}

function detectLayoutKind(layoutTypeId: string, roots: DiagramNode[]): SmartArtFallbackKind {
  const lower = layoutTypeId.toLowerCase();
  if (lower.includes('cycle') || lower.includes('radial') || lower.includes('gear')) return 'cycle';
  if (lower.includes('hier') || lower.includes('org') || lower.includes('tree')) return 'hierarchy';
  if (lower.includes('matrix') || lower.includes('grid')) return 'matrix';
  if (lower.includes('process') || lower.includes('arrow') || lower.includes('chevron') || lower.includes('timeline')) {
    return 'process';
  }
  if (roots.length === 1 && roots[0].children.length > 0) return 'hierarchy';
  return 'list';
}

function makeCardShape(
  id: string,
  name: string,
  shapeType: ShapeItem['shapeType'],
  x: number,
  y: number,
  width: number,
  height: number,
  fillColor: string,
  text: string,
  order: number,
  groupPath: string[]
): ShapeItem {
  return {
    id,
    name,
    kind: 'shape',
    shapeType,
    transform: { x, y, width: Math.max(width, 1), height: Math.max(height, 1), rotation: 0, flipH: false, flipV: false },
    fill: { type: 'solid', color: fillColor },
    line: { color: '#FFFFFF', width: 1.5 },
    order,
    groupPath,
    ...(text
      ? {
          textFrame: {
            verticalAlign: 'middle',
            padding: { top: 6, right: 8, bottom: 6, left: 8 },
            paragraphs: text.split('\n').map((line) => ({
              align: 'center' as const,
              runs: [{ text: line, fontSize: 13, color: '#FFFFFF' }]
            }))
          }
        }
      : {})
  };
}

function makeConnectorShape(
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  order: number,
  groupPath: string[]
): ShapeItem {
  const minX = Math.min(x1, x2);
  const minY = Math.min(y1, y2);
  const width = Math.max(Math.abs(x2 - x1), 1);
  const height = Math.max(Math.abs(y2 - y1), 1);
  return {
    id,
    name: 'SmartArt Connector',
    kind: 'shape',
    shapeType: 'line',
    geometry: {
      type: 'line',
      x1: x1 - minX,
      y1: y1 - minY,
      x2: x2 - minX,
      y2: y2 - minY
    },
    transform: { x: minX, y: minY, width, height, rotation: 0, flipH: false, flipV: false },
    fill: { type: 'none' },
    line: { color, width: 1.5 },
    order,
    groupPath
  };
}

export function buildSmartArtFallbackShapes(
  dataModel: XmlRecord | null | undefined,
  frame: ItemTransform,
  theme: ThemeModel,
  baseOrder: number,
  groupPath: string[],
  createId: (prefix: string) => string
): { items: ShapeItem[]; layoutKind: SmartArtFallbackKind } | undefined {
  if (!dataModel) return undefined;
  const ptLst = asRecord(dataModel['dgm:ptLst']);
  const cxnLst = asRecord(dataModel['dgm:cxnLst']);
  const rawPoints = asArray(ptLst?.['dgm:pt']).map(asRecord).filter((n): n is XmlRecord => Boolean(n));
  if (!rawPoints.length) return undefined;

  let docId: string | undefined;
  let layoutTypeId = '';
  const nodeMap = new Map<string, DiagramNode>();
  const allNodes: DiagramNode[] = [];

  for (const pt of rawPoints) {
    const id = String(pt.modelId ?? '');
    if (!id) continue;
    const ptType = String(pt.type ?? 'node');
    const prSet = asRecord(pt['dgm:prSet']);
    if (!layoutTypeId && typeof prSet?.loTypeId === 'string') {
      layoutTypeId = prSet.loTypeId;
    }
    if (ptType === 'doc') {
      docId = id;
      continue;
    }
    if (ptType !== 'node' && ptType !== 'asst') continue;
    const text = extractPointText(pt);
    const node: DiagramNode = { id, text, children: [] };
    nodeMap.set(id, node);
    allNodes.push(node);
  }

  if (!allNodes.length) return undefined;

  const childIds = new Set<string>();
  const rawConnections = asArray(cxnLst?.['dgm:cxn']).map(asRecord).filter((n): n is XmlRecord => Boolean(n));
  const parOfEdges = rawConnections
    .filter((cxn) => !cxn.type || cxn.type === 'parOf')
    .map((cxn) => ({
      srcId: String(cxn.srcId ?? ''),
      destId: String(cxn.destId ?? ''),
      ord: Number(cxn.srcOrd ?? 0)
    }))
    .sort((a, b) => a.ord - b.ord);

  const roots: DiagramNode[] = [];
  for (const edge of parOfEdges) {
    const dest = nodeMap.get(edge.destId);
    if (!dest) continue;
    if (edge.srcId === docId) {
      roots.push(dest);
      childIds.add(dest.id);
    } else {
      const parent = nodeMap.get(edge.srcId);
      if (parent && parent !== dest && !childIds.has(dest.id)) {
        parent.children.push(dest);
        childIds.add(dest.id);
      }
    }
  }

  if (!roots.length) {
    for (const node of allNodes) {
      if (!childIds.has(node.id)) roots.push(node);
    }
  }
  const visibleRoots = roots.filter((n) => n.text.length > 0 || n.children.length > 0);
  if (!visibleRoots.length) return undefined;

  const layoutKind = detectLayoutKind(layoutTypeId, visibleRoots);
  const accents = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const;
  const accent = (idx: number) => theme.colors[accents[idx % accents.length]] ?? '#2F6BFF';
  const items: ShapeItem[] = [];
  let seq = 0;
  const nextOrder = () => baseOrder + seq++ / 1000;

  const flattenText = (node: DiagramNode): string => {
    const parts = [node.text, ...node.children.map((c) => c.text).filter(Boolean)].filter(Boolean);
    return parts.join('\n');
  };

  if (layoutKind === 'process') {
    const count = visibleRoots.length;
    const gap = Math.min(28, frame.width * 0.06);
    const arrowW = count > 1 ? Math.min(22, gap * 0.75) : 0;
    const cardW = (frame.width - gap * (count - 1)) / count;
    const cardH = frame.height * 0.68;
    const cardY = frame.y + (frame.height - cardH) / 2;

    visibleRoots.forEach((node, idx) => {
      const x = frame.x + idx * (cardW + gap);
      items.push(
        makeCardShape(createId('smartart-node'), `SmartArt Step ${idx + 1}`, 'roundRect', x, cardY, cardW, cardH, accent(idx), flattenText(node), nextOrder(), groupPath)
      );
      if (idx + 1 < count) {
        const ax = x + cardW + (gap - arrowW) / 2;
        const ah = Math.min(24, cardH * 0.3);
        items.push(
          makeCardShape(createId('smartart-arrow'), 'SmartArt Arrow', 'rightArrow', ax, cardY + (cardH - ah) / 2, arrowW, ah, '#94A3B8', '', nextOrder(), groupPath)
        );
      }
    });
  } else if (layoutKind === 'cycle') {
    const count = visibleRoots.length;
    const cx = frame.x + frame.width / 2;
    const cy = frame.y + frame.height / 2;
    const nodeW = Math.min(frame.width * 0.28, 150);
    const nodeH = Math.min(frame.height * 0.24, 72);
    const rx = Math.max(frame.width / 2 - nodeW / 2 - 8, 12);
    const ry = Math.max(frame.height / 2 - nodeH / 2 - 8, 12);
    const centers = visibleRoots.map((_, idx) => {
      const angle = (idx / count) * Math.PI * 2 - Math.PI / 2;
      return { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) };
    });

    for (let i = 0; i < count; i++) {
      const a = centers[i];
      const b = centers[(i + 1) % count];
      items.push(makeConnectorShape(createId('smartart-cycle-link'), a.x, a.y, b.x, b.y, '#94A3B8', nextOrder(), groupPath));
    }
    visibleRoots.forEach((node, idx) => {
      const pos = centers[idx];
      items.push(
        makeCardShape(createId('smartart-cycle-node'), `SmartArt Cycle ${idx + 1}`, 'ellipse', pos.x - nodeW / 2, pos.y - nodeH / 2, nodeW, nodeH, accent(idx), flattenText(node), nextOrder(), groupPath)
      );
    });
  } else if (layoutKind === 'hierarchy') {
    const levels: Array<Array<{ node: DiagramNode; parentIdx?: number }>> = [];
    const visit = (nodes: DiagramNode[], depth: number, parentIdx?: number) => {
      if (!nodes.length) return;
      if (!levels[depth]) levels[depth] = [];
      for (const n of nodes) {
        const idx = levels[depth].length;
        levels[depth].push({ node: n, parentIdx });
        visit(n.children, depth + 1, idx);
      }
    };
    visit(visibleRoots, 0);

    const rowCount = Math.max(levels.length, 1);
    const vGap = Math.min(24, frame.height * 0.08);
    const rowH = (frame.height - vGap * (rowCount - 1)) / rowCount;
    const positions: Array<Array<{ x: number; y: number; w: number; h: number }>> = [];

    levels.forEach((row, depth) => {
      const hGap = Math.min(16, frame.width * 0.03);
      const w = (frame.width - hGap * (row.length - 1)) / row.length;
      const y = frame.y + depth * (rowH + vGap);
      positions[depth] = row.map((_, idx) => ({ x: frame.x + idx * (w + hGap), y, w, h: rowH }));
    });

    levels.forEach((row, depth) => {
      if (depth === 0) return;
      row.forEach((entry, idx) => {
        if (entry.parentIdx === undefined) return;
        const parentBox = positions[depth - 1]?.[entry.parentIdx];
        const childBox = positions[depth]?.[idx];
        if (parentBox && childBox) {
          items.push(
            makeConnectorShape(
              createId('smartart-tree-link'),
              parentBox.x + parentBox.w / 2,
              parentBox.y + parentBox.h,
              childBox.x + childBox.w / 2,
              childBox.y,
              '#94A3B8',
              nextOrder(),
              groupPath
            )
          );
        }
      });
    });

    levels.forEach((row, depth) => {
      row.forEach((entry, idx) => {
        const box = positions[depth][idx];
        items.push(
          makeCardShape(createId('smartart-tree-node'), `SmartArt Node ${depth + 1}-${idx + 1}`, 'roundRect', box.x, box.y, box.w, box.h, accent(depth), entry.node.text, nextOrder(), groupPath)
        );
      });
    });
  } else if (layoutKind === 'matrix') {
    const count = visibleRoots.length;
    const cols = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    const gap = Math.min(14, frame.width * 0.03);
    const cellW = (frame.width - gap * (cols - 1)) / cols;
    const cellH = (frame.height - gap * (rows - 1)) / rows;
    visibleRoots.forEach((node, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      items.push(
        makeCardShape(
          createId('smartart-matrix-node'),
          `SmartArt Matrix ${idx + 1}`,
          'roundRect',
          frame.x + col * (cellW + gap),
          frame.y + row * (cellH + gap),
          cellW,
          cellH,
          accent(idx),
          flattenText(node),
          nextOrder(),
          groupPath
        )
      );
    });
  } else {
    const count = visibleRoots.length;
    const gap = Math.min(12, frame.height * 0.04);
    const rowH = (frame.height - gap * (count - 1)) / count;
    visibleRoots.forEach((node, idx) => {
      items.push(
        makeCardShape(
          createId('smartart-list-node'),
          `SmartArt Item ${idx + 1}`,
          'roundRect',
          frame.x,
          frame.y + idx * (rowH + gap),
          frame.width,
          rowH,
          accent(idx),
          flattenText(node),
          nextOrder(),
          groupPath
        )
      );
    });
  }

  return { items, layoutKind };
}
