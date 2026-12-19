// Problem validation, piece geometry, colours and thumbnails.

export const SVG_NS = "http://www.w3.org/2000/svg";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** Validate the shape of a problem JSON. Returns { ok, errors, problem }. */
export function validateProblem(obj, fabric) {
  const errors = [];
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { ok: false, errors: ["Tệp không phải một đối tượng JSON."] };
  }
  const L = obj.L ?? fabric?.L;
  const W = obj.W ?? fabric?.W;
  if (!isNum(L) || !isNum(W) || L <= 0 || W <= 0) errors.push("Thiếu kích thước vải hợp lệ (L, W).");
  if (!Array.isArray(obj.pieces) || obj.pieces.length === 0) {
    errors.push("Thiếu mảng \"pieces\" hoặc mảng rỗng.");
    return { ok: false, errors };
  }
  const seen = new Set();
  obj.pieces.forEach((p, i) => {
    const where = `Mảnh thứ ${i + 1}`;
    if (!p || typeof p !== "object") return errors.push(`${where}: không phải đối tượng.`);
    if (typeof p.id !== "string" || !p.id) errors.push(`${where}: thiếu "id" dạng chuỗi.`);
    else if (seen.has(p.id)) errors.push(`${where}: "id" ${p.id} bị trùng.`);
    else seen.add(p.id);
    if (!Number.isInteger(p.quantity) || p.quantity < 1) errors.push(`${where}: "quantity" phải là số nguyên dương.`);
    const hasPoly = Array.isArray(p.vertices);
    const hasCircle = p.radius !== undefined;
    if (hasPoly === hasCircle) {
      errors.push(`${where}: cần đúng một trong "vertices" hoặc "radius".`);
    } else if (hasPoly) {
      const okPts = p.vertices.length >= 3 && p.vertices.every((v) => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]));
      if (!okPts) errors.push(`${where}: "vertices" cần ít nhất 3 điểm [x, y].`);
    } else if (!isNum(p.radius) || p.radius <= 0) {
      errors.push(`${where}: "radius" phải là số dương.`);
    }
  });
  if (errors.length) return { ok: false, errors: errors.slice(0, 8).concat(errors.length > 8 ? [`… và ${errors.length - 8} lỗi khác.`] : []) };
  return { ok: true, errors: [], problem: { ...obj, L, W } };
}

