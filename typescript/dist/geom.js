"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SpatialGrid = void 0;
exports.polygonArea = polygonArea;
exports.circumscribedCirclePoly = circumscribedCirclePoly;
exports.rotateAndNormalize = rotateAndNormalize;
exports.makePlacedPoly = makePlacedPoly;
exports.polyWithinDist = polyWithinDist;
/** Compute unsigned polygon area using the shoelace formula. */
function polygonArea(xs, ys, n) {
    if (n < 3)
        return 0.0;
    let sum = 0.0;
    let j = n - 1;
    for (let i = 0; i < n; i++) {
        sum += xs[j] * ys[i] - xs[i] * ys[j];
        j = i;
    }
    return 0.5 * Math.abs(sum);
}
/**
 * Build a circumscribed n-sided regular polygon for a circle of radius r,
 * positioned so its bounding box is [0, 2r] x [0, 2r].
 */
function circumscribedCirclePoly(r, n = 128) {
    const step = (2.0 * Math.PI) / n;
    const halfStep = Math.PI / n;
    const bigR = r / Math.cos(halfStep);
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        const th = halfStep + step * i;
        xs[i] = r + bigR * Math.cos(th);
        ys[i] = r + bigR * Math.sin(th);
    }
    const area = polygonArea(xs, ys, n);
    return { xs, ys, n, w: 2.0 * r, h: 2.0 * r, area, deg: 0 };
}
/**
 * Rotate polygon CCW by deg degrees and translate its bounding box min corner to (0, 0).
 * Matches Python `pts @ [[c, s], [-s, c]]` so vertex orientation is preserved without flipping.
 */
function rotateAndNormalize(vertices, deg) {
    const n = vertices.length;
    const rad = (deg * Math.PI) / 180.0;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i++) {
        const vx = vertices[i][0];
        const vy = vertices[i][1];
        const rx = vx * c - vy * s;
        const ry = vx * s + vy * c;
        xs[i] = rx;
        ys[i] = ry;
        if (rx < minX)
            minX = rx;
        if (ry < minY)
            minY = ry;
        if (rx > maxX)
            maxX = rx;
        if (ry > maxY)
            maxY = ry;
    }
    for (let i = 0; i < n; i++) {
        xs[i] -= minX;
        ys[i] -= minY;
    }
    const area = polygonArea(xs, ys, n);
    return { xs, ys, n, w: maxX - minX, h: maxY - minY, area, deg };
}
/** Materialize a placed polygon at translation (tx, ty) with precomputed edge bounding boxes. */
function makePlacedPoly(local, tx, ty) {
    const n = local.n;
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        xs[i] = local.xs[i] + tx;
        ys[i] = local.ys[i] + ty;
    }
    const edgeMinX = new Float64Array(n);
    const edgeMinY = new Float64Array(n);
    const edgeMaxX = new Float64Array(n);
    const edgeMaxY = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        const j = i + 1 < n ? i + 1 : 0;
        const ax = xs[i];
        const ay = ys[i];
        const bx = xs[j];
        const by = ys[j];
        edgeMinX[i] = ax < bx ? ax : bx;
        edgeMinY[i] = ay < by ? ay : by;
        edgeMaxX[i] = ax > bx ? ax : bx;
        edgeMaxY[i] = ay > by ? ay : by;
    }
    return {
        tx,
        ty,
        minX: tx,
        minY: ty,
        maxX: tx + local.w,
        maxY: ty + local.h,
        xs,
        ys,
        n,
        edgeMinX,
        edgeMinY,
        edgeMaxX,
        edgeMaxY,
    };
}
function pointInPolygon(px, py, xs, ys, n) {
    let inside = false;
    let j = n - 1;
    for (let i = 0; i < n; i++) {
        const xi = xs[i];
        const yi = ys[i];
        const xj = xs[j];
        const yj = ys[j];
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
            inside = !inside;
        }
        j = i;
    }
    return inside;
}
function pointInPolygonTranslated(px, py, xs, ys, n, tx, ty) {
    let inside = false;
    let j = n - 1;
    for (let i = 0; i < n; i++) {
        const xi = xs[i] + tx;
        const yi = ys[i] + ty;
        const xj = xs[j] + tx;
        const yj = ys[j] + ty;
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
            inside = !inside;
        }
        j = i;
    }
    return inside;
}
function segsProperlyIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
    const cdx = dx - cx;
    const cdy = dy - cy;
    const d1 = cdx * (ay - cy) - cdy * (ax - cx);
    const d2 = cdx * (by - cy) - cdy * (bx - cx);
    if (!((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0))) {
        return false;
    }
    const abx = bx - ax;
    const aby = by - ay;
    const d3 = abx * (cy - ay) - aby * (cx - ax);
    const d4 = abx * (dy - ay) - aby * (dx - ax);
    return (d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0);
}
function pointSegDistSq(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) {
        const ex = px - ax;
        const ey = py - ay;
        return ex * ex + ey * ey;
    }
    let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
    if (t < 0)
        t = 0;
    else if (t > 1)
        t = 1;
    const cx = ax + t * dx - px;
    const cy = ay + t * dy - py;
    return cx * cx + cy * cy;
}
function segSegDistSq(ax, ay, bx, by, cx, cy, dx, dy) {
    if (segsProperlyIntersect(ax, ay, bx, by, cx, cy, dx, dy)) {
        return 0.0;
    }
    const d1 = pointSegDistSq(ax, ay, cx, cy, dx, dy);
    const d2 = pointSegDistSq(bx, by, cx, cy, dx, dy);
    const d3 = pointSegDistSq(cx, cy, ax, ay, bx, by);
    const d4 = pointSegDistSq(dx, dy, ax, ay, bx, by);
    let m = d1 < d2 ? d1 : d2;
    if (d3 < m)
        m = d3;
    if (d4 < m)
        m = d4;
    return m;
}
/**
 * Return true if local polygon `a` translated by `(nx, ny)` has distance <= `gap`
 * to placed polygon `b` (including intersection and containment).
 */
