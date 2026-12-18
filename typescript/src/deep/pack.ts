// TypeScript port of the deep search in rust/src/packer.rs (hackathon2026 rust-core / rust-sparrow-hybrid),
// including the sparrow separation phase. Single-threaded (one process per file).
import { performance } from "perf_hooks";
import { LayoutOutput, Placement, PieceInput, ProblemData } from "../types";
import {
  EdgeBoxes, HazardIndex, Pole, Surrogate, polyWithinDistJagua,
} from "./jagua";
import {
  BBox, P2, circumscribedCirclePoly, computeBBox, convexHull, normDeg, pieceSpecialAngles, polygonArea,
  polygonPerimeter, rotateAndNormalizeFull,
} from "./rgeom";
import { Rng } from "./rng";
import { DEFAULT_SEP_CFG, SepItemProto, Snap, SparrowSepConfig, Transform2D, squeezeExtraSets } from "./sparrow";

const DEFAULT_GAP = 1.003;
const DEFAULT_CHECK_GAP = 1.001;
const DEFAULT_LATE_REDUCE_RATIO = 0.25;
const NHO_MAX = 50.0;

export type OrderingKind =
  | "area_desc" | "max_dim_desc" | "bbox_area_desc" | "perimeter_desc" | "width_desc" | "height_desc"
  | "concavity_desc" | "solidity_asc" | "random_shuffle" | "perturbed_area";
export type AnchorKind = "pt4" | "pt6" | "pt8" | "pt10";
export type PlaceScoreKind = "right_x" | "right_x_plus_y" | "left_x" | "center_x" | "global_max_x";

export interface AttemptConfig {
  name: string;
  anglesCount: number;
  useMbr: boolean;
  useLe: boolean;
  dedupVariants: boolean;
  ordering: OrderingKind;
  orderJitter: number;
  anchors: AnchorKind;
  gap: number;
  checkGap: number;
  slideMinStep: number;
  kCand: number;
  placeScore: PlaceScoreKind;
  scoreWy: number;
  batchSets: number;
  slideDownFirst: boolean;
  lateReduce: boolean;
  seedOffset: number;
}

const defaultAttempt = (): AttemptConfig => ({
  name: "default", anglesCount: 8, useMbr: false, useLe: false, dedupVariants: false, ordering: "area_desc",
  orderJitter: 0, anchors: "pt6", gap: DEFAULT_GAP, checkGap: DEFAULT_CHECK_GAP, slideMinStep: 0.05, kCand: 1,
  placeScore: "right_x", scoreWy: 0, batchSets: 1, slideDownFirst: false, lateReduce: true, seedOffset: 0,
});

function portfolioEntry(over: Partial<AttemptConfig>): AttemptConfig {
  return {
    ...defaultAttempt(), useMbr: true, dedupVariants: true, gap: 1.0015, checkGap: 1.0005, lateReduce: false, ...over,
  };
}

export function defaultPortfolio(): AttemptConfig[] {
  return [
    portfolioEntry({ name: "a8_mbr_area", useLe: true }),
    portfolioEntry({ name: "a8_mbr_area_gmax", kCand: 2, placeScore: "global_max_x", slideDownFirst: true }),
    portfolioEntry({ name: "a8_mbr_maxdim", ordering: "max_dim_desc" }),
    portfolioEntry({ name: "a8_mbr_bbox", ordering: "bbox_area_desc" }),
    portfolioEntry({ name: "a8_mbr_concav", ordering: "concavity_desc", anchors: "pt8", slideDownFirst: true }),
    portfolioEntry({ name: "a16_mbr_area_xy", anglesCount: 16, slideMinStep: 0.03, placeScore: "right_x_plus_y", scoreWy: 0.15 }),
    portfolioEntry({ name: "a8_mbr_batch2", batchSets: 2 }),
    portfolioEntry({ name: "a8_mbr_perim_left", useLe: true, ordering: "perimeter_desc", kCand: 2, placeScore: "left_x" }),
    portfolioEntry({ name: "a8_mbr_solidity", ordering: "solidity_asc", anchors: "pt8", slideDownFirst: true }),
    portfolioEntry({ name: "a16_mbr_area", anglesCount: 16 }),
    portfolioEntry({ name: "a8_mbr_height_cx", useLe: true, ordering: "height_desc", kCand: 2, placeScore: "center_x" }),
  ];
}

export interface SearchConfig {
  timeLimit: number;
  safetyMargin: number;
  seed: number;
  tailBudgetRatio: number;
  enableTailSqueeze: boolean;
  tailAngles: number;
  tailUseMbr: boolean;
  tailUseLe: boolean;
  tailAnchors: AnchorKind;
  tailGap: number;
  tailCheckGap: number;
  tailSlideMinStep: number;
  tailKCand: number;
  tailRepackDepths: number[];
  maxTopStates: number;
  randomRestartAngles: number;
  randomRestartUseMbr: boolean;
  randomRestartUseLe: boolean;
  randomRestartAnchors: AnchorKind;
  randomRestartGap: number;
  randomRestartCheckGap: number;
  randomRestartSlideMinStep: number;
  randomRestartKCand: number;
  randomRestartJitter: number;
  randomRestartBatch2Every: number;
  enableSparrowSep: boolean;
  rustPhaseBudgetRatio: number;
  sparrowSep: SparrowSepConfig;
  portfolio: AttemptConfig[];
}

