export interface CircularLabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CircularLabelSector {
  x: number;
  y: number;
  inner: number;
  outer: number;
  angle: number;
  sweep: number;
}

export interface CircularLabel {
  box: CircularLabelBox;
  sector?: CircularLabelSector;
  draw: (position: CircularLabelBox, outside?: boolean) => void;
}

const TAU = 2 * Math.PI;
const LABEL_GAP = 4;
const RADIAL_POSITIONS = [0.72, 0.6, 0.83, 0.48, 0.94, 0.36];

export function placeCircularLabels(labels: CircularLabel[], frame: CircularLabelBox): void {
  const occupied = labels.filter(label => !label.sector).map(label => label.box);
  const placed = new Map<CircularLabel, { box: CircularLabelBox; outside?: boolean }>();
  const outside: CircularLabel[] = [];

  for (const label of labels) {
    const sector = label.sector;
    if (!sector) continue;
    const angle = sector.angle + sector.sweep / 2;
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    let fit: CircularLabelBox | undefined;
    for (const fraction of RADIAL_POSITIONS) {
      const radius = sector.inner + (sector.outer - sector.inner) * fraction;
      const box = {
        ...label.box,
        x: sector.x + radius * ux - label.box.width / 2,
        y: sector.y + radius * uy - label.box.height / 2
      };
      if (insideFrame(box, frame) && insideSector(box, sector) && occupied.every(other => !overlaps(box, other))) {
        fit = box;
        break;
      }
    }
    if (fit) {
      occupied.push(fit);
      placed.set(label, { box: fit });
    } else outside.push(label);
  }

  const targetY = ({ box, sector }: CircularLabel) =>
    sector!.y + Math.sin(sector!.angle + sector!.sweep / 2) * sector!.outer - box.height / 2;
  outside.sort((a, b) => targetY(a) - targetY(b));

  for (const label of outside) {
    const sector = label.sector!;
    const side = Math.cos(sector.angle + sector.sweep / 2) >= 0 ? 1 : -1;
    const { width, height } = label.box;
    const radialX = sector.x + side * (sector.outer + 2 * LABEL_GAP) - (side < 0 ? width : 0);
    const fitX = (x: number) => Math.max(frame.x, Math.min(frame.x + frame.width - width, x));
    const x = fitX(radialX);
    const highest = frame.y;
    const lowest = Math.max(highest, frame.y + frame.height - height);
    const preferred = Math.max(highest, Math.min(lowest, targetY(label)));
    const placeAt = (left: number, stayOutside: boolean) => {
      const blocked = occupied.filter(other => left + width + LABEL_GAP > other.x && other.x + other.width + LABEL_GAP > left)
        .map(other => [other.y - height - LABEL_GAP, other.y + other.height + LABEL_GAP]);
      if (stayOutside) {
        const nearest = Math.max(left, Math.min(sector.x, left + width));
        const span = Math.sqrt((sector.outer + LABEL_GAP) ** 2 - (nearest - sector.x) ** 2);
        if (span > 0) blocked.push([sector.y - span - height, sector.y + span]);
      }
      blocked.sort((a, b) => a[0] - b[0]);
      const y = nearestFreePosition(blocked, preferred, highest, lowest);
      return y === undefined ? undefined : { ...label.box, x: left, y };
    };
    let box = placeAt(x, false);
    if (!box) {
      const columns = new Set([fitX(frame.x), fitX(frame.x + frame.width - width), fitX(sector.x - width / 2)]);
      for (const other of occupied) {
        columns.add(fitX(other.x - width - LABEL_GAP));
        columns.add(fitX(other.x + other.width + LABEL_GAP));
      }
      const candidates = [...columns].sort((a, b) => Math.abs(a - x) - Math.abs(b - x) || a - b);
      for (const stayOutside of [true, false]) {
        let distance = Infinity;
        for (const left of candidates) {
          const dx = left - x;
          if (dx * dx >= distance) break;
          const candidate = placeAt(left, stayOutside);
          if (!candidate) continue;
          const dy = candidate.y - preferred;
          const candidateDistance = dx * dx + dy * dy;
          if (candidateDistance < distance) {
            box = candidate;
            distance = candidateDistance;
          }
        }
        if (box) break;
      }
    }
    box ??= { ...label.box, x, y: preferred };
    occupied.push(box);
    placed.set(label, { box, outside: true });
  }

  for (const label of labels) {
    const position = placed.get(label);
    label.draw(position?.box ?? label.box, position?.outside);
  }
}

function nearestFreePosition(blocked: number[][], preferred: number, highest: number, lowest: number): number | undefined {
  let start = highest;
  let closest: number | undefined;
  const consider = (end: number) => {
    if (end < start) return;
    const position = Math.max(start, Math.min(end, preferred));
    if (closest === undefined || Math.abs(position - preferred) < Math.abs(closest - preferred)) closest = position;
  };
  for (const [from, to] of blocked) {
    if (from >= lowest) break;
    consider(from);
    start = Math.max(start, to);
    if (start > lowest) break;
  }
  consider(lowest);
  return closest;
}

function insideFrame(box: CircularLabelBox, frame: CircularLabelBox): boolean {
  return box.x >= frame.x && box.y >= frame.y && box.x + box.width <= frame.x + frame.width &&
    box.y + box.height <= frame.y + frame.height;
}

function overlaps(a: CircularLabelBox, b: CircularLabelBox): boolean {
  return a.x < b.x + b.width + LABEL_GAP && a.x + a.width + LABEL_GAP > b.x &&
    a.y < b.y + b.height + LABEL_GAP && a.y + a.height + LABEL_GAP > b.y;
}

function insideSector(box: CircularLabelBox, sector: CircularLabelSector): boolean {
  const left = box.x - sector.x;
  const right = left + box.width;
  const top = box.y - sector.y;
  const bottom = top + box.height;
  const nearestX = Math.max(left, Math.min(right, 0));
  const nearestY = Math.max(top, Math.min(bottom, 0));
  if ((sector.inner > 0 || sector.sweep < TAU) && Math.hypot(nearestX, nearestY) <= sector.inner) return false;
  const middle = sector.angle + sector.sweep / 2;
  for (const x of [left, right]) for (const y of [top, bottom]) {
    if (Math.hypot(x, y) > sector.outer) return false;
    const angle = Math.atan2(y, x);
    const distance = Math.abs(Math.atan2(Math.sin(angle - middle), Math.cos(angle - middle)));
    if (distance > sector.sweep / 2) return false;
  }
  return true;
}
