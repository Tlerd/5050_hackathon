"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.polygonArea = polygonArea;
exports.polygonPerimeter = polygonPerimeter;
exports.cross = cross;
exports.convexHull = convexHull;
exports.normDeg = normDeg;
exports.pieceSpecialAngles = pieceSpecialAngles;
exports.rotateAndNormalizeFull = rotateAndNormalizeFull;
exports.circumscribedCirclePoly = circumscribedCirclePoly;
exports.computeBBox = computeBBox;
exports.pointInPolygon = pointInPolygon;
exports.pointInPolygonTranslated = pointInPolygonTranslated;
exports.pointSegDistSq = pointSegDistSq;
exports.segSegDistSq = segSegDistSq;
exports.bboxesWithinGap = bboxesWithinGap;
function polygonArea(pts) {
    const n = pts.length;
    if (n < 3)
        return 0;
    let sum = 0;
    let j = n - 1;
    for (let i = 0; i < n; i++) {
        sum += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
        j = i;
    }
    return 0.5 * Math.abs(sum);
}
function polygonPerimeter(pts) {
    const n = pts.length;
    if (n < 2)
        return 0;
    let s = 0;
    for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        s += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    return s;
}
function cross(ax, ay, bx, by) {
    return ax * by - ay * bx;
}
function convexHull(pts) {
    if (pts.length <= 3)
        return pts.slice();
    const sorted = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const ded = [];
    for (const p of sorted) {
        const l = ded[ded.length - 1];
        if (l && Math.abs(l[0] - p[0]) < 1e-12 && Math.abs(l[1] - p[1]) < 1e-12)
            continue;
        ded.push(p);
    }
    if (ded.length <= 2)
        return ded;
    const build = (seq) => {
        const h = [];
        for (const p of seq) {
            while (h.length >= 2) {
                const a = h[h.length - 2];
                const b = h[h.length - 1];
                if (cross(b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1]) <= 0)
                    h.pop();
                else
                    break;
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
function normDeg(deg) {
    let m = ((deg % 360) + 360) % 360;
    if (Math.abs(m - 360) < 1e-12)
        m = 0;
    return m;
}
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
function pieceSpecialAngles(pts) {
    const n = pts.length;
    if (n < 2)
        return [0, 0];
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
    if (hull.length < 3)
        return [longest, longest];
    let bestArea = Infinity;
    let bestMbr = 0;
    const hn = hull.length;
    for (let i = 0; i < hn; i++) {
        const a = hull[i];
        const b = hull[(i + 1) % hn];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        if (dx * dx + dy * dy < 1e-18)
            continue;
        const deg = normDeg(-Math.atan2(dy, dx) * R2D);
        const rad = deg * D2R;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
        for (const [hx, hy] of hull) {
            const rx = hx * c - hy * s;
            const ry = hx * s + hy * c;
            if (rx < mnx)
                mnx = rx;
            if (ry < mny)
                mny = ry;
            if (rx > mxx)
                mxx = rx;
            if (ry > mxy)
                mxy = ry;
        }
        const area = (mxx - mnx) * (mxy - mny);
        if (area < bestArea) {
            bestArea = area;
            bestMbr = deg;
        }
    }
    return [bestMbr, longest];
}
function rotateAndNormalizeFull(pts, deg) {
    const rad = deg * D2R;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const out = new Array(pts.length);
    let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
    for (let i = 0; i < pts.length; i++) {
        const x = pts[i][0];
        const y = pts[i][1];
        const rx = x * c - y * s;
        const ry = x * s + y * c;
        if (rx < mnx)
            mnx = rx;
        if (ry < mny)
            mny = ry;
        if (rx > mxx)
            mxx = rx;
        if (ry > mxy)
            mxy = ry;
        out[i] = [rx, ry];
    }
    for (const p of out) {
        p[0] -= mnx;
        p[1] -= mny;
    }
    return { pts: out, w: mxx - mnx, h: mxy - mny, c, s, sx: -mnx, sy: -mny };
}
function circumscribedCirclePoly(r, n) {
    const step = (2 * Math.PI) / n;
    const half = Math.PI / n;
    const bigR = r / Math.cos(half);
    const pts = [];
    for (let i = 0; i < n; i++) {
        const th = half + step * i;
        pts.push([r + bigR * Math.cos(th), r + bigR * Math.sin(th)]);
    }
    return pts;
}
function computeBBox(pts) {
    let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
    for (const [x, y] of pts) {
        if (x < mnx)
            mnx = x;
        if (y < mny)
            mny = y;
        if (x > mxx)
            mxx = x;
        if (y > mxy)
            mxy = y;
    }
    return [mnx, mny, mxx, mxy];
}
function pointInPolygon(px, py, pts) {
    const n = pts.length;
    let inside = false;
    let j = n - 1;
    for (let i = 0; i < n; i++) {
        const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)
            inside = !inside;
        j = i;
    }
    return inside;
}
function pointInPolygonTranslated(px, py, pts, tx, ty) {
    const n = pts.length;
    let inside = false;
    let j = n - 1;
    for (let i = 0; i < n; i++) {
        const xi = pts[i][0] + tx, yi = pts[i][1] + ty, xj = pts[j][0] + tx, yj = pts[j][1] + ty;
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)
            inside = !inside;
        j = i;
    }
    return inside;
}
function segsProperlyIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
    const cdx = dx - cx, cdy = dy - cy;
    const d1 = cross(cdx, cdy, ax - cx, ay - cy);
    const d2 = cross(cdx, cdy, bx - cx, by - cy);
    if (!((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)))
        return false;
    const abx = bx - ax, aby = by - ay;
    const d3 = cross(abx, aby, cx - ax, cy - ay);
    const d4 = cross(abx, aby, dx - ax, dy - ay);
    return (d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0);
}
function pointSegDistSq(px, py, ax, ay, bx, by) {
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
function segSegDistSq(ax, ay, bx, by, cx, cy, dx, dy) {
    if (segsProperlyIntersect(ax, ay, bx, by, cx, cy, dx, dy))
        return 0;
    const d1 = pointSegDistSq(ax, ay, cx, cy, dx, dy);
    const d2 = pointSegDistSq(bx, by, cx, cy, dx, dy);
    const d3 = pointSegDistSq(cx, cy, ax, ay, bx, by);
    const d4 = pointSegDistSq(dx, dy, ax, ay, bx, by);
    return Math.min(d1, d2, d3, d4);
}
function bboxesWithinGap(a, b, gap) {
    return !(a[2] + gap < b[0] || b[2] + gap < a[0] || a[3] + gap < b[1] || b[3] + gap < a[1]);
}