export const defaultSearchConfig = (): SearchConfig => ({
  timeLimit: 85.0, safetyMargin: 3.0, seed: 42, tailBudgetRatio: 0.5, enableTailSqueeze: true, tailAngles: 24,
  tailUseMbr: true, tailUseLe: true, tailAnchors: "pt6", tailGap: 1.001, tailCheckGap: 1.0004,
  tailSlideMinStep: 0.02, tailKCand: 3, tailRepackDepths: [0, 1, 2], maxTopStates: 3, randomRestartAngles: 8,
  randomRestartUseMbr: true, randomRestartUseLe: false, randomRestartAnchors: "pt6", randomRestartGap: 1.0015,
  randomRestartCheckGap: 1.0005, randomRestartSlideMinStep: 0.05, randomRestartKCand: 2, randomRestartJitter: 0.25,
  randomRestartBatch2Every: 5, enableSparrowSep: true, rustPhaseBudgetRatio: 0.25, sparrowSep: { ...DEFAULT_SEP_CFG },
  portfolio: defaultPortfolio(),
});

class HetGio extends Error {
  constructor() {
    super("HET_GIO");
  }
}

interface Variant {
  pts: P2[];
  w: number;
  h: number;
  c: number;
  s: number;
  sx: number;
  sy: number;
  ff: Pole[];
}
interface PieceType {
  id: string | number;
  variants: Variant[];
  radius: number | null;
}
interface PieceMeta {
  id: string | number;
  quantity: number;
  radius: number | null;
  origVerts: P2[] | null;
  area: number;
  perimeter: number;
  solidity: number;
  mbrDeg: number;
  leDeg: number;
  minBboxArea: number;
  minMaxDim: number;
  minW: number;
  minH: number;
  concavity: number;
  surrogate: Surrogate | null;
  pivot: P2;
}

interface JPlaced {
  pts: P2[];
  bbox: BBox;
  edges: EdgeBoxes;
  ff: Pole[];
}

class JChecker {
  daDat: JPlaced[] = [];
  index = new HazardIndex();
  usedLen = 0;
  checkGap: number;
  checkGapSq: number;
  constructor(public l: number, public w: number, checkGap: number, public usePoles: boolean) {
    this.checkGap = Math.max(checkGap, 1.0001);
    this.checkGapSq = this.checkGap * this.checkGap;
  }
  clone(): JChecker {
    const c = new JChecker(this.l, this.w, this.checkGap, this.usePoles);
    c.daDat = this.daDat.slice();
    c.index = this.index.clone();
    c.usedLen = this.usedLen;
    return c;
  }
  withNewGap(g: number): JChecker {
    const c = this.clone();
    c.checkGap = Math.max(g, 1.0001);
    c.checkGapSq = c.checkGap * c.checkGap;
    return c;
  }
  hopLe(pts: P2[], ff: Pole[], nx: number, ny: number, vw: number, vh: number): boolean {
    if (nx < 0 || ny < 0 || nx + vw > this.l || ny + vh > this.w) return false;
    if (this.daDat.length === 0) return true;
    const g = this.checkGap;
    const q: BBox = [nx - g, ny - g, nx + vw + g, ny + vh + g];
    const pa = this.usePoles ? ff : EMPTY_POLES;
    return !this.index.anyOverlapping(q, (idx) => {
      const p = this.daDat[idx];
      return polyWithinDistJagua(pts, pa, nx, ny, vw, vh, p.pts, this.usePoles ? p.ff : EMPTY_POLES, p.bbox, p.edges, g, this.checkGapSq);
    });
  }
  truot(
    pts: P2[], ff: Pole[], x: number, y: number, vw: number, vh: number, minStep: number, downFirst: boolean,
    deadline: number, tStart: number
  ): [number, number] {
    const dirs: [number, number][] = downFirst ? [[0, -1], [-1, 0]] : [[-1, 0], [0, -1]];
    let di = true;
    while (di) {
      if (elapsed(tStart) > deadline) throw new HetGio();
      di = false;
      for (const [dx, dy] of dirs) {
        let buoc = 128;
        while (buoc >= minStep) {
          const nx = x + dx * buoc;
          const ny = y + dy * buoc;
          if (this.hopLe(pts, ff, nx, ny, vw, vh)) {
            x = nx;
            y = ny;
            di = true;
          } else buoc *= 0.5;
        }
      }
    }
    return [x, y];
  }
  placePiece(pts: P2[], ff: Pole[]): BBox {
    const bbox = computeBBox(pts);
    const idx = this.daDat.length;
    if (bbox[2] > this.usedLen) this.usedLen = bbox[2];
    this.daDat.push({ pts, bbox, edges: new EdgeBoxes(pts), ff });
    this.index.insert(idx, bbox);
    return bbox;
  }
  truncateTo(oldLen: number, oldUsed: number): void {
    if (this.daDat.length > oldLen) {
      this.daDat.length = oldLen;
      this.index.truncateKeysAbove(oldLen);
    }
    this.usedLen = oldUsed;
  }
}
const EMPTY_POLES: Pole[] = [];

const elapsed = (tStart: number): number => (performance.now() - tStart) / 1000;

interface Anchor {
  x: number;
  y: number;
  id: number;
}

function anchorCandidates(bb: BBox, gap: number, kind: AnchorKind): P2[] {
  const [a, b, c, d] = bb;
  const pts: P2[] = [[c + gap, b], [a, d + gap], [c + gap, 0], [0, d + gap]];
  if (kind === "pt4") return pts;
  pts.push([c + gap, d + gap], [c + gap, (b + d) * 0.5], [(a + c) * 0.5, d + gap]);
  if (kind === "pt6") return pts;
  pts.push([(a + c) * 0.5, 0], [0, (b + d) * 0.5]);
  if (kind === "pt8") return pts;
  pts.push(
    [c + gap, b + 0.25 * (d - b)], [c + gap, b + 0.75 * (d - b)],
    [a + 0.25 * (c - a), d + gap], [a + 0.75 * (c - a), d + gap]
  );
  return pts;
}

