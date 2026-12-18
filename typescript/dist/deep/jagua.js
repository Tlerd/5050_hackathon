"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EdgeBoxes = exports.HazardIndex = exports.Surrogate = void 0;
exports.polyWithinDistJagua = polyWithinDistJagua;
exports.polesWithinDist = polesWithinDist;
exports.worldPolyNarrowWithinDist = worldPolyNarrowWithinDist;
exports.circlePolyWithinDist = circlePolyWithinDist;
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
//
// TypeScript port of rust/src/jagua_cd.rs (hackathon2026 rust-sparrow-hybrid), which is
// derived from jagua-rs (https://github.com/JeroenGar/jagua-rs, commit 783a1f27171c3ee64c0ac7282d961ff210bb97ee):
// - src/collision_detection/hazard_index.rs
// - src/collision_detection/narrow_phase.rs (EdgeBoxes)
// - src/geometry/fail_fast/pole.rs
// - src/geometry/fail_fast/sp_surrogate.rs
const rgeom_1 = require("./rgeom");
const poleArea = (p) => Math.PI * p.r * p.r;
class Surrogate {
    poles;
    nFfPoles;
    convexHullArea;
    diameter;
    constructor(poles, nFfPoles, convexHullArea, diameter) {
        this.poles = poles;
        this.nFfPoles = nFfPoles;
        this.convexHullArea = convexHullArea;
        this.diameter = diameter;
    }
    static fromPolygon(pts, polyAreaV) {
        const hull = (0, rgeom_1.convexHull)(pts);
        const convexHullArea = Math.max((0, rgeom_1.polygonArea)(hull), polyAreaV);
        let maxD = 0;
        for (let i = 0; i < hull.length; i++) {
            for (let j = i + 1; j < hull.length; j++) {
                const dx = hull[i][0] - hull[j][0];
                const dy = hull[i][1] - hull[j][1];
                const d2 = dx * dx + dy * dy;
                if (d2 > maxD)
                    maxD = d2;
            }
        }
        const poles = generateSurrogatePoles(pts, polyAreaV, [[64, 0.0], [16, 0.8], [8, 0.9]]);
        const target = polyAreaV * 0.5;
        let covered = 0;
        let nff = poles.length;
        for (let i = 0; i < poles.length; i++) {
            covered += poleArea(poles[i]);
            if (covered >= target) {
                nff = i + 1;
                break;
            }
        }
        return new Surrogate(poles, nff, convexHullArea, Math.sqrt(maxD));
    }
    static fromCircle(cx, cy, r) {
        return new Surrogate([{ x: cx, y: cy, r }], 1, Math.PI * r * r, 2 * r);
    }
    ffPoles() {
        return this.poles.slice(0, this.nFfPoles);
    }
    transformed(c, s, tx, ty) {
        return new Surrogate(this.poles.map((p) => ({ x: p.x * c - p.y * s + tx, y: p.x * s + p.y * c + ty, r: p.r })), this.nFfPoles, this.convexHullArea, this.diameter);
    }
}
exports.Surrogate = Surrogate;
const POI_TREE_DEPTHS = [10, 14, 18, 22];
function generateSurrogatePoles(pts, polyAreaV, limits) {
    if (pts.length < 3 || polyAreaV <= 0)
        return [];
    const bbox = (0, rgeom_1.computeBBox)(pts);
    let poi = null;
    for (const d of POI_TREE_DEPTHS) {
        poi = searchPole(pts, bbox, [], d);
        if (poi)
            break;
    }
    if (!poi) {
        let cx = 0, cy = 0;
        for (const p of pts) {
            cx += p[0];
            cy += p[1];
        }
        poi = { x: cx / pts.length, y: cy / pts.length, r: 1e-4 };
    }
    const all = [poi];
    let total = poleArea(poi);
    for (;;) {
        const cov = total / polyAreaV;
        let active = Infinity;
        for (const [n, th] of limits)
            if (cov > th && n < active)
                active = n;
        if (active !== Infinity && all.length >= active)
            break;
        const next = searchPole(pts, bbox, all, POI_TREE_DEPTHS[0]);
        if (!next)
            break;
        if (next.r <= 1e-6)
            break;
        total += poleArea(next);
        all.push(next);
        if (all.length >= 128)
            break;
    }
    return all;
}
function poiNew(bbox, level, pts, poles) {
    const w = bbox[2] - bbox[0];
    const h = bbox[3] - bbox[1];
    const radius = 0.5 * Math.sqrt(w * w + h * h);
    const cx = 0.5 * (bbox[0] + bbox[2]);
    const cy = 0.5 * (bbox[1] + bbox[3]);
    const inside = (0, rgeom_1.pointInPolygon)(cx, cy, pts);
    let outsidePoles = true;
    for (const p of poles) {
        const dx = cx - p.x, dy = cy - p.y;
        if (!(dx * dx + dy * dy >= p.r * p.r)) {
            outsidePoles = false;
            break;
        }
    }
    let minDist = Infinity;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        const d = Math.sqrt((0, rgeom_1.pointSegDistSq)(cx, cy, a[0], a[1], b[0], b[1]));
        if (d < minDist)
            minDist = d;
    }
    for (const p of poles) {
        const dx = cx - p.x, dy = cy - p.y;
        const d = Math.abs(Math.sqrt(dx * dx + dy * dy) - p.r);
        if (d < minDist)
            minDist = d;
    }
    return { level, bbox, radius, distance: inside && outsidePoles ? minDist : -minDist };
}
function poiSplit(node, pts, poles) {
    if (node.level === 0)
        return null;
    const [x0, y0, x1, y1] = node.bbox;
    const mx = 0.5 * (x0 + x1);
    const my = 0.5 * (y0 + y1);
    if (!(x0 < mx && mx < x1 && y0 < my && my < y1))
        return null;
    const nl = node.level - 1;
    return [
        poiNew([x0, y0, mx, my], nl, pts, poles),
        poiNew([mx, y0, x1, my], nl, pts, poles),
        poiNew([x0, my, mx, y1], nl, pts, poles),
        poiNew([mx, my, x1, y1], nl, pts, poles),
    ];
}
function searchPole(pts, bbox, poles, depth) {
    const w = bbox[2] - bbox[0];
    const h = bbox[3] - bbox[1];
    const side = Math.max(w, h);
    const cx = 0.5 * (bbox[0] + bbox[2]);
    const cy = 0.5 * (bbox[1] + bbox[3]);
    const sq = [cx - 0.5 * side, cy - 0.5 * side, cx + 0.5 * side, cy + 0.5 * side];
    const queue = [poiNew(sq, depth, pts, poles)];
    let head = 0;
    let best = null;
    while (head < queue.length) {
        const node = queue[head++];
        const bestR = best ? best.r : 0;
        if (node.distance > bestR) {
            best = { x: 0.5 * (node.bbox[0] + node.bbox[2]), y: 0.5 * (node.bbox[1] + node.bbox[3]), r: node.distance };
        }
        const br = best ? best.r : 0;
        if (node.radius + node.distance > br) {
            const ch = poiSplit(node, pts, poles);
            if (ch)
                for (const c of ch)
                    queue.push(c);
        }
    }
    return best;
}
/** Hazard bounding boxes sorted by x_min (chunked max-x for skipping). */
class HazardIndex {
    keys = [];
    xMin = [];
    yMin = [];
    xMax = [];
    yMax = [];
    chunkXMax = [];
    clone() {
        const h = new HazardIndex();
        h.keys = this.keys.slice();
        h.xMin = this.xMin.slice();
        h.yMin = this.yMin.slice();
        h.xMax = this.xMax.slice();
        h.yMax = this.yMax.slice();
        h.chunkXMax = this.chunkXMax.slice();
        return h;
    }
    partition(x) {
        let lo = 0, hi = this.xMin.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (this.xMin[mid] <= x)
                lo = mid + 1;
            else
                hi = mid;
        }
        return lo;
    }
    insert(key, bb) {
        const i = this.partition(bb[0]);
        this.keys.splice(i, 0, key);
        this.xMin.splice(i, 0, bb[0]);
        this.yMin.splice(i, 0, bb[1]);
        this.xMax.splice(i, 0, bb[2]);
        this.yMax.splice(i, 0, bb[3]);
        this.updateChunks(Math.floor(i / 64));
    }
    remove(key, bb) {
        let start = 0;
        {
            let lo = 0, hi = this.xMin.length;
            while (lo < hi) {
                const mid = (lo + hi) >>> 1;
                if (this.xMin[mid] < bb[0])
                    lo = mid + 1;
                else
                    hi = mid;
            }
            start = lo;
        }
        let i = start;
        while (i < this.keys.length && this.keys[i] !== key)
            i++;
        if (i >= this.keys.length)
            throw new Error("hazard not in index");
        this.keys.splice(i, 1);
        this.xMin.splice(i, 1);
        this.yMin.splice(i, 1);
        this.xMax.splice(i, 1);
        this.yMax.splice(i, 1);
        this.updateChunks(Math.floor(i / 64));
    }
    truncateKeysAbove(keepLen) {
        let w = 0;
        for (let r = 0; r < this.keys.length; r++) {
            if (this.keys[r] < keepLen) {
                if (w !== r) {
                    this.keys[w] = this.keys[r];
                    this.xMin[w] = this.xMin[r];
                    this.yMin[w] = this.yMin[r];
                    this.xMax[w] = this.xMax[r];
                    this.yMax[w] = this.yMax[r];
                }
                w++;
            }
        }
        this.keys.length = w;
        this.xMin.length = w;
        this.yMin.length = w;
        this.xMax.length = w;
        this.yMax.length = w;
        this.updateChunks(0);
    }
    updateChunks(first) {
        this.chunkXMax.length = first;
        for (let s = first * 64; s < this.xMax.length; s += 64) {
            let m = -Infinity;
            const e = Math.min(s + 64, this.xMax.length);
            for (let k = s; k < e; k++)
                if (this.xMax[k] > m)
                    m = this.xMax[k];
            this.chunkXMax.push(m);
        }
    }
    anyOverlapping(r, f) {
        const n = this.xMin.length;
        const hi = n <= 64 ? n : this.partition(r[2]);
        for (let c = 0; c < this.chunkXMax.length; c++) {
            const start = c * 64;
            if (start >= hi)
                break;
            if (this.chunkXMax[c] < r[0])
                continue;
            const end = Math.min(start + 64, hi);
            for (let i = start; i < end; i++) {
                if (this.xMin[i] <= r[2] && this.xMax[i] >= r[0] && this.yMin[i] <= r[3] && this.yMax[i] >= r[1]) {
                    if (f(this.keys[i]))
                        return true;
                }
            }
        }
        return false;
    }
}
exports.HazardIndex = HazardIndex;
/** Per-edge bounding boxes of a polygon. */
class EdgeBoxes {
    xMin;
    yMin;
    xMax;
    yMax;
    constructor(pts) {
        const n = pts.length;
        this.xMin = new Array(n);
        this.yMin = new Array(n);
        this.xMax = new Array(n);
        this.yMax = new Array(n);
        for (let i = 0; i < n; i++) {
            const a = pts[i];
            const b = pts[(i + 1) % n];
            this.xMin[i] = Math.min(a[0], b[0]);
            this.yMin[i] = Math.min(a[1], b[1]);
            this.xMax[i] = Math.max(a[0], b[0]);
            this.yMax[i] = Math.max(a[1], b[1]);
        }
    }
    anyEdgeOverlapping(r, f) {
        const n = this.xMin.length;
        for (let i = 0; i < n; i++) {
            if (this.xMin[i] <= r[2] && this.xMax[i] >= r[0] && this.yMin[i] <= r[3] && this.yMax[i] >= r[1]) {
                if (f(i))
                    return true;
            }
        }
        return false;
    }
}
exports.EdgeBoxes = EdgeBoxes;
function polyWithinDistJagua(aLocal, aFf, nx, ny, aw, ah, bPts, bFf, bBox, bEdges, gap, gapSq) {
    const ab = [nx, ny, nx + aw, ny + ah];
    if (!(0, rgeom_1.bboxesWithinGap)(ab, bBox, gap))
        return false;
    for (const pa of aFf) {
        const pax = pa.x + nx, pay = pa.y + ny;
        for (const pb of bFf) {
            const th = pa.r + pb.r + gap;
            const dx = pax - pb.x, dy = pay - pb.y;
            if (dx * dx + dy * dy <= th * th)
                return true;
        }
    }
    if (ab[2] >= bBox[0] && bBox[2] >= ab[0] && ab[3] >= bBox[1] && bBox[3] >= ab[1]) {
        const ax0 = aLocal[0][0] + nx, ay0 = aLocal[0][1] + ny;
        if (ax0 >= bBox[0] && ax0 <= bBox[2] && ay0 >= bBox[1] && ay0 <= bBox[3] && (0, rgeom_1.pointInPolygon)(ax0, ay0, bPts))
            return true;
        const bx0 = bPts[0][0], by0 = bPts[0][1];
        if (bx0 >= ab[0] && bx0 <= ab[2] && by0 >= ab[1] && by0 <= ab[3] && (0, rgeom_1.pointInPolygonTranslated)(bx0, by0, aLocal, nx, ny))
            return true;
    }
    const na = aLocal.length;
    const nb = bPts.length;
    const ea = [0, 0, 0, 0];
    for (let i = 0; i < na; i++) {
        const p0 = aLocal[i];
        const p1 = aLocal[(i + 1) % na];
        const ax = p0[0] + nx, ay = p0[1] + ny, bx = p1[0] + nx, by = p1[1] + ny;
        ea[0] = Math.min(ax, bx) - gap;
        ea[1] = Math.min(ay, by) - gap;
        ea[2] = Math.max(ax, bx) + gap;
        ea[3] = Math.max(ay, by) + gap;
        if (ea[2] < bBox[0] || ea[0] > bBox[2] || ea[3] < bBox[1] || ea[1] > bBox[3])
            continue;
        if (bEdges.anyEdgeOverlapping(ea, (j) => {
            const q0 = bPts[j];
            const q1 = bPts[(j + 1) % nb];
            return (0, rgeom_1.segSegDistSq)(ax, ay, bx, by, q0[0], q0[1], q1[0], q1[1]) <= gapSq;
        }))
            return true;
    }
    return false;
}
function polesWithinDist(a, b, gap) {
    for (const pa of a) {
        for (const pb of b) {
            const th = pa.r + pb.r + gap;
            const dx = pa.x - pb.x, dy = pa.y - pb.y;
            if (dx * dx + dy * dy <= th * th)
                return true;
        }
    }
    return false;
}
function worldPolyNarrowWithinDist(aPts, aBox, bPts, bBox, bEdges, gap, gapSq) {
    if (!(0, rgeom_1.bboxesWithinGap)(aBox, bBox, gap))
        return false;
    if (aBox[2] >= bBox[0] && bBox[2] >= aBox[0] && aBox[3] >= bBox[1] && bBox[3] >= aBox[1]) {
        const ax0 = aPts[0][0], ay0 = aPts[0][1];
        if (ax0 >= bBox[0] && ax0 <= bBox[2] && ay0 >= bBox[1] && ay0 <= bBox[3] && (0, rgeom_1.pointInPolygon)(ax0, ay0, bPts))
            return true;
        const bx0 = bPts[0][0], by0 = bPts[0][1];
        if (bx0 >= aBox[0] && bx0 <= aBox[2] && by0 >= aBox[1] && by0 <= aBox[3] && (0, rgeom_1.pointInPolygon)(bx0, by0, aPts))
            return true;
    }
    const na = aPts.length;
    const nb = bPts.length;
    const ea = [0, 0, 0, 0];
    for (let i = 0; i < na; i++) {
        const p0 = aPts[i];
        const p1 = aPts[(i + 1) % na];
        ea[0] = Math.min(p0[0], p1[0]) - gap;
        ea[1] = Math.min(p0[1], p1[1]) - gap;
        ea[2] = Math.max(p0[0], p1[0]) + gap;
        ea[3] = Math.max(p0[1], p1[1]) + gap;
        if (ea[2] < bBox[0] || ea[0] > bBox[2] || ea[3] < bBox[1] || ea[1] > bBox[3])
            continue;
        if (bEdges.anyEdgeOverlapping(ea, (j) => {
            const q0 = bPts[j];
            const q1 = bPts[(j + 1) % nb];
            return (0, rgeom_1.segSegDistSq)(p0[0], p0[1], p1[0], p1[1], q0[0], q0[1], q1[0], q1[1]) <= gapSq;
        }))
            return true;
    }
    return false;
}
function circlePolyWithinDist(cx, cy, r, bPts, bBox, bEdges, gap) {
    const th = r + gap;
    const ce = [cx - th, cy - th, cx + th, cy + th];
    if (ce[2] < bBox[0] || ce[0] > bBox[2] || ce[3] < bBox[1] || ce[1] > bBox[3])
        return false;
    if (cx >= bBox[0] && cx <= bBox[2] && cy >= bBox[1] && cy <= bBox[3] && (0, rgeom_1.pointInPolygon)(cx, cy, bPts))
        return true;
    const thSq = th * th;
    const nb = bPts.length;
    return bEdges.anyEdgeOverlapping(ce, (j) => {
        const q0 = bPts[j];
        const q1 = bPts[(j + 1) % nb];
        return (0, rgeom_1.pointSegDistSq)(cx, cy, q0[0], q0[1], q1[0], q1[1]) <= thSq;
    });
}
