"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_CFG = void 0;
exports.packData = packData;
const perf_hooks_1 = require("perf_hooks");
const geom_1 = require("./geom");
const NHO_MAX = 50.0;
exports.DEFAULT_CFG = {
    angles: [0.0, 45.0, 90.0, 135.0, 180.0, 225.0, 270.0, 315.0],
    ordering: "area_desc",
    anchors: "6pt",
    gap: 1.003,
    check_gap: 1.001,
    time_limit: 110.0,
    bien_an_toan: 5.0,
    giam_cuoi: true,
    giam_cuoi_ty_le: 0.25,
};
class HetGioError extends Error {
    constructor() {
        super("HET_GIO");
    }
}
function buildVariants(p, angles, L, W) {
    if (p.radius !== undefined && p.radius !== null) {
        const r = Number(p.radius);
        const poly = (0, geom_1.circumscribedCirclePoly)(r, 128);
        if (poly.w > L || poly.h > W) {
            return [];
        }
        return [poly];
    }
    const verts = p.vertices ?? [];
    const out = [];
    for (let i = 0; i < angles.length; i++) {
        const poly = (0, geom_1.rotateAndNormalize)(verts, angles[i]);
        if (poly.w > L || poly.h > W) {
            continue;
        }
        out.push(poly);
    }
    return out;
}
function orderingKey(p, bt, ordering) {
    if (ordering === "area_desc") {
        return bt.length > 0 ? bt[0].area : 0.0;
    }
    let w0 = 0.0;
    let h0 = 0.0;
    if (p.radius !== undefined && p.radius !== null) {
        if (bt.length > 0) {
            w0 = bt[0].w;
            h0 = bt[0].h;
        }
    }
    else {
        const verts = p.vertices ?? [];
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (let i = 0; i < verts.length; i++) {
            const x = verts[i][0];
            const y = verts[i][1];
            if (x < minX)
                minX = x;
            if (y < minY)
                minY = y;
            if (x > maxX)
                maxX = x;
            if (y > maxY)
                maxY = y;
        }
        w0 = maxX - minX;
        h0 = maxY - minY;
    }
    if (ordering === "max_dim_desc") {
        return w0 > h0 ? w0 : h0;
    }
    if (ordering === "bbox_area_desc") {
        return w0 * h0;
    }
    throw new Error(`Unknown ordering: ${String(ordering)}`);
}
function smallBBoxInfo(bt) {
    if (bt.length === 0)
        return null;
    let bestIdx = 0;
    let bestArea = bt[0].w * bt[0].h;
    for (let i = 1; i < bt.length; i++) {
        const area = bt[i].w * bt[i].h;
        if (area < bestArea) {
            bestArea = area;
            bestIdx = i;
        }
    }
    const { w, h } = bt[bestIdx];
    return Math.max(w, h) <= NHO_MAX ? { k: bestIdx, w, h } : null;
}
function packGrid(mau, L, W, gap, han, tStartMs) {
    const items = [];
    for (let i = 0; i < mau.length; i++) {
        const { pid, bt, radius } = mau[i];
        const info = smallBBoxInfo(bt);
        items.push({ pid, w: info.w, h: info.h, local: bt[info.k], r: radius });
    }
    items.sort((a, b) => b.w - a.w);
    const ketQua = [];
    let x0 = 0.0;
    let y = 0.0;
    let cot = 0.0;
    let soBo = 0;
    let hetGio = false;
    while (true) {
        if ((perf_hooks_1.performance.now() - tStartMs) / 1000.0 > han) {
            hetGio = true;
            break;
        }
        let tx = x0;
        let ty = y;
        let tc = cot;
        const tam = [];
        let duCho = true;
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (ty + item.h > W) {
                tx = tx + tc + gap;
                ty = 0.0;
                tc = 0.0;
            }
            if (tx + item.w > L || item.h > W) {
                duCho = false;
                break;
            }
            if (item.r !== null) {
                tam.push({ set_id: soBo + 1, piece_id: item.pid, center: [tx + item.r, ty + item.r] });
            }
            else {
                const verts = new Array(item.local.n);
                for (let v = 0; v < item.local.n; v++) {
                    verts[v] = [tx + item.local.xs[v], ty + item.local.ys[v]];
                }
                tam.push({ set_id: soBo + 1, piece_id: item.pid, vertices: verts });
            }
            ty += item.h + gap;
            if (item.w > tc)
                tc = item.w;
        }
        if (!duCho)
            break;
        x0 = tx;
        y = ty;
        cot = tc;
        soBo += 1;
        for (let i = 0; i < tam.length; i++) {
            ketQua.push(tam[i]);
        }
    }
    return { layout: { placements: ketQua }, het_gio: hetGio };
}
function insortAnchor(arr, pt) {
    let lo = 0;
    let hi = arr.length;
    const px = pt[0];
    const py = pt[1];
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const m = arr[mid];
        if (m[0] < px || (m[0] === px && m[1] <= py)) {
            lo = mid + 1;
        }
        else {
            hi = mid;
        }
    }
    arr.splice(lo, 0, pt);
}
function packData(data, cfg) {
    const angles = cfg?.angles ?? exports.DEFAULT_CFG.angles;
    const ordering = cfg?.ordering ?? exports.DEFAULT_CFG.ordering;
    const anchors = cfg?.anchors ?? exports.DEFAULT_CFG.anchors;
    const gap = Number(cfg?.gap ?? exports.DEFAULT_CFG.gap);
    const checkGap = Number(cfg?.check_gap ?? exports.DEFAULT_CFG.check_gap);
    const timeLimit = Number(cfg?.time_limit ?? exports.DEFAULT_CFG.time_limit);
    const bienAnToan = Number(cfg?.bien_an_toan ?? exports.DEFAULT_CFG.bien_an_toan);
    const giamCuoi = Boolean(cfg?.giam_cuoi ?? exports.DEFAULT_CFG.giam_cuoi);
    const giamCuoiTyLe = Number(cfg?.giam_cuoi_ty_le ?? exports.DEFAULT_CFG.giam_cuoi_ty_le);
    const tStartMs = cfg?.t_start_ms ?? perf_hooks_1.performance.now();
    const han = timeLimit - bienAnToan;
    const mocGiam = han * (1.0 - giamCuoiTyLe);
    const L = Number(data.L ?? 6000);
    const W = Number(data.W ?? 1500);
    const mau = [];
    for (let i = 0; i < data.pieces.length; i++) {
        const p = data.pieces[i];
        const bt = buildVariants(p, angles, L, W);
        const khoa = orderingKey(p, bt, ordering);
        const radius = p.radius !== undefined && p.radius !== null ? Number(p.radius) : null;
        for (let q = 0; q < p.quantity; q++) {
            mau.push({ pid: p.id, bt, khoa, radius });
        }
    }
    mau.sort((a, b) => b.khoa - a.khoa);
    if (mau.length > 0 && mau.every((m) => smallBBoxInfo(m.bt) !== null)) {
        return packGrid(mau, L, W, gap, han, tStartMs);
    }
    const daDat = [];
    const grid = new geom_1.SpatialGrid(L, W, 150.0);
    const checkGapSq = checkGap * checkGap;
    const scratchBEdges = [];
    const hopLe = (local, nx, ny) => {
        if (nx < 0 || ny < 0 || nx + local.w > L || ny + local.h > W) {
            return false;
        }
        return !grid.hasConflict(local, nx, ny, daDat, checkGap, checkGapSq, scratchBEdges);
    };
    const truot = (local, startX, startY) => {
        let x = startX;
        let y = startY;
        let di = true;
        while (di) {
            if ((perf_hooks_1.performance.now() - tStartMs) / 1000.0 > han) {
                throw new HetGioError();
            }
            di = false;
            const dirs = [
                [-1, 0],
                [0, -1],
            ];
            for (let d = 0; d < 2; d++) {
                const dx = dirs[d][0];
                const dy = dirs[d][1];
                let buoc = 128.0;
                while (buoc >= 0.05) {
                    const nx = x + dx * buoc;
                    const ny = y + dy * buoc;
                    if (hopLe(local, nx, ny)) {
                        x = nx;
                        y = ny;
                        di = true;
                    }
                    else {
                        buoc /= 2.0;
                    }
                }
            }
        }
        return [x, y];
    };
    const neoSorted = [[0.0, 0.0]];
    const neoSet = new Set(["0,0"]);
    const vivos = new Map();
    const addAnchor = (x, y) => {
        const nx = x === 0 ? 0 : x;
        const ny = y === 0 ? 0 : y;
        const key = `${nx},${ny}`;
        if (neoSet.has(key))
            return;
        neoSet.add(key);
        const pt = [nx, ny];
        insortAnchor(neoSorted, pt);
        for (const lst of vivos.values()) {
            insortAnchor(lst, pt);
        }
    };
    const themNeo = (g) => {
        const a = g.minX;
        const b = g.minY;
        const cx = g.maxX;
        const d = g.maxY;
        addAnchor(cx + gap, b);
        addAnchor(a, d + gap);
        if (anchors === "4pt" || anchors === "6pt") {
            addAnchor(cx + gap, 0.0);
            addAnchor(0.0, d + gap);
        }
        if (anchors === "6pt") {
            addAnchor(cx + gap, d + gap);
            addAnchor(cx + gap, (b + d) * 0.5);
            addAnchor((a + cx) * 0.5, d + gap);
        }
    };
    const datManh = (pid, bt) => {
        let bestScoreX = Infinity;
        let bestScoreY = Infinity;
        let bestLocal = null;
        let bestX = 0;
        let bestY = 0;
        const elapsed = (perf_hooks_1.performance.now() - tStartMs) / 1000.0;
        const giam = giamCuoi && bt.length > 1 && elapsed > mocGiam;
        for (let k = 0; k < bt.length; k++) {
            if (giam && k % 2 === 1)
                continue;
            const goc = bt[k];
            const vKey = `${String(pid)}#${k}`;
            let lst = vivos.get(vKey);
            if (!lst) {
                lst = neoSorted.slice();
                vivos.set(vKey, lst);
            }
            let i = 0;
            const n = lst.length;
            while (i < n) {
                const ax = lst[i][0];
                const ay = lst[i][1];
                if ((perf_hooks_1.performance.now() - tStartMs) / 1000.0 > han) {
                    throw new HetGioError();
                }
                if (ax + goc.w > L || ay + goc.h > W || !hopLe(goc, ax, ay)) {
                    i += 1;
                    continue;
                }
                const [sx, sy] = truot(goc, ax, ay);
                const scoreX = sx + goc.w;
                const scoreY = sy;
                if (bestLocal === null ||
                    scoreX < bestScoreX ||
                    (scoreX === bestScoreX && scoreY < bestScoreY)) {
                    bestScoreX = scoreX;
                    bestScoreY = scoreY;
                    bestLocal = goc;
                    bestX = sx;
                    bestY = sy;
                }
                break;
            }
            if (i > 0) {
                lst.splice(0, i);
            }
        }
        if (bestLocal === null)
            return null;
        return { local: bestLocal, x: bestX, y: bestY };
    };
    const ketQua = [];
    let soBo = 0;
    let hetGio = false;
    while (!hetGio) {
        const tam = [];
        const nTruoc = daDat.length;
        let duCho = true;
        for (let i = 0; i < mau.length; i++) {
            const { pid, bt, radius } = mau[i];
            if ((perf_hooks_1.performance.now() - tStartMs) / 1000.0 > han) {
                hetGio = true;
                duCho = false;
                break;
            }
            let kq;
            try {
                kq = datManh(pid, bt);
            }
            catch (err) {
                if (err instanceof HetGioError) {
                    hetGio = true;
                    duCho = false;
                    break;
                }
                throw err;
            }
            if (kq === null) {
                duCho = false;
                break;
            }
            const placed = (0, geom_1.makePlacedPoly)(kq.local, kq.x, kq.y);
            const id = daDat.length;
            daDat.push(placed);
            grid.insert(id, placed);
            themNeo(placed);
            if (radius !== null) {
                tam.push({
                    set_id: soBo + 1,
                    piece_id: pid,
                    center: [kq.x + radius, kq.y + radius],
                });
            }
            else {
                const verts = new Array(placed.n);
                for (let v = 0; v < placed.n; v++) {
                    verts[v] = [placed.xs[v], placed.ys[v]];
                }
                tam.push({
                    set_id: soBo + 1,
                    piece_id: pid,
                    vertices: verts,
                });
            }
        }
        if (!duCho) {
            daDat.length = nTruoc;
            grid.truncate(nTruoc);
            break;
        }
        soBo += 1;
        for (let i = 0; i < tam.length; i++) {
            ketQua.push(tam[i]);
        }
    }
    return { layout: { placements: ketQua }, het_gio: hetGio };
}