const ptKey = (x: number, y: number): string => `${x === 0 ? 0 : x},${y === 0 ? 0 : y}`;

class AnchorPool {
  neo: Anchor[] = [{ x: 0, y: 0, id: 0 }];
  neoSet = new Set<string>(["0,0"]);
  nextId = 1;
  dead: (Uint32Array | null)[];
  constructor(numTypes: number, public maxVariants: number) {
    this.dead = new Array(numTypes * maxVariants).fill(null);
  }
  clone(): AnchorPool {
    const c = new AnchorPool(0, this.maxVariants);
    c.neo = this.neo.slice();
    c.neoSet = new Set(this.neoSet);
    c.nextId = this.nextId;
    c.dead = this.dead.map((d) => (d ? d.slice() : null));
    return c;
  }
  static rebuild(placed: JPlaced[], gap: number, kind: AnchorKind, numTypes: number, maxVariants: number): AnchorPool {
    const p = new AnchorPool(numTypes, maxVariants);
    for (const pl of placed) p.addBBox(pl.bbox, gap, kind, null);
    return p;
  }
  private insort(a: Anchor): void {
    let lo = 0, hi = this.neo.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const m = this.neo[mid];
      if (m.x < a.x || (m.x === a.x && m.y < a.y)) lo = mid + 1;
      else hi = mid;
    }
    this.neo.splice(lo, 0, a);
  }
  addBBox(bb: BBox, gap: number, kind: AnchorKind, added: P2[] | null): void {
    for (const pt of anchorCandidates(bb, gap, kind)) {
      const k = ptKey(pt[0], pt[1]);
      if (!this.neoSet.has(k)) {
        this.neoSet.add(k);
        const id = this.nextId++;
        this.insort({ x: pt[0] === 0 ? 0 : pt[0], y: pt[1] === 0 ? 0 : pt[1], id });
        if (added) added.push(pt);
      }
    }
  }
  isDead(slot: number, id: number): boolean {
    const b = this.dead[slot];
    if (!b) return false;
    const w = id >>> 5;
    return w < b.length && ((b[w] >>> (id & 31)) & 1) !== 0;
  }
  markDead(slot: number, id: number, undo: [number, number][]): void {
    let b = this.dead[slot];
    const w = id >>> 5;
    if (!b || w >= b.length) {
      const nb = new Uint32Array(Math.max(w + 1, b ? b.length * 2 : 8));
      if (b) nb.set(b);
      b = nb;
      this.dead[slot] = b;
    }
    const mask = (1 << (id & 31)) >>> 0;
    if ((b[w] & mask) === 0) {
      b[w] |= mask;
      undo.push([slot, id]);
    }
  }
  rollback(oldNext: number, added: P2[], undo: [number, number][]): void {
    for (const [slot, id] of undo) {
      const b = this.dead[slot];
      const w = id >>> 5;
      if (b && w < b.length) b[w] &= ~((1 << (id & 31)) >>> 0);
    }
    if (added.length) {
      for (const p of added) this.neoSet.delete(ptKey(p[0], p[1]));
      this.neo = this.neo.filter((a) => a.id < oldNext);
    }
    this.nextId = oldNext;
  }
  slot(t: number, v: number): number {
    return t * this.maxVariants + v;
  }
}

interface PackState {
  checker: JChecker;
  anchors: AnchorPool;
  placements: Placement[];
  transforms: Snap;
  sets: number;
}
const cloneState = (s: PackState): PackState => ({
  checker: s.checker.clone(), anchors: s.anchors.clone(), placements: s.placements.slice(),
  transforms: s.transforms.slice(), sets: s.sets,
});

function variantsMatch(a: Variant, b: Variant): boolean {
  if (Math.abs(a.w - b.w) > 1e-5 || Math.abs(a.h - b.h) > 1e-5 || a.pts.length !== b.pts.length) return false;
  for (let i = 0; i < a.pts.length; i++) {
    if (Math.abs(a.pts[i][0] - b.pts[i][0]) > 1e-4 || Math.abs(a.pts[i][1] - b.pts[i][1]) > 1e-4) return false;
  }
  return true;
}

function buildVariantsForMeta(
  m: PieceMeta, l: number, wf: number, anglesCount: number, useMbr: boolean, useLe: boolean, dedup: boolean
): Variant[] {
  if (m.radius !== null) {
    const r = m.radius;
    return [{ pts: circumscribedCirclePoly(r, 128), w: 2 * r, h: 2 * r, c: 1, s: 0, sx: 0, sy: 0, ff: [{ x: r, y: r, r }] }];
  }
  if (!m.origVerts) return [];
  const nAng = Math.max(anglesCount, 1);
  const step = 360 / nAng;
  const angles: number[] = [];
  for (let i = 0; i < nAng; i++) angles.push(normDeg(i * step));
  if (useMbr) for (let q = 0; q < 4; q++) angles.push(normDeg(m.mbrDeg + 90 * q));
  if (useLe) for (let q = 0; q < 4; q++) angles.push(normDeg(m.leDeg + 90 * q));
  const ra: Variant[] = [];
  const seen: number[] = [];
  for (const deg of angles) {
    if (dedup && seen.some((a) => Math.abs(a - deg) < 1e-4)) continue;
    seen.push(deg);
    const r = rotateAndNormalizeFull(m.origVerts, deg);
    if (r.w > l || r.h > wf) continue;
    const ff = m.surrogate
      ? m.surrogate.ffPoles().map((p) => ({ x: p.x * r.c - p.y * r.s + r.sx, y: p.x * r.s + p.y * r.c + r.sy, r: p.r }))
      : [];
    const v: Variant = { pts: r.pts, w: r.w, h: r.h, c: r.c, s: r.s, sx: r.sx, sy: r.sy, ff };
    if (dedup && ra.some((x) => variantsMatch(x, v))) continue;
    ra.push(v);
  }
  return ra;
}

