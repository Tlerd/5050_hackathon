// Organizer (BTC) page compatibility helpers: conversion, jitter, and clearance check.
// Pure functions; inputs are never mutated.

import { placementDistance, segmentToSegmentDistSq } from "./geometry.js";

function round6(v) {
  const r = Math.round(v * 1e10) / 1e10; // 6 decimals put edge pieces ~1e-6 outside the page frame
  return r === 0 ? 0 : r;
}

/** Area-weighted polygon centroid (matches .agy_ref/btc_clone.py and rung_nhe.py). */
export function centroid(verts) {
  let t = 0;
  let n = 0;
  let i = 0;
  const len = verts.length;
  for (let k = 0; k < len; k++) {
    const [r, o] = verts[k];
    const [a, c] = verts[(k + 1) % len];
    const m = r * c - a * o;
    t += m;
    n += (r + a) * m;
    i += (o + c) * m;
  }
  if (t === 0) return len ? [verts[0][0], verts[0][1]] : [0, 0];
  return [n / (3 * t), i / (3 * t)];
}

function maxRadiusFromCentroid(verts, g) {
  let R = 0;
  for (let i = 0; i < verts.length; i++) {
    const d = Math.hypot(verts[i][0] - g[0], verts[i][1] - g[1]);
    if (d > R) R = d;
  }
  return R;
}

function edgeAngleDeg(verts) {
  return (Math.atan2(verts[1][1] - verts[0][1], verts[1][0] - verts[0][0]) * 180) / Math.PI;
}

function placeWithMeta(origVerts, g, R, rot, x, y) {
  const ar = (rot * Math.PI) / 180;
  const co = Math.cos(ar);
  const si = Math.sin(ar);
  const cx = x + R;
  const cy = y + R;
  const gx = g[0];
  const gy = g[1];
  const out = new Array(origVerts.length);
  for (let i = 0; i < origVerts.length; i++) {
    const dx = origVerts[i][0] - gx;
    const dy = origVerts[i][1] - gy;
    out[i] = [cx + dx * co - dy * si, cy + dx * si + dy * co];
  }
  return out;
}

/** Reconstruct placed polygon vertices from organizer (rotation, x, y) fields. */
export function place(origVerts, rot, x, y) {
  const g = centroid(origVerts);
  const R = maxRadiusFromCentroid(origVerts, g);
  return placeWithMeta(origVerts, g, R, rot, x, y);
}

function cloneRawPlacement(m) {
  const copy = { ...m };
  if (Array.isArray(m.vertices)) copy.vertices = m.vertices.map(([x, y]) => [x, y]);
  if (Array.isArray(m.center)) copy.center = [m.center[0], m.center[1]];
  return copy;
}

function buildPieceMeta(problem) {
  const polyMeta = new Map();
  const radiusMap = new Map();
  for (const p of problem?.pieces ?? []) {
    if (Array.isArray(p.vertices) && p.vertices.length >= 2) {
      const g = centroid(p.vertices);
      const R = maxRadiusFromCentroid(p.vertices, g);
      const angP = edgeAngleDeg(p.vertices);
      polyMeta.set(p.id, { vertices: p.vertices, g, R, angP });
    } else if (p.radius !== undefined) {
      radiusMap.set(p.id, p.radius);
    }
  }
  return { polyMeta, radiusMap };
}

/**
 * Convert placements into organizer (BTC) JSON format.
 * Adds rotation, x, y (6 decimals) for polygons and x, y (no rotation) for circles.
 */
