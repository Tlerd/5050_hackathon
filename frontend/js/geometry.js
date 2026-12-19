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