function precomputeMetas(pieces: PieceInput[]): PieceMeta[] {
  const metas: PieceMeta[] = [];
  for (const p of pieces) {
    if (p.radius !== undefined && p.radius !== null) {
      const r = Number(p.radius);
      const d = 2 * r;
      const area = Math.PI * r * r;
      metas.push({
        id: p.id, quantity: p.quantity, radius: r, origVerts: null, area, perimeter: 2 * Math.PI * r, solidity: 1,
        mbrDeg: 0, leDeg: 0, minBboxArea: d * d, minMaxDim: d, minW: d, minH: d, concavity: d * d - area,
        surrogate: Surrogate.fromCircle(0, 0, r), pivot: [0, 0],
      });
      continue;
    }
    const verts = (p.vertices ?? []) as P2[];
    const area = polygonArea(verts);
    const perimeter = polygonPerimeter(verts);
    const hull = convexHull(verts);
    const hullArea = Math.max(polygonArea(hull), area, 1e-9);
    const solidity = Math.min(Math.max(area / hullArea, 0), 1);
    const [mbrDeg, leDeg] = pieceSpecialAngles(verts);
    let minBboxArea = Infinity, minMaxDim = Infinity, minW = Infinity, minH = Infinity;
    for (let q = 0; q < 8; q++) {
      const r = rotateAndNormalizeFull(verts, q * 45);
      minBboxArea = Math.min(minBboxArea, r.w * r.h);
      minMaxDim = Math.min(minMaxDim, Math.max(r.w, r.h));
      minW = Math.min(minW, r.w);
      minH = Math.min(minH, r.h);
    }
    const mr = rotateAndNormalizeFull(verts, mbrDeg);
    minBboxArea = Math.min(minBboxArea, mr.w * mr.h);
    minMaxDim = Math.min(minMaxDim, Math.max(mr.w, mr.h));
    minW = Math.min(minW, Math.min(mr.w, mr.h));
    minH = Math.min(minH, Math.min(mr.w, mr.h));
    const surrogate = Surrogate.fromPolygon(verts, area);
    let pivot: P2;
    if (surrogate.poles.length) pivot = [surrogate.poles[0].x, surrogate.poles[0].y];
    else {
      const bb = computeBBox(verts);
      pivot = [0.5 * (bb[0] + bb[2]), 0.5 * (bb[1] + bb[3])];
    }
    metas.push({
      id: p.id, quantity: p.quantity, radius: null, origVerts: verts, area, perimeter, solidity, mbrDeg, leDeg,
      minBboxArea, minMaxDim, minW, minH, concavity: Math.max(minBboxArea - area, 0), surrogate, pivot,
    });
  }
  return metas;
}

interface TemplateItem {
  typeIdx: number;
  setOffset: number;
  key: number;
}

function buildOrder(metas: PieceMeta[], batchSets: number, ordering: OrderingKind, jitter: number, rng: Rng): TemplateItem[] {
  const items: TemplateItem[] = [];
  for (let so = 0; so < Math.max(batchSets, 1); so++) {
    metas.forEach((m, typeIdx) => {
      let base: number;
      switch (ordering) {
        case "area_desc": base = -m.area; break;
        case "max_dim_desc": base = -m.minMaxDim; break;
        case "bbox_area_desc": base = -m.minBboxArea; break;
        case "perimeter_desc": base = -m.perimeter; break;
        case "width_desc": base = -m.minW; break;
        case "height_desc": base = -m.minH; break;
        case "concavity_desc": base = -m.concavity; break;
        case "solidity_asc": base = m.solidity; break;
        case "random_shuffle": base = 0; break;
        default: base = -m.area;
      }
      for (let q = 0; q < m.quantity; q++) {
        const key = jitter > 0 && ordering !== "random_shuffle" ? base * (1 + (rng.nextF64() * 2 - 1) * jitter) : base;
        items.push({ typeIdx, setOffset: so, key });
      }
    });
  }
  if (ordering === "random_shuffle") rng.shuffle(items);
  else items.sort((a, b) => a.key - b.key);
  return items;
}

function hopBaoNho(vs: Variant[]): [number, number, number] | null {
  if (vs.length === 0) return null;
  let bk = 0;
  let ba = vs[0].w * vs[0].h;
  for (let k = 1; k < vs.length; k++) {
    const a = vs[k].w * vs[k].h;
    if (a < ba) {
      ba = a;
      bk = k;
    }
  }
  const v = vs[bk];
  return Math.max(v.w, v.h) <= NHO_MAX ? [bk, v.w, v.h] : null;
}

interface PackOut {
  placements: Placement[];
  sets: number;
  usedLen: number;
  timedOut: boolean;
  attempts: number;
  tailAttempts: number;
  bestAttempt: string;
}