export function toBtcLayout(problem, placements) {
  const { polyMeta, radiusMap } = buildPieceMeta(problem);
  const list = Array.isArray(placements) ? placements : [];
  const out = new Array(list.length);

  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const q = cloneRawPlacement(m);
    if (Array.isArray(m.vertices) && m.vertices.length >= 2) {
      const meta = polyMeta.get(m.piece_id);
      if (meta) {
        const angV = edgeAngleDeg(m.vertices);
        let rot = round6((((angV - meta.angP) % 360) + 360) % 360);
        if (rot >= 360) rot = 0;
        const [cx, cy] = centroid(m.vertices);
        q.rotation = rot;
        q.x = round6(cx - meta.R);
        q.y = round6(cy - meta.R);
      }
    } else if (Array.isArray(m.center)) {
      const r = m.radius ?? radiusMap.get(m.piece_id) ?? 0;
      q.x = round6(m.center[0] - r);
      q.y = round6(m.center[1] - r);
      delete q.rotation;
    }
    out[i] = q;
  }

  return { placements: out };
}

/**
 * Rotate each polygon by stepDeg * (1 + k % 6) degrees about its centroid and
 * shift back inside [0, L] x [0, W]. Circles are skipped.
 */
const EDGE_MARGIN = 1e-4;

export function jitterPlacements(problem, placements, stepDeg = 1e-5) {
  const L = problem?.L ?? 6000;
  const W = problem?.W ?? 1500;
  const list = Array.isArray(placements) ? placements : [];
  const out = new Array(list.length);

  for (let k = 0; k < list.length; k++) {
    const m = list[k];
    const q = cloneRawPlacement(m);
    if (!Array.isArray(m.vertices) || m.vertices.length < 3) {
      out[k] = q;
      continue;
    }
    delete q.rotation;
    delete q.x;
    delete q.y;

    // Distinct tilt per piece (golden-ratio spread): two same-type pieces with the same
    // tilt keep parallel edges, and the BTC page flags those as touching.
    const d = ((stepDeg * (1 + ((k * 0.6180339887498949) % 1))) * Math.PI) / 180;
    const c = Math.cos(d);
    const s = Math.sin(d);
    const [cx, cy] = centroid(m.vertices);

    const v = new Array(m.vertices.length);
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < m.vertices.length; i++) {
      const vx = m.vertices[i][0] - cx;
      const vy = m.vertices[i][1] - cy;
      const nx = cx + vx * c - vy * s;
      const ny = cy + vx * s + vy * c;
      v[i] = [nx, ny];
      if (nx < x0) x0 = nx;
      if (nx > x1) x1 = nx;
      if (ny < y0) y0 = ny;
      if (ny > y1) y1 = ny;
    }

    // Keep a small margin: the page rebuilds each polygon from rotation/x/y and its own
    // rounding can push a piece sitting exactly on the border outside the frame.
    const dx = Math.max(0, EDGE_MARGIN - x0) - Math.max(0, x1 - (L - EDGE_MARGIN));
    const dy = Math.max(0, EDGE_MARGIN - y0) - Math.max(0, y1 - (W - EDGE_MARGIN));
    if (dx !== 0 || dy !== 0) {
      for (let i = 0; i < v.length; i++) {
        v[i][0] += dx;
        v[i][1] += dy;
      }
    }
    q.vertices = v;
    out[k] = q;
  }

  return out;
}

// ---------------------------------------------------------------- organizer page float clearance test port

function segD2(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const c = dx * dx + dy * dy;
  if (c === 0) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
  let m = ((px - ax) * dx + (py - ay) * dy) / c;
  if (m < 0) m = 0;
  else if (m > 1) m = 1;
  const ex = px - (ax + m * dx);
  const ey = py - (ay + m * dy);
  return ex * ex + ey * ey;
}

function et(p, a, b, c, d) {
  const e = 1e-9;
  const abx0 = a[0] < b[0] ? a[0] : b[0];
  const abx1 = a[0] > b[0] ? a[0] : b[0];
  const aby0 = a[1] < b[1] ? a[1] : b[1];
  const aby1 = a[1] > b[1] ? a[1] : b[1];
  const cdx0 = c[0] < d[0] ? c[0] : d[0];
  const cdx1 = c[0] > d[0] ? c[0] : d[0];
  const cdy0 = c[1] < d[1] ? c[1] : d[1];
  const cdy1 = c[1] > d[1] ? c[1] : d[1];
  return (
    abx0 - e <= p[0] && p[0] <= abx1 + e &&
    aby0 - e <= p[1] && p[1] <= aby1 + e &&
    cdx0 - e <= p[0] && p[0] <= cdx1 + e &&
    cdy0 - e <= p[1] && p[1] <= cdy1 + e
  );
}