function polyWithinDist(a, nx, ny, b, gap, gapSq, scratchBEdges) {
    const aMaxX = nx + a.w;
    const aMaxY = ny + a.h;
    if (aMaxX + gap < b.minX || b.maxX + gap < nx || aMaxY + gap < b.minY || b.maxY + gap < ny) {
        return false;
    }
    // Containment check when bounding boxes overlap.
    if (aMaxX >= b.minX && b.maxX >= nx && aMaxY >= b.minY && b.maxY >= ny) {
        const ax0 = a.xs[0] + nx;
        const ay0 = a.ys[0] + ny;
        if (ax0 >= b.minX &&
            ax0 <= b.maxX &&
            ay0 >= b.minY &&
            ay0 <= b.maxY &&
            pointInPolygon(ax0, ay0, b.xs, b.ys, b.n)) {
            return true;
        }
        const bx0 = b.xs[0];
        const by0 = b.ys[0];
        if (bx0 >= nx &&
            bx0 <= aMaxX &&
            by0 >= ny &&
            by0 <= aMaxY &&
            pointInPolygonTranslated(bx0, by0, a.xs, a.ys, a.n, nx, ny)) {
            return true;
        }
    }
    // Prefilter B's edges against A's expanded bounding box.
    scratchBEdges.length = 0;
    const aExpMinX = nx - gap;
    const aExpMinY = ny - gap;
    const aExpMaxX = aMaxX + gap;
    const aExpMaxY = aMaxY + gap;
    const nb = b.n;
    for (let j = 0; j < nb; j++) {
        if (b.edgeMaxX[j] >= aExpMinX &&
            b.edgeMinX[j] <= aExpMaxX &&
            b.edgeMaxY[j] >= aExpMinY &&
            b.edgeMinY[j] <= aExpMaxY) {
            scratchBEdges.push(j);
        }
    }
    if (scratchBEdges.length === 0) {
        return false;
    }
    const na = a.n;
    const bExpMinX = b.minX - gap;
    const bExpMinY = b.minY - gap;
    const bExpMaxX = b.maxX + gap;
    const bExpMaxY = b.maxY + gap;
    for (let i = 0; i < na; i++) {
        const nextI = i + 1 < na ? i + 1 : 0;
        const ax = a.xs[i] + nx;
        const ay = a.ys[i] + ny;
        const bx = a.xs[nextI] + nx;
        const by = a.ys[nextI] + ny;
        const eMinX = ax < bx ? ax : bx;
        const eMaxX = ax > bx ? ax : bx;
        const eMinY = ay < by ? ay : by;
        const eMaxY = ay > by ? ay : by;
        if (eMaxX < bExpMinX || eMinX > bExpMaxX || eMaxY < bExpMinY || eMinY > bExpMaxY) {
            continue;
        }
        const eExpMinX = eMinX - gap;
        const eExpMaxX = eMaxX + gap;
        const eExpMinY = eMinY - gap;
        const eExpMaxY = eMaxY + gap;
        for (let idx = 0; idx < scratchBEdges.length; idx++) {
            const j = scratchBEdges[idx];
            if (b.edgeMaxX[j] < eExpMinX ||
                b.edgeMinX[j] > eExpMaxX ||
                b.edgeMaxY[j] < eExpMinY ||
                b.edgeMinY[j] > eExpMaxY) {
                continue;
            }
            const nextJ = j + 1 < nb ? j + 1 : 0;
            if (segSegDistSq(ax, ay, bx, by, b.xs[j], b.ys[j], b.xs[nextJ], b.ys[nextJ]) <= gapSq) {
                return true;
            }
        }
    }
    return false;
}
/**
 * Uniform 2D spatial grid index for fast `dwithin` proximity queries over placed polygons.
 */