function xepLuoi(metas: PieceMeta[], types: PieceType[], l: number, wf: number, gap: number, deadline: number, tStart: number): PackOut {
  const items: [number, number][] = [];
  metas.forEach((m, ti) => {
    for (let q = 0; q < m.quantity; q++) items.push([ti, m.area]);
  });
  items.sort((a, b) => b[1] - a[1]);
  const muc = items.map(([ti]) => {
    const pt = types[ti];
    const [k, vw, vh] = hopBaoNho(pt.variants)!;
    return { id: pt.id, w: vw, h: vh, pts: pt.radius === null ? pt.variants[k].pts : null, radius: pt.radius };
  });
  muc.sort((a, b) => b.w - a.w);
  const out: Placement[] = [];
  let x0 = 0, y = 0, cot = 0, soBo = 0, usedLen = 0;
  while (elapsed(tStart) <= deadline) {
    let tx = x0, ty = y, tc = cot, maxRx = usedLen;
    const tam: Placement[] = [];
    let duCho = true;
    for (const it of muc) {
      if (ty + it.h > wf) {
        tx = tx + tc + gap;
        ty = 0;
        tc = 0;
      }
      if (tx + it.w > l || it.h > wf) {
        duCho = false;
        break;
      }
      maxRx = Math.max(maxRx, tx + it.w);
      if (it.radius !== null) tam.push({ set_id: soBo + 1, piece_id: it.id, center: [tx + it.radius, ty + it.radius] });
      else tam.push({ set_id: soBo + 1, piece_id: it.id, vertices: it.pts!.map(([px, py]) => [tx + px, ty + py] as [number, number]) });
      ty += it.h + gap;
      if (it.w > tc) tc = it.w;
    }
    if (!duCho) break;
    x0 = tx;
    y = ty;
    cot = tc;
    usedLen = maxRx;
    soBo++;
    for (const p of tam) out.push(p);
  }
  return { placements: out, sets: soBo, usedLen, timedOut: false, attempts: 1, tailAttempts: 0, bestAttempt: "grid" };
}

type Score = [number, number, number];
function evalPlaceScore(kind: PlaceScoreKind, wy: number, curMaxX: number, sx: number, sy: number, vw: number): Score {
  switch (kind) {
    case "right_x": return [sx + vw, sy, sx];
    case "right_x_plus_y": return [sx + vw + wy * sy, sx + vw, sy];
    case "left_x": return [sx, sy, sx + vw];
    case "center_x": return [sx + 0.5 * vw, sy, sx + vw];
    default: return [Math.max(curMaxX, sx + vw), sx + vw, sy];
  }
}
const scoreBetter = (a: Score, b: Score): boolean =>
  a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && a[2] < b[2])));

function rollbackState(state: PackState, oldLen: number, oldUsed: number, oldNext: number, added: P2[], undo: [number, number][]): void {
  state.checker.truncateTo(oldLen, oldUsed);
  state.anchors.rollback(oldNext, added, undo);
}

/** Pack one batch; returns true if placed (committed), false if it did not fit; throws HetGio on deadline. */
function tryPackBatch(
  state: PackState, metas: PieceMeta[], types: PieceType[], order: TemplateItem[], batchSets: number,
  cfg: AttemptConfig, deadline: number, mocGiam: number | null, tStart: number
): boolean {
  const oldLen = state.checker.daDat.length;
  const oldUsed = state.checker.usedLen;
  const oldNext = state.anchors.nextId;
  const added: P2[] = [];
  const undo: [number, number][] = [];
  const tam: Placement[] = [];
  const tamTr: Snap = [];
  const l = state.checker.l;
  const wf = state.checker.w;
  const gap = Math.max(cfg.gap, cfg.checkGap, 1.0002);
  const kCand = Math.max(cfg.kCand, 1);
  const minStep = Math.max(cfg.slideMinStep, 0.005);
  try {
    for (const item of order) {
      if (elapsed(tStart) > deadline) throw new HetGio();
      const pt = types[item.typeIdx];
      const giam = cfg.lateReduce && pt.variants.length > 1 && mocGiam !== null && elapsed(tStart) > mocGiam;
      let tot: { sc: Score; k: number; x: number; y: number } | null = null;
      for (let k = 0; k < pt.variants.length; k++) {
        if (giam && k % 2 === 1) continue;
        const v = pt.variants[k];
        const slot = state.anchors.slot(item.typeIdx, k);
        const neo = state.anchors.neo;
        const n = neo.length;
        let validSeen = 0;
        let i = 0;
        while (i < n) {
          if (elapsed(tStart) > deadline) throw new HetGio();
          const a = neo[i];
          if (a.x + v.w > l) break;
          if (state.anchors.isDead(slot, a.id)) {
            i++;
            continue;
          }
          if (a.y + v.h > wf || !state.checker.hopLe(v.pts, v.ff, a.x, a.y, v.w, v.h)) {
            if (validSeen === 0) state.anchors.markDead(slot, a.id, undo);
            i++;
            continue;
          }
          const [sx, sy] = state.checker.truot(v.pts, v.ff, a.x, a.y, v.w, v.h, minStep, cfg.slideDownFirst, deadline, tStart);
          const sc = evalPlaceScore(cfg.placeScore, cfg.scoreWy, state.checker.usedLen, sx, sy, v.w);
          if (tot === null || scoreBetter(sc, tot.sc)) tot = { sc, k, x: sx, y: sy };
          validSeen++;
          if (validSeen >= kCand) break;
          i++;
        }
      }
      if (tot === null) {
        rollbackState(state, oldLen, oldUsed, oldNext, added, undo);
        return false;
      }
      const v = pt.variants[tot.k];
      const px = tot.x, py = tot.y;
      const placedPts: P2[] = v.pts.map(([vx, vy]) => [vx + px, vy + py] as P2);
      const placedPoles: Pole[] = v.ff.map((p) => ({ x: p.x + px, y: p.y + py, r: p.r }));
      const setId = state.sets + item.setOffset + 1;
      if (pt.radius !== null) {
        const r = pt.radius;
        tam.push({ set_id: setId, piece_id: pt.id, center: [px + r, py + r] });
        tamTr.push([item.typeIdx, { rot: 0, tx: px + r, ty: py + r }]);
      } else {
        tam.push({ set_id: setId, piece_id: pt.id, vertices: placedPts as [number, number][] });
        const piv = metas[item.typeIdx].pivot;
        tamTr.push([
          item.typeIdx,
          {
            rot: Math.atan2(v.s, v.c),
            tx: piv[0] * v.c - piv[1] * v.s + v.sx + px,
            ty: piv[0] * v.s + piv[1] * v.c + v.sy + py,
          },
        ]);
      }
      const bbox = state.checker.placePiece(placedPts, placedPoles);
      state.anchors.addBBox(bbox, gap, cfg.anchors, added);
    }
  } catch (e) {
    if (e instanceof HetGio) rollbackState(state, oldLen, oldUsed, oldNext, added, undo);
    throw e;
  }
  for (const p of tam) state.placements.push(p);
  for (const t of tamTr) state.transforms.push(t);
  state.sets += batchSets;
  return true;
}