export function pieceArea(p) {
  if (p.radius !== undefined) return Math.PI * p.radius * p.radius;
  let a = 0;
  const v = p.vertices;
  for (let i = 0; i < v.length; i++) {
    const [x1, y1] = v[i];
    const [x2, y2] = v[(i + 1) % v.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export function pieceBox(p) {
  if (p.radius !== undefined) return { x: -p.radius, y: -p.radius, w: 2 * p.radius, h: 2 * p.radius };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of p.vertices) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function problemStats(problem) {
  const types = problem.pieces.length;
  const pieces = problem.pieces.reduce((s, p) => s + p.quantity, 0);
  const setArea = problem.pieces.reduce((s, p) => s + p.quantity * pieceArea(p), 0);
  const fabricArea = problem.L * problem.W;
  return { types, pieces, setArea, fabricArea, maxSets: setArea > 0 ? Math.floor(fabricArea / setArea) : 0 };
}

/** Categorical dye colours: golden-angle hues, fixed chroma, readable on light fabric. */
export function typeColor(i) {
  const hue = (i * 137.508 + 205) % 360;
  const light = 64 + ((i * 7) % 3) * 5;
  return `hsl(${hue.toFixed(1)} 52% ${light}%)`;
}

export function setColor(setId) {
  const hue = (setId * 97.3 + 30) % 360;
  return `hsl(${hue.toFixed(1)} 48% ${60 + (setId % 3) * 6}%)`;
}

export function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

export function polygonPoints(vertices) {
  return vertices.map(([x, y]) => `${x},${y}`).join(" ");
}

/** A thumbnail SVG of one piece type, uniform scale, fitted into the tile. */
export function pieceThumbnail(p, color) {
  const b = pieceBox(p);
  const pad = Math.max(b.w, b.h) * 0.06 + 1;
  const svg = svgEl("svg", {
    viewBox: `${b.x - pad} ${b.y - pad} ${b.w + 2 * pad} ${b.h + 2 * pad}`,
    preserveAspectRatio: "xMidYMid meet",
    "aria-hidden": "true",
    focusable: "false",
  });
  const shape = p.radius !== undefined
    ? svgEl("circle", { cx: 0, cy: 0, r: p.radius })
    : svgEl("polygon", { points: polygonPoints(p.vertices) });
  shape.setAttribute("fill", color);
  shape.setAttribute("vector-effect", "non-scaling-stroke");
  svg.appendChild(shape);
  return svg;
}

/** Cheap stable hash for upload identity (FNV-1a). */
export function hashText(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// ---------------------------------------------------------------- placement transforms & violation checks

export const MIN_GAP = 1.0;
export const GEOM_EPS = 1e-6;

export function clonePlacement(m) {
  const copy = { ...m };
  if (Array.isArray(m.vertices)) copy.vertices = m.vertices.map(([x, y]) => [x, y]);
  if (Array.isArray(m.center)) copy.center = [m.center[0], m.center[1]];
  return copy;
}

export function clonePlacements(list) {
  return list.map(clonePlacement);
}

export function placementBox(m, radius = 0) {
  if (m.vertices) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of m.vertices) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
    return { x0, y0, x1, y1 };
  }
  const r = m.radius ?? radius ?? 0;
  const [cx, cy] = m.center;
  return { x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r };
}

export function placementCenter(m) {
  if (m.center) return [m.center[0], m.center[1]];
  const b = placementBox(m);
  return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
}

export function translatePlacement(m, dx, dy) {
  const next = clonePlacement(m);
  if (next.vertices) {
    for (let i = 0; i < next.vertices.length; i++) {
      next.vertices[i][0] += dx;
      next.vertices[i][1] += dy;
    }
  } else if (next.center) {
    next.center[0] += dx;
    next.center[1] += dy;
  }
  return next;
}

export function rotatePlacement(m, deg) {
  const next = clonePlacement(m);
  if (!next.vertices) return next;
  const [cx, cy] = placementCenter(m);
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  for (let i = 0; i < next.vertices.length; i++) {
    const vx = next.vertices[i][0] - cx;
    const vy = next.vertices[i][1] - cy;
    next.vertices[i][0] = cx + vx * cos - vy * sin;
    next.vertices[i][1] = cy + vx * sin + vy * cos;
  }
  return next;
}

export function pointToSegmentDistSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + t * dx - px;
  const cy = ay + t * dy - py;
  return cx * cx + cy * cy;
}

function orient(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function onSegment(ax, ay, bx, by, px, py) {
  const eps = 1e-9;
  return (
    px >= Math.min(ax, bx) - eps &&
    px <= Math.max(ax, bx) + eps &&
    py >= Math.min(ay, by) - eps &&
    py <= Math.max(ay, by) + eps
  );
}

export function segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
  const o1 = orient(ax, ay, bx, by, cx, cy);
  const o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay);
  const o4 = orient(cx, cy, dx, dy, bx, by);
  const eps = 1e-12;

  if ((o1 > eps && o2 < -eps || o1 < -eps && o2 > eps) &&
      (o3 > eps && o4 < -eps || o3 < -eps && o4 > eps)) {
    return true;
  }
  if (Math.abs(o1) <= eps && onSegment(ax, ay, bx, by, cx, cy)) return true;
  if (Math.abs(o2) <= eps && onSegment(ax, ay, bx, by, dx, dy)) return true;
  if (Math.abs(o3) <= eps && onSegment(cx, cy, dx, dy, ax, ay)) return true;
  if (Math.abs(o4) <= eps && onSegment(cx, cy, dx, dy, bx, by)) return true;
  return false;
}