class SpatialGrid {
    cellSize;
    cols;
    rows;
    cells;
    polyCells = [];
    seen = new Int32Array(256);
    stamp = 0;
    constructor(L, W, cellSize = 150.0) {
        this.cellSize = cellSize;
        this.cols = Math.max(1, Math.ceil(L / cellSize));
        this.rows = Math.max(1, Math.ceil(W / cellSize));
        const total = this.cols * this.rows;
        this.cells = new Array(total);
        for (let i = 0; i < total; i++) {
            this.cells[i] = [];
        }
    }
    clampCol(x) {
        const c = Math.floor(x / this.cellSize);
        if (c < 0)
            return 0;
        if (c >= this.cols)
            return this.cols - 1;
        return c;
    }
    clampRow(y) {
        const r = Math.floor(y / this.cellSize);
        if (r < 0)
            return 0;
        if (r >= this.rows)
            return this.rows - 1;
        return r;
    }
    insert(id, poly) {
        const c0 = this.clampCol(poly.minX);
        const c1 = this.clampCol(poly.maxX);
        const r0 = this.clampRow(poly.minY);
        const r1 = this.clampRow(poly.maxY);
        const touched = [];
        for (let r = r0; r <= r1; r++) {
            const rowOffset = r * this.cols;
            for (let c = c0; c <= c1; c++) {
                const cellIdx = rowOffset + c;
                this.cells[cellIdx].push(id);
                touched.push(cellIdx);
            }
        }
        this.polyCells[id] = touched;
        if (id >= this.seen.length) {
            const next = new Int32Array(Math.max(this.seen.length * 2, id + 64));
            next.set(this.seen);
            this.seen = next;
        }
    }
    /** Roll back all placed polygon indices >= `count`. */
    truncate(count) {
        while (this.polyCells.length > count) {
            const id = this.polyCells.length - 1;
            const touched = this.polyCells.pop();
            for (let i = 0; i < touched.length; i++) {
                const cell = this.cells[touched[i]];
                while (cell.length > 0 && cell[cell.length - 1] >= count) {
                    cell.pop();
                }
            }
            if (id < this.seen.length) {
                this.seen[id] = 0;
            }
        }
    }
    /** Return true if any placed polygon is within distance `gap` of `(a, nx, ny)`. */
    hasConflict(a, nx, ny, placed, gap, gapSq, scratchBEdges) {
        if (placed.length === 0)
            return false;
        let stamp = ++this.stamp;
        if (stamp >= 0x7fffffff) {
            this.seen.fill(0);
            this.stamp = 1;
            stamp = 1;
        }
        const c0 = this.clampCol(nx - gap);
        const c1 = this.clampCol(nx + a.w + gap);
        const r0 = this.clampRow(ny - gap);
        const r1 = this.clampRow(ny + a.h + gap);
        for (let r = r0; r <= r1; r++) {
            const rowOffset = r * this.cols;
            for (let c = c0; c <= c1; c++) {
                const cell = this.cells[rowOffset + c];
                for (let k = 0; k < cell.length; k++) {
                    const id = cell[k];
                    if (this.seen[id] === stamp)
                        continue;
                    this.seen[id] = stamp;
                    if (polyWithinDist(a, nx, ny, placed[id], gap, gapSq, scratchBEdges)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }
}
exports.SpatialGrid = SpatialGrid;