function un(e, t, n, i) {
  const k = 1e-5;
  const ex0 = e[0] < t[0] ? e[0] : t[0];
  const ex1 = e[0] > t[0] ? e[0] : t[0];
  const ey0 = e[1] < t[1] ? e[1] : t[1];
  const ey1 = e[1] > t[1] ? e[1] : t[1];
  const nx0 = n[0] < i[0] ? n[0] : i[0];
  const nx1 = n[0] > i[0] ? n[0] : i[0];
  const ny0 = n[1] < i[1] ? n[1] : i[1];
  const ny1 = n[1] > i[1] ? n[1] : i[1];
  if (ex1 < nx0 - k || nx1 < ex0 - k || ey1 < ny0 - k || ny1 < ey0 - k) return false;

  const r = t[0] - e[0];
  const o = t[1] - e[1];
  const a = i[0] - n[0];
  const c = i[1] - n[1];
  const m = r * c - o * a;
  if (Math.abs(m) > 1e-12) {
    const h = ((n[0] - e[0]) * o - (n[1] - e[1]) * r) / m;
    const f = ((n[0] - e[0]) * c - (n[1] - e[1]) * a) / m;
    return -1e-9 <= f && f <= 1 + 1e-9 && -1e-9 <= h && h <= 1 + 1e-9;
  }
  return et(e, e, t, n, i) || et(t, e, t, n, i) || et(n, e, t, n, i) || et(i, e, t, n, i);
}

function pageViolation(e, t, g) {
  const n = Math.max(0, g - 1e-6);
  const ne = e.length;
  const nt = t.length;
  for (let s = 0; s < ne; s++) {
    const es = e[s];
    const es1 = e[(s + 1) % ne];
    for (let a = 0; a < nt; a++) {
      if (un(es, es1, t[a], t[(a + 1) % nt])) return "segments 'intersect'";
    }
  }
  for (let s = 0; s < ne; s++) {
    const es = e[s];
    const es1 = e[(s + 1) % ne];
    for (let a = 0; a < nt; a++) {
      const ta = t[a];
      const ta1 = t[(a + 1) % nt];
      if (
        Math.sqrt(segD2(es[0], es[1], ta[0], ta[1], ta1[0], ta1[1])) + 1e-10 < n ||
        Math.sqrt(segD2(ta[0], ta[1], es[0], es[1], es1[0], es1[1])) + 1e-10 < n
      ) {
        return "distance < g";
      }
    }
  }
  return null;
}

function unprunedPolyDistance(va, vb) {
  let minSq = Infinity;
  const na = va.length;
  const nb = vb.length;
  for (let i = 0; i < na; i++) {
    const [ax, ay] = va[i];
    const [bx, by] = va[(i + 1) % na];
    for (let j = 0; j < nb; j++) {
      const [cx, cy] = vb[j];
      const [dx, dy] = vb[(j + 1) % nb];
      const d = segmentToSegmentDistSq(ax, ay, bx, by, cx, cy, dx, dy);
      if (d === 0) return 0;
      if (d < minSq) minSq = d;
    }
  }
  return minSq === Infinity ? Infinity : Math.sqrt(minSq);
}

/**
 * Run the organizer page's float clearance check on all pairs whose bounding
 * boxes are within gap + 1.
 * Returns [{ i, j, aId, aSet, bId, bSet, why, exactDistance }].
 */