export function pointInPolygon(px, py, verts) {
  let inside = false;
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    const [xi, yi] = verts[i];
    const [xj, yj] = verts[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

export function segmentToSegmentDistSq(ax, ay, bx, by, cx, cy, dx, dy) {
  if (segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
  let minSq = pointToSegmentDistSq(ax, ay, cx, cy, dx, dy);
  let d = pointToSegmentDistSq(bx, by, cx, cy, dx, dy);
  if (d < minSq) minSq = d;
  d = pointToSegmentDistSq(cx, cy, ax, ay, bx, by);
  if (d < minSq) minSq = d;
  d = pointToSegmentDistSq(dx, dy, ax, ay, bx, by);
  if (d < minSq) minSq = d;
  return minSq;
}

function circlePolygonDistance(cx, cy, r, verts) {
  if (pointInPolygon(cx, cy, verts)) return -r;
  let minSq = Infinity;
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    const [ax, ay] = verts[j];
    const [bx, by] = verts[i];
    const d = pointToSegmentDistSq(cx, cy, ax, ay, bx, by);
    if (d < minSq) minSq = d;
  }
  return Math.sqrt(minSq) - r;
}

export function placementDistance(a, ra, b, rb) {
  const aPoly = Array.isArray(a.vertices);
  const bPoly = Array.isArray(b.vertices);
  if (!aPoly && !bPoly) {
    return Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1]) - ra - rb;
  }
  if (!aPoly && bPoly) {
    return circlePolygonDistance(a.center[0], a.center[1], ra, b.vertices);
  }
  if (aPoly && !bPoly) {
    return circlePolygonDistance(b.center[0], b.center[1], rb, a.vertices);
  }

  const va = a.vertices;
  const vb = b.vertices;
  if (!va.length || !vb.length) return Infinity;
  if (pointInPolygon(va[0][0], va[0][1], vb) || pointInPolygon(vb[0][0], vb[0][1], va)) return 0;

  let minSq = Infinity;
  for (let i = 0; i < va.length; i++) {
    const [ax, ay] = va[i];
    const [bx, by] = va[(i + 1) % va.length];
    const ax0 = (ax < bx ? ax : bx) - MIN_GAP;
    const ax1 = (ax > bx ? ax : bx) + MIN_GAP;
    const ay0 = (ay < by ? ay : by) - MIN_GAP;
    const ay1 = (ay > by ? ay : by) + MIN_GAP;

    for (let j = 0; j < vb.length; j++) {
      const [cx, cy] = vb[j];
      const [dx, dy] = vb[(j + 1) % vb.length];
      if ((cx < dx ? dx : cx) < ax0 || (cx < dx ? cx : dx) > ax1) continue;
      if ((cy < dy ? dy : cy) < ay0 || (cy < dy ? cy : dy) > ay1) continue;
      const d = segmentToSegmentDistSq(ax, ay, bx, by, cx, cy, dx, dy);
      if (d === 0) return 0;
      if (d < minSq) minSq = d;
    }
  }
  return minSq === Infinity ? Infinity : Math.sqrt(minSq);
}

export function checkLayoutViolations(placements, problem) {
  const invalidIndices = new Set();
  const outOfBounds = [];
  const badPairs = [];
  const messages = [];
  if (!problem || !Array.isArray(placements) || !placements.length) {
    return { invalidIndices, outOfBounds, badPairs, count: 0, messages };
  }

  const L = problem.L;
  const W = problem.W;
  const radiusMap = new Map(problem.pieces.map((p) => [p.id, p.radius ?? 0]));
  const n = placements.length;
  const radii = new Array(n);
  const boxes = new Array(n);

  for (let i = 0; i < n; i++) {
    const m = placements[i];
    const r = m.vertices ? 0 : (m.radius ?? radiusMap.get(m.piece_id) ?? 0);
    radii[i] = r;
    const b = placementBox(m, r);
    boxes[i] = b;
    if (b.x0 < -GEOM_EPS || b.y0 < -GEOM_EPS || b.x1 > L + GEOM_EPS || b.y1 > W + GEOM_EPS) {
      outOfBounds.push(i);
      invalidIndices.add(i);
      messages.push(`Mảnh #${i + 1} (${m.piece_id}): ngoài khổ vải`);
    }
  }

  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => boxes[a].x0 - boxes[b].x0);
  for (let a = 0; a < n; a++) {
    const i = order[a];
    const bi = boxes[i];
    const maxX = bi.x1 + MIN_GAP;
    for (let b = a + 1; b < n; b++) {
      const j = order[b];
      const bj = boxes[j];
      if (bj.x0 > maxX) break;
      if (bj.y1 + MIN_GAP < bi.y0 || bj.y0 > bi.y1 + MIN_GAP) continue;
      const d = placementDistance(placements[i], radii[i], placements[j], radii[j]);
      if (d < MIN_GAP - GEOM_EPS) {
        badPairs.push({ i, j, dist: d });
        invalidIndices.add(i);
        invalidIndices.add(j);
        messages.push(
          d <= GEOM_EPS
            ? `Mảnh #${i + 1} ↔ #${j + 1}: chồng lấn`
            : `Mảnh #${i + 1} ↔ #${j + 1}: cách ${d.toFixed(2)} mm (< 1 mm)`,
        );
      }
    }
  }

  return { invalidIndices, outOfBounds, badPairs, count: outOfBounds.length + badPairs.length, messages };
}