interface Solution {
  sets: number;
  usedLen: number;
  name: string;
  placements: Placement[];
  transforms: Snap;
  snapshots: PackState[];
}
const solBetter = (a: Solution, b: Solution): boolean => a.sets > b.sets || (a.sets === b.sets && a.usedLen + 1e-6 < b.usedLen);

class TypeCache {
  private m = new Map<string, PieceType[]>();
  get(metas: PieceMeta[], l: number, wf: number, angles: number, mbr: boolean, le: boolean, dedup: boolean): PieceType[] {
    const key = `${l}|${angles}|${mbr}|${le}|${dedup}`;
    let v = this.m.get(key);
    if (!v) {
      v = metas.map((mt) => ({ id: mt.id, variants: buildVariantsForMeta(mt, l, wf, angles, mbr, le, dedup), radius: mt.radius }));
      this.m.set(key, v);
    }
    return v;
  }
}

function newState(l: number, wf: number, checkGap: number, usePoles: boolean, types: PieceType[]): PackState {
  const maxV = Math.max(1, ...types.map((t) => t.variants.length));
  return { checker: new JChecker(l, wf, checkGap, usePoles), anchors: new AnchorPool(types.length, maxV), placements: [], transforms: [], sets: 0 };
}

function runFullAttempt(
  metas: PieceMeta[], types: PieceType[], l: number, wf: number, cfg: AttemptConfig, baseSeed: number, deadline: number,
  tStart: number, mocGiam: number | null, usePoles: boolean
): [Solution, boolean] {
  const state = newState(l, wf, cfg.checkGap, usePoles, types);
  let ring: PackState[] = [];
  const rng = new Rng((baseSeed ^ cfg.seedOffset) >>> 0);
  let timedOut = false;
  const batch = Math.max(cfg.batchSets, 1);
  const fixed = cfg.ordering === "random_shuffle" || cfg.ordering === "perturbed_area" || cfg.orderJitter > 0
    ? null
    : buildOrder(metas, batch, cfg.ordering, 0, rng);
  const push = (): void => {
    ring.push(cloneState(state));
    if (ring.length > 3) ring.shift();
  };
  for (;;) {
    if (elapsed(tStart) > deadline) {
      timedOut = true;
      break;
    }
    const order = fixed ?? buildOrder(metas, batch, cfg.ordering, cfg.orderJitter, rng);
    try {
      if (tryPackBatch(state, metas, types, order, batch, cfg, deadline, mocGiam, tStart)) {
        push();
      } else {
        if (batch > 1) {
          const single = buildOrder(metas, 1, cfg.ordering, cfg.orderJitter, rng);
          if (tryPackBatch(state, metas, types, single, 1, cfg, deadline, mocGiam, tStart)) {
            push();
            continue;
          }
        }
        break;
      }
    } catch (e) {
      if (e instanceof HetGio) {
        timedOut = true;
        break;
      }
      throw e;
    }
  }
  return [
    { sets: state.sets, usedLen: state.checker.usedLen, name: cfg.name, placements: state.placements, transforms: state.transforms, snapshots: ring },
    timedOut,
  ];
}

function updateBestAndPool(best: { v: Solution }, pool: Solution[], cand: Solution, maxTop: number): void {
  if (solBetter(cand, best.v)) best.v = cand;
  if (cand.sets === 0) return;
  for (let i = pool.length - 1; i >= 0; i--) if (pool[i].sets !== best.v.sets) pool.splice(i, 1);
  if (cand.sets === best.v.sets) {
    const dup = pool.some((r) => Math.abs(r.usedLen - cand.usedLen) < 1e-3 && r.name === cand.name);
    if (!dup) {
      pool.push(cand);
      pool.sort((a, b) => a.usedLen - b.usedLen);
      const cap = Math.max(maxTop, 1);
      if (pool.length > cap) pool.length = cap;
    }
  }
}

const TAIL_ORDERINGS: OrderingKind[] = [
  "perturbed_area", "area_desc", "max_dim_desc", "bbox_area_desc", "concavity_desc", "random_shuffle", "perimeter_desc", "solidity_asc",
];
const TAIL_SCORES: PlaceScoreKind[] = ["right_x", "global_max_x", "right_x_plus_y", "left_x"];

