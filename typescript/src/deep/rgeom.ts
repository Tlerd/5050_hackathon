// Geometry helpers ported from rust/src/geom.rs (hackathon2026 rust-sparrow-hybrid).
export type P2 = [number, number];
export type BBox = [number, number, number, number];

export function polygonArea(pts: P2[]): number {
  const n = pts.length;
  if (n < 3) return 0;
  let sum = 0;
  let j = n - 1;
  for (let i = 0; i < n; i++) {
    sum += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    j = i;
  }
  return 0.5 * Math.abs(sum);
}

export function polygonPerimeter(pts: P2[]): number {
  const n = pts.length;
  if (n < 2) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    s += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return s;
}

export function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

export function convexHull(pts: P2[]): P2[] {
  if (pts.length <= 3) return pts.slice();
  const sorted = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const ded: P2[] = [];
  for (const p of sorted) {
    const l = ded[ded.length - 1];
    if (l && Math.abs(l[0] - p[0]) < 1e-12 && Math.abs(l[1] - p[1]) < 1e-12) continue;
    ded.push(p);
  }
  if (ded.length <= 2) return ded;
  const build = (seq: P2[]): P2[] => {
    const h: P2[] = [];
    for (const p of seq) {
      while (h.length >= 2) {
        const a = h[h.length - 2];
        const b = h[h.length - 1];
        if (cross(b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1]) <= 0) h.pop();
        else break;
      }
      h.push(p);
    }
    return h;
  };
  const lower = build(ded);
  const upper = build(ded.slice().reverse());
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

export function normDeg(deg: number): number {
  let m = ((deg % 360) + 360) % 360;
  if (Math.abs(m - 360) < 1e-12) m = 0;
  return m;
}

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export function pieceSpecialAngles(pts: P2[]): [number, number] {
  const n = pts.length;
  if (n < 2) return [0, 0];
  let bestLen = -1;
  let longest = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = dx * dx + dy * dy;
    if (l > bestLen) {
      bestLen = l;
      longest = normDeg(-Math.atan2(dy, dx) * R2D);
    }
  }
  const hull = convexHull(pts);
  if (hull.length < 3) return [longest, longest];
  let bestArea = Infinity;
  let bestMbr = 0;
  const hn = hull.length;
  for (let i = 0; i < hn; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hn];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    if (dx * dx + dy * dy < 1e-18) continue;
    const deg = normDeg(-Math.atan2(dy, dx) * R2D);
    const rad = deg * D2R;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
    for (const [hx, hy] of hull) {
      const rx = hx * c - hy * s;
      const ry = hx * s + hy * c;
      if (rx < mnx) mnx = rx;
      if (ry < mny) mny = ry;
      if (rx > mxx) mxx = rx;
      if (ry > mxy) mxy = ry;
    }
    const area = (mxx - mnx) * (mxy - mny);
    if (area < bestArea) {
      bestArea = area;
      bestMbr = deg;
    }
  }
  return [bestMbr, longest];
}

export interface RotFull {
  pts: P2[];
  w: number;
  h: number;
  c: number;
  s: number;
  sx: number;
  sy: number;
}

export function rotateAndNormalizeFull(pts: P2[], deg: number): RotFull {
  const rad = deg * D2R;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const out: P2[] = new Array(pts.length);
  let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const x = pts[i][0];
    const y = pts[i][1];
    const rx = x * c - y * s;
    const ry = x * s + y * c;
    if (rx < mnx) mnx = rx;
    if (ry < mny) mny = ry;
    if (rx > mxx) mxx = rx;
    if (ry > mxy) mxy = ry;
    out[i] = [rx, ry];
  }
  for (const p of out) {
    p[0] -= mnx;
    p[1] -= mny;
  }
  return { pts: out, w: mxx - mnx, h: mxy - mny, c, s, sx: -mnx, sy: -mny };
}

export function circumscribedCirclePoly(r: number, n: number): P2[] {
  const step = (2 * Math.PI) / n;
  const half = Math.PI / n;
  const bigR = r / Math.cos(half);
  const pts: P2[] = [];
  for (let i = 0; i < n; i++) {
    const th = half + step * i;
    pts.push([r + bigR * Math.cos(th), r + bigR * Math.sin(th)]);
  }
  return pts;
}

export function computeBBox(pts: P2[]): BBox {
  let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
  for (const [x, y] of pts) {
    if (x < mnx) mnx = x;
    if (y < mny) mny = y;
    if (x > mxx) mxx = x;
    if (y > mxy) mxy = y;
  }
  return [mnx, mny, mxx, mxy];
}

export function pointInPolygon(px: number, py: number, pts: P2[]): boolean {
  const n = pts.length;
  let inside = false;
  let j = n - 1;
  for (let i = 0; i < n; i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    j = i;
  }
  return inside;
}

export function pointInPolygonTranslated(px: number, py: number, pts: P2[], tx: number, ty: number): boolean {
  const n = pts.length;
  let inside = false;
  let j = n - 1;
  for (let i = 0; i < n; i++) {
    const xi = pts[i][0] + tx, yi = pts[i][1] + ty, xj = pts[j][0] + tx, yj = pts[j][1] + ty;
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    j = i;
  }
  return inside;
}

function segsProperlyIntersect(
  ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number
): boolean {
  const cdx = dx - cx, cdy = dy - cy;
  const d1 = cross(cdx, cdy, ax - cx, ay - cy);
  const d2 = cross(cdx, cdy, bx - cx, by - cy);
  if (!((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0))) return false;
  const abx = bx - ax, aby = by - ay;
  const d3 = cross(abx, aby, cx - ax, cy - ay);
  const d4 = cross(abx, aby, dx - ax, dy - ay);
  return (d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0);
}

export function pointSegDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  if (len === 0) {
    const ex = px - ax, ey = py - ay;
    return ex * ex + ey * ey;
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / len;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + t * dx - px, cy = ay + t * dy - py;
  return cx * cx + cy * cy;
}

export function segSegDistSq(
  ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number
): number {
  if (segsProperlyIntersect(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
  const d1 = pointSegDistSq(ax, ay, cx, cy, dx, dy);
  const d2 = pointSegDistSq(bx, by, cx, cy, dx, dy);
  const d3 = pointSegDistSq(cx, cy, ax, ay, bx, by);
  const d4 = pointSegDistSq(dx, dy, ax, ay, bx, by);
  return Math.min(d1, d2, d3, d4);
}

export function bboxesWithinGap(a: BBox, b: BBox, gap: number): boolean {
  return !(a[2] + gap < b[0] || b[2] + gap < a[0] || a[3] + gap < b[1] || b[3] + gap < a[1]);
}