export function btcCheck(problem, placements, gap = 1) {
  const list = Array.isArray(placements) ? placements : [];
  const n = list.length;
  if (n < 2) return [];

  const { polyMeta, radiusMap } = buildPieceMeta(problem);
  const items = new Array(n);

  for (let i = 0; i < n; i++) {
    const m = list[i];
    const meta = polyMeta.get(m.piece_id);
    if (meta && (Array.isArray(m.vertices) || (Number.isFinite(m.rotation) && Number.isFinite(m.x) && Number.isFinite(m.y)))) {
      const verts =
        Number.isFinite(m.rotation) && Number.isFinite(m.x) && Number.isFinite(m.y)
          ? placeWithMeta(meta.vertices, meta.g, meta.R, m.rotation, m.x, m.y)
          : m.vertices;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let k = 0; k < verts.length; k++) {
        const vx = verts[k][0];
        const vy = verts[k][1];
        if (vx < x0) x0 = vx;
        if (vx > x1) x1 = vx;
        if (vy < y0) y0 = vy;
        if (vy > y1) y1 = vy;
      }
      items[i] = { isPoly: true, verts, r: 0, shape: { vertices: verts }, x0, y0, x1, y1 };
    } else if (Array.isArray(m.vertices)) {
      const verts = m.vertices;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let k = 0; k < verts.length; k++) {
        const vx = verts[k][0];
        const vy = verts[k][1];
        if (vx < x0) x0 = vx;
        if (vx > x1) x1 = vx;
        if (vy < y0) y0 = vy;
        if (vy > y1) y1 = vy;
      }
      items[i] = { isPoly: true, verts, r: 0, shape: { vertices: verts }, x0, y0, x1, y1 };
    } else if (Array.isArray(m.center) || (Number.isFinite(m.x) && Number.isFinite(m.y))) {
      const r = m.radius ?? radiusMap.get(m.piece_id) ?? 0;
      const center =
        Number.isFinite(m.x) && Number.isFinite(m.y)
          ? [m.x + r, m.y + r]
          : m.center;
      items[i] = {
        isPoly: false,
        verts: null,
        r,
        shape: { center },
        x0: center[0] - r,
        y0: center[1] - r,
        x1: center[0] + r,
        y1: center[1] + r,
      };
    } else {
      items[i] = null;
    }
  }

  const order = [];
  for (let i = 0; i < n; i++) {
    if (items[i]) order.push(i);
  }
  order.sort((a, b) => items[a].x0 - items[b].x0);

  const pad = gap + 1;
  const gEps = Math.max(0, gap - 1e-6);
  const bad = [];

  for (let a = 0; a < order.length; a++) {
    const i = order[a];
    const A = items[i];
    const maxX = A.x1 + pad;
    for (let b = a + 1; b < order.length; b++) {
      const j = order[b];
      const B = items[j];
      if (B.x0 > maxX) break;
      if (B.y1 + pad < A.y0 || B.y0 > A.y1 + pad) continue;

      const lo = i < j ? i : j;
      const hi = i < j ? j : i;
      const itemLo = items[lo];
      const itemHi = items[hi];

      let why = null;
      let exactDistance = Infinity;
      if (itemLo.isPoly && itemHi.isPoly) {
        why = pageViolation(itemLo.verts, itemHi.verts, gap);
        if (why) {
          exactDistance = placementDistance(itemLo.shape, 0, itemHi.shape, 0);
          if (!Number.isFinite(exactDistance)) {
            exactDistance = unprunedPolyDistance(itemLo.verts, itemHi.verts);
          }
        }
      } else {
        exactDistance = placementDistance(itemLo.shape, itemLo.r, itemHi.shape, itemHi.r);
        if (exactDistance + 1e-10 < gEps) why = "distance < g";
      }

      if (why) {
        const pLo = list[lo];
        const pHi = list[hi];
        bad.push({
          i: lo,
          j: hi,
          aId: pLo.piece_id,
          aSet: pLo.set_id,
          bId: pHi.piece_id,
          bSet: pHi.set_id,
          why,
          exactDistance,
        });
      }
    }
  }

  bad.sort((x, y) => x.i - y.i || x.j - y.j);
  return bad;
}