function runTailAttempt(
  snaps: PackState[], depth: number, tailIdx: number, metas: PieceMeta[], types: PieceType[], cfg: SearchConfig,
  deadline: number, tStart: number
): Solution | null {
  const nsnap = snaps.length;
  if (nsnap === 0) return null;
  const back = Math.min(depth + 1, nsnap);
  const baseIdx = nsnap - back;
  const base = snaps[baseIdx];
  const target = back;
  const maxV = Math.max(1, ...types.map((t) => t.variants.length));
  const state: PackState = {
    checker: base.checker.withNewGap(cfg.tailCheckGap),
    anchors: AnchorPool.rebuild(base.checker.daDat, cfg.tailGap, cfg.tailAnchors, types.length, maxV),
    placements: base.placements.slice(),
    transforms: base.transforms.slice(),
    sets: base.sets,
  };
  const rng = new Rng((cfg.seed ^ Math.imul(tailIdx, 0x517cc1b7) ^ Math.imul(depth + 1, 0x9e3779b9)) >>> 0);
  const ord = TAIL_ORDERINGS[tailIdx % TAIL_ORDERINGS.length];
  const pscore = TAIL_SCORES[Math.floor(tailIdx / 2) % TAIL_SCORES.length];
  const pooled = target >= 2 && tailIdx % 3 === 2;
  const acfg: AttemptConfig = {
    name: `tail_d${depth}_${tailIdx}`, anglesCount: cfg.tailAngles, useMbr: cfg.tailUseMbr, useLe: cfg.tailUseLe,
    dedupVariants: true, ordering: ord, orderJitter: ord === "perturbed_area" ? 0.3 : 0, anchors: cfg.tailAnchors,
    gap: cfg.tailGap, checkGap: cfg.tailCheckGap, slideMinStep: cfg.tailSlideMinStep, kCand: cfg.tailKCand,
    placeScore: pscore, scoreWy: pscore === "right_x_plus_y" ? 0.15 : 0, batchSets: pooled ? target : 1,
    slideDownFirst: tailIdx % 2 === 1, lateReduce: false, seedOffset: tailIdx,
  };
  let ring: PackState[] = snaps.slice(0, baseIdx + 1).map(cloneState);
  if (pooled) {
    const order = buildOrder(metas, target, ord, acfg.orderJitter, rng);
    if (!tryPackBatch(state, metas, types, order, target, acfg, deadline, null, tStart)) return null;
    ring.push(cloneState(state));
    const extra = buildOrder(metas, 1, ord, acfg.orderJitter, rng);
    if (tryPackBatch(state, metas, types, extra, 1, acfg, deadline, null, tStart)) ring.push(cloneState(state));
  } else {
    let added = 0;
    while (added < target + 2) {
      const order = buildOrder(metas, 1, ord, acfg.orderJitter, rng);
      if (!tryPackBatch(state, metas, types, order, 1, acfg, deadline, null, tStart)) break;
      added++;
      ring.push(cloneState(state));
    }
    if (added === 0 || added + 1 < target) return null;
  }
  if (ring.length > 3) ring = ring.slice(ring.length - 3);
  return { sets: state.sets, usedLen: state.checker.usedLen, name: acfg.name, placements: state.placements, transforms: state.transforms, snapshots: ring };
}

function buildLbfCompressedSeed(
  metas: PieceMeta[], types: PieceType[], l: number, wf: number, targetSets: number, gap: number, seed: number,
  deadline: number, tStart: number
): Snap | null {
  const lWide = l * 2.5;
  const state = newState(lWide, wf, gap, true, types);
  const rng = new Rng(seed >>> 0);
  const cfg: AttemptConfig = {
    name: "lbf_seed", anglesCount: 16, useMbr: true, useLe: true, dedupVariants: true, ordering: "perturbed_area",
    orderJitter: 0.2, anchors: "pt6", gap, checkGap: gap, slideMinStep: 0.08, kCand: 1, placeScore: "right_x", scoreWy: 0,
    batchSets: 1, slideDownFirst: (seed & 1) === 1, lateReduce: false, seedOffset: 0,
  };
  for (let i = 0; i < targetSets; i++) {
    const order = buildOrder(metas, 1, cfg.ordering, cfg.orderJitter, rng);
    try {
      if (!tryPackBatch(state, metas, types, order, 1, cfg, deadline, null, tStart)) return null;
    } catch (e) {
      if (e instanceof HetGio) return null;
      throw e;
    }
  }
  const used = state.checker.usedLen;
  if (used <= l) return state.transforms;
  const scale = (l - 2) / Math.max(used, l + 1);
  const out = state.transforms;
  out.forEach((entry, idx) => {
    const tr = entry[1];
    const bb = state.checker.daDat[idx].bbox;
    const halfL = Math.max(tr.tx - bb[0], 0);
    const halfR = Math.max(bb[2] - tr.tx, 0);
    const nx = tr.tx * scale + 1;
    const hi = Math.max(l - halfR, halfL);
    entry[1] = { ...tr, tx: Math.min(Math.max(nx, halfL), hi) };
  });
  return out;
}

export interface DeepResult {
  layout: LayoutOutput;
  hetGio: boolean;
  sets: number;
  bestAttempt: string;
  attempts: number;
  tailAttempts: number;
}

export function packDeep(data: ProblemData, cfg: SearchConfig, tStart: number): DeepResult {
  const l = Number(data.L ?? 6000);
  const wf = Number(data.W ?? 1500);
  const han = Math.max(cfg.timeLimit - cfg.safetyMargin, 0.1);
  const metas = precomputeMetas(data.pieces);
  const cache = new TypeCache();
  const wrap = (r: PackOut): DeepResult => ({
    layout: { placements: r.placements }, hetGio: r.timedOut, sets: r.sets, bestAttempt: r.bestAttempt, attempts: r.attempts,
    tailAttempts: r.tailAttempts,
  });

  const defTypes = cache.get(metas, l, wf, 8, false, false, false);
  if (metas.length > 0 && defTypes.every((t) => hopBaoNho(t.variants) !== null)) {
    return wrap(xepLuoi(metas, defTypes, l, wf, DEFAULT_GAP, han, tStart));
  }

  const [baseSol, baseTimedOut] = runFullAttempt(
    metas, defTypes, l, wf, defaultAttempt(), cfg.seed, han, tStart, han * (1 - DEFAULT_LATE_REDUCE_RATIO), true
  );
  if (baseTimedOut) {
    return { layout: { placements: baseSol.placements }, hetGio: true, sets: baseSol.sets, bestAttempt: baseSol.name, attempts: 1, tailAttempts: 0 };
  }

  const rustDeadline = cfg.enableSparrowSep
    ? Math.min(Math.max(han * Math.min(Math.max(cfg.rustPhaseBudgetRatio, 0.05), 0.95), elapsed(tStart) + 0.2), han)
    : han;
  const best = { v: baseSol };
  const pool: Solution[] = [baseSol];
  let attempts = 1;
  let tailAttempts = 0;
  let anyTimedOut = false;
  const tailRatio = cfg.enableTailSqueeze ? Math.min(Math.max(cfg.tailBudgetRatio, 0), 0.7) : 0;
  const phase1Deadline = rustDeadline * (1 - tailRatio);
  const portfolio = cfg.portfolio;

  // Phase 1: portfolio + seeded random restarts.
  for (let idx = 0; elapsed(tStart) <= phase1Deadline; idx++) {
    let acfg: AttemptConfig;
    if (idx < portfolio.length) acfg = portfolio[idx];
    else {
      const r = idx - portfolio.length;
      const shuffle = r % 4 === 3;
      const scores: PlaceScoreKind[] = ["right_x", "global_max_x", "right_x_plus_y"];
      const ps = scores[r % 3];
      acfg = {
        name: `rand_${r}`, anglesCount: cfg.randomRestartAngles, useMbr: cfg.randomRestartUseMbr, useLe: cfg.randomRestartUseLe,
        dedupVariants: true, ordering: shuffle ? "random_shuffle" : "perturbed_area", orderJitter: shuffle ? 0 : cfg.randomRestartJitter,
        anchors: cfg.randomRestartAnchors, gap: cfg.randomRestartGap, checkGap: cfg.randomRestartCheckGap,
        slideMinStep: cfg.randomRestartSlideMinStep, kCand: cfg.randomRestartKCand, placeScore: ps,
        scoreWy: ps === "right_x_plus_y" ? 0.15 : 0,
        batchSets: cfg.randomRestartBatch2Every > 0 && r % cfg.randomRestartBatch2Every === cfg.randomRestartBatch2Every - 1 ? 2 : 1,
        slideDownFirst: r % 3 === 2, lateReduce: false, seedOffset: Math.imul(idx + 1, 0x9e3779b9) >>> 0,
      };
    }
    const types = cache.get(metas, l, wf, acfg.anglesCount, acfg.useMbr, acfg.useLe, acfg.dedupVariants);
    const [sol, to] = runFullAttempt(metas, types, l, wf, acfg, cfg.seed, phase1Deadline, tStart, null, true);
    if (to) anyTimedOut = true;
    else {
      attempts++;
      updateBestAndPool(best, pool, sol, cfg.maxTopStates);
    }
  }

  // Phase 2: tail squeeze / repack on top-K layouts.
  if (cfg.enableTailSqueeze && elapsed(tStart) < rustDeadline) {
    const depths = cfg.tailRepackDepths.length ? cfg.tailRepackDepths : [0];
    const tailTypes = cache.get(metas, l, wf, cfg.tailAngles, cfg.tailUseMbr, cfg.tailUseLe, true);
    for (let tidx = 0; ; tidx++) {
      if (elapsed(tStart) > rustDeadline) {
        anyTimedOut = true;
        break;
      }
      const depth = depths[tidx % depths.length];
      if (pool.length === 0) continue;
      const rec = pool[Math.floor(tidx / depths.length) % pool.length];
      if (rec.snapshots.length === 0) continue;
      try {
        const sol = runTailAttempt(rec.snapshots, depth, tidx, metas, tailTypes, cfg, rustDeadline, tStart);
        tailAttempts++;
        if (sol) updateBestAndPool(best, pool, sol, cfg.maxTopStates);
      } catch (e) {
        if (e instanceof HetGio) {
          anyTimedOut = true;
          break;
        }
        throw e;
      }
    }
  }

  const fb = best.v;
  let finalSets = fb.sets;
  let finalPlacements = fb.placements;
  let finalName = fb.name;

  // Phase 3: sparrow-style separation for n+1, n+2, ...
  if (cfg.enableSparrowSep && elapsed(tStart) < han - 0.3) {
    const setArea = metas.reduce((s, m) => s + m.area * m.quantity, 0);
    if ((finalSets + 1) * setArea <= l * wf + 1e-6) {
      const protos = metas.map((m, i) =>
        m.radius !== null
          ? SepItemProto.newCircle(i, m.id, m.quantity, m.radius)
          : SepItemProto.newPoly(i, m.id, m.quantity, m.origVerts ?? [], m.surrogate!, m.mbrDeg, m.leDeg, cfg.sparrowSep.samplerAngles, l, wf)
      );
      const lbfTypes = cache.get(metas, l * 2.5, wf, 16, true, true, true);
      const outcome = squeezeExtraSets(
        l, wf, protos, fb.sets, fb.transforms, setArea, cfg.sparrowSep, cfg.seed, han, tStart,
        (target, seed) => buildLbfCompressedSeed(metas, lbfTypes, l, wf, target, cfg.sparrowSep.sepGap, seed, han, tStart)
      );
      if (outcome && outcome.sets > finalSets) {
        finalSets = outcome.sets;
        finalPlacements = outcome.placements;
        finalName = `sparrow_sep_k${outcome.sets}`;
      }
    }
  }

  return {
    layout: { placements: finalPlacements },
    hetGio: anyTimedOut || elapsed(tStart) >= han,
    sets: finalSets,
    bestAttempt: finalName,
    attempts,
    tailAttempts,
  };
}
