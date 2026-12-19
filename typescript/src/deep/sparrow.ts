// Derived from Sparrow (https://github.com/JeroenGar/sparrow, commit 6186a79ecc33ba74a4b559b74eb68910c830e073)
// Copyright (c) 2025 Jeroen Gardeyn, KU Leuven
// Licensed under the MIT License (see THIRD_PARTY.md at the repository root).
//
// TypeScript port of rust/src/sparrow_sep.rs (hackathon2026 rust-sparrow-hybrid):
// overlap-then-push-out separation used to squeeze extra sets.
import { performance } from "perf_hooks";
import { Placement } from "../types";
import {
  EdgeBoxes, HazardIndex, Pole, Surrogate, circlePolyWithinDist, polesWithinDist, worldPolyNarrowWithinDist,
} from "./jagua";
import { BBox, P2, computeBBox, normDeg, pointInPolygon, pointSegDistSq } from "./rgeom";
import { Rng } from "./rng";

const GLS_WEIGHT_MAX_INC_RATIO = 2.0;
const GLS_WEIGHT_MIN_INC_RATIO = 1.2;
const GLS_WEIGHT_DECAY = 0.95;
const GLS_WEIGHT_MAX = 1e10;
const OVERLAP_PROXY_EPSILON_DIAM_RATIO = 0.01;
const CD_STEP_SUCCESS = 1.1;
const CD_STEP_FAIL = 0.5;
const D2R = Math.PI / 180;
const PRE_TL: [number, number] = [0.25, 0.02];
const PRE_R: [number, number] = [5 * D2R, 1 * D2R];
const SND_TL: [number, number] = [0.01, 0.001];
const SND_R: [number, number] = [0.5 * D2R, 0.05 * D2R];
const UNIQUE_SAMPLE_THRESHOLD = 0.05;

export interface SparrowSepConfig {
  sepGap: number;
  iterNoImprvLimit: number;
  strikeLimit: number;
  nContainerSamples: number;
  nFocussedSamples: number;
  nCoordDescents: number;
  samplerAngles: number;
  lbfRestartEvery: number;
  solutionPoolStddev: number;
  largeItemChPercentile: number;
}

export const DEFAULT_SEP_CFG: SparrowSepConfig = {
  sepGap: 1.003,
  iterNoImprvLimit: 120,
  strikeLimit: 3,
  nContainerSamples: 50,
  nFocussedSamples: 25,
  nCoordDescents: 3,
  samplerAngles: 4,
  lbfRestartEvery: 3,
  solutionPoolStddev: 0.25,
  largeItemChPercentile: 0.75,
};

export interface Transform2D {
  rot: number;
  tx: number;
  ty: number;
}
export type Snap = [number, Transform2D][];

interface PoseTemplate {
  rot: number;
  localPts: P2[];
  poles: Pole[];
  relBBox: BBox;
  minDim: number;
}

export class SepItemProto {
  radius: number | null = null;
  pivot: P2 = [0, 0];
  localVerts: P2[] = [];
  basePoles: Pole[] = [];
  nFfPoles = 1;
  convexHullArea = 0;
  diameter = 0;
  minDim = 0;
  templates: PoseTemplate[] = [];
  constructor(public typeIdx: number, public id: string | number, public quantity: number) {}

  static newPoly(
    typeIdx: number, id: string | number, quantity: number, origVerts: P2[], surr: Surrogate,
    mbrDeg: number, leDeg: number, samplerAngles: number, l: number, w: number
  ): SepItemProto {
    const p = new SepItemProto(typeIdx, id, quantity);
    if (surr.poles.length) p.pivot = [surr.poles[0].x, surr.poles[0].y];
    else {
      const bb = computeBBox(origVerts);
      p.pivot = [0.5 * (bb[0] + bb[2]), 0.5 * (bb[1] + bb[3])];
    }
    p.localVerts = origVerts.map(([x, y]) => [x - p.pivot[0], y - p.pivot[1]] as P2);
    p.basePoles = surr.poles.map((q) => ({ x: q.x - p.pivot[0], y: q.y - p.pivot[1], r: q.r }));
    const nAng = Math.max(samplerAngles, 4);
    const step = 360 / nAng;
    const degs: number[] = [];
    for (let i = 0; i < nAng; i++) degs.push(normDeg(i * step));
    for (let q = 0; q < 4; q++) {
      degs.push(normDeg(mbrDeg + 90 * q));
      degs.push(normDeg(leDeg + 90 * q));
    }
    const seen: number[] = [];
    let minDim = Infinity;
    for (const deg of degs) {
      if (seen.some((a) => Math.abs(a - deg) < 1e-4)) continue;
      seen.push(deg);
      const rot = deg * D2R;
      const c = Math.cos(rot), s = Math.sin(rot);
      const localPts = p.localVerts.map(([x, y]) => [x * c - y * s, x * s + y * c] as P2);
      const relBBox = computeBBox(localPts);
      const vw = relBBox[2] - relBBox[0];
      const vh = relBBox[3] - relBBox[1];
      if (vw > l || vh > w) continue;
      const md = Math.min(vw, vh);
      if (md < minDim) minDim = md;
      const poles = p.basePoles.map((q) => ({ x: q.x * c - q.y * s, y: q.x * s + q.y * c, r: q.r }));
      p.templates.push({ rot, localPts, poles, relBBox, minDim: md });
    }
    if (!isFinite(minDim)) {
      const bb = computeBBox(p.localVerts);
      minDim = Math.max(Math.min(bb[2] - bb[0], bb[3] - bb[1]), 1);
    }
    p.minDim = minDim;
    p.nFfPoles = surr.nFfPoles;
    p.convexHullArea = surr.convexHullArea;
    p.diameter = surr.diameter;
    return p;
  }

  static newCircle(typeIdx: number, id: string | number, quantity: number, r: number): SepItemProto {
    const p = new SepItemProto(typeIdx, id, quantity);
    const pole = { x: 0, y: 0, r };
    p.radius = r;
    p.basePoles = [pole];
    p.convexHullArea = Math.PI * r * r;
    p.diameter = 2 * r;
    p.minDim = 2 * r;
    p.templates = [{ rot: 0, localPts: [], poles: [pole], relBBox: [-r, -r, r, r], minDim: 2 * r }];
    return p;
  }
}

interface PlacedGeom {
  typeIdx: number;
  dt: Transform2D;
  pts: P2[];
  poles: Pole[];
  bbox: BBox;
  edgeBoxes: EdgeBoxes;
}

function buildPlacedGeom(proto: SepItemProto, dt: Transform2D): PlacedGeom {
  if (proto.radius !== null) {
    const r = proto.radius;
    return {
      typeIdx: proto.typeIdx, dt, pts: [], poles: [{ x: dt.tx, y: dt.ty, r }],
      bbox: [dt.tx - r, dt.ty - r, dt.tx + r, dt.ty + r], edgeBoxes: new EdgeBoxes([]),
    };
  }
  const c = Math.cos(dt.rot), s = Math.sin(dt.rot);
  const pts = proto.localVerts.map(([x, y]) => [x * c - y * s + dt.tx, x * s + y * c + dt.ty] as P2);
  const poles = proto.basePoles.map((p) => ({ x: p.x * c - p.y * s + dt.tx, y: p.x * s + p.y * c + dt.ty, r: p.r }));
  return { typeIdx: proto.typeIdx, dt, pts, poles, bbox: computeBBox(pts), edgeBoxes: new EdgeBoxes(pts) };
}

export class SepLayout {
  items: PlacedGeom[] = [];
  index = new HazardIndex();
  gapSq: number;
  constructor(public l: number, public w: number, public gap: number, protos: SepItemProto[], placements: Snap) {
    this.gapSq = gap * gap;
    for (let idx = 0; idx < placements.length; idx++) {
      const g = buildPlacedGeom(protos[placements[idx][0]], placements[idx][1]);
      this.index.insert(idx, g.bbox);
      this.items.push(g);
    }
  }
  moveItem(idx: number, proto: SepItemProto, dt: Transform2D): void {
    this.index.remove(idx, this.items[idx].bbox);
    const g = buildPlacedGeom(proto, dt);
    this.index.insert(idx, g.bbox);
    this.items[idx] = g;
  }
  pushItem(proto: SepItemProto, dt: Transform2D): number {
    const idx = this.items.length;
    const g = buildPlacedGeom(proto, dt);
    this.index.insert(idx, g.bbox);
    this.items.push(g);
    return idx;
  }
  snapshot(): Snap {
    return this.items.map((g) => [g.typeIdx, g.dt] as [number, Transform2D]);
  }
  restore(protos: SepItemProto[], snap: Snap): void {
    this.items = [];
    this.index = new HazardIndex();
    for (let idx = 0; idx < snap.length; idx++) {
      const g = buildPlacedGeom(protos[snap[idx][0]], snap[idx][1]);
      this.index.insert(idx, g.bbox);
      this.items.push(g);
    }
  }
}

function overlapAreaProxy(p1s: Pole[], p2s: Pole[], eps: number, gap: number): number {
  let total = 0;
  for (const p1 of p1s) {
    for (const p2 of p2s) {
      const dx = p1.x - p2.x, dy = p1.y - p2.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const pd = p1.r + p2.r + gap - dist;
      const dec = pd >= eps ? pd : (eps * eps) / (-pd + 2 * eps);
      total += dec * Math.min(p1.r, p2.r);
    }
  }
  return total * Math.PI;
}

function quantifyPolyPoly(p1s: Pole[], a: SepItemProto, p2s: Pole[], b: SepItemProto, gap: number): number {
  const eps = Math.max(a.diameter, b.diameter) * OVERLAP_PROXY_EPSILON_DIAM_RATIO;
  const proxy = overlapAreaProxy(p1s, p2s, eps, gap) + eps * eps;
  return Math.sqrt(proxy) * Math.sqrt(Math.sqrt(a.convexHullArea) * Math.sqrt(b.convexHullArea));
}

function quantifyContainer(bb: BBox, proto: SepItemProto, l: number, w: number): number {
  const sw = Math.max(bb[2] - bb[0], 1e-6);
  const sh = Math.max(bb[3] - bb[1], 1e-6);
  const sArea = sw * sh;
  const iw = Math.max(Math.min(bb[2], l) - Math.max(bb[0], 0), 0);
  const ih = Math.max(Math.min(bb[3], w) - Math.max(bb[1], 0), 0);
  let overlap: number;
  if (iw > 0 && ih > 0) {
    overlap = sArea - iw * ih + 0.0001 * sArea;
  } else {
    const dx = 0.5 * (bb[0] + bb[2]) - 0.5 * l;
    const dy = 0.5 * (bb[1] + bb[3]) - 0.5 * w;
    overlap = sArea + Math.sqrt(dx * dx + dy * dy);
  }
  return 2 * Math.sqrt(overlap) * Math.sqrt(proto.convexHullArea);
}

function outsideContainer(bb: BBox, l: number, w: number): boolean {
  return bb[0] < 0 || bb[1] < 0 || bb[2] > l || bb[3] > w;
}

function itemsCollideExact(
  aPts: P2[], aPoles: Pole[], aBox: BBox, aProto: SepItemProto, b: PlacedGeom, bProto: SepItemProto, gap: number, gapSq: number
): boolean {
  const ra = aProto.radius, rb = bProto.radius;
  if (ra !== null && rb !== null) {
    const dx = aPoles[0].x - b.poles[0].x, dy = aPoles[0].y - b.poles[0].y;
    const th = ra + rb + gap;
    return dx * dx + dy * dy <= th * th;
  }
  if (ra !== null) {
    return circlePolyWithinDist(aPoles[0].x, aPoles[0].y, ra, b.pts, b.bbox, b.edgeBoxes, gap);
  }
  if (rb !== null) {
    const cx = b.poles[0].x, cy = b.poles[0].y;
    const th = rb + gap;
    if (cx + th < aBox[0] || cx - th > aBox[2] || cy + th < aBox[1] || cy - th > aBox[3]) return false;
    if (cx >= aBox[0] && cx <= aBox[2] && cy >= aBox[1] && cy <= aBox[3] && pointInPolygon(cx, cy, aPts)) return true;
    const thSq = th * th;
    const na = aPts.length;
    for (let i = 0; i < na; i++) {
      const p0 = aPts[i], p1 = aPts[(i + 1) % na];
      if (pointSegDistSq(cx, cy, p0[0], p0[1], p1[0], p1[1]) <= thSq) return true;
    }
    return false;
  }
  const na = Math.min(aProto.nFfPoles, aPoles.length);
  const nb = Math.min(bProto.nFfPoles, b.poles.length);
  return (
    polesWithinDist(aPoles.slice(0, na), b.poles.slice(0, nb), gap) ||
    worldPolyNarrowWithinDist(aPts, aBox, b.pts, b.bbox, b.edgeBoxes, gap, gapSq)
  );
}

export class CollisionTracker {
  n: number;
  pairLoss: Float64Array;
  pairW: Float64Array;
  contLoss: Float64Array;
  contW: Float64Array;
  private candBuf: number[] = [];

  constructor(layout: SepLayout | null, protos: SepItemProto[], n = 0) {
    this.n = layout ? layout.items.length : n;
    const nn = this.n * this.n;
    this.pairLoss = new Float64Array(nn);
    this.pairW = new Float64Array(nn).fill(1);
    this.contLoss = new Float64Array(this.n);
    this.contW = new Float64Array(this.n).fill(1);
    if (layout) for (let i = 0; i < this.n; i++) this.recomputeItem(i, layout, protos);
  }

  clone(): CollisionTracker {
    const c = new CollisionTracker(null, [], this.n);
    c.pairLoss.set(this.pairLoss);
    c.pairW.set(this.pairW);
    c.contLoss.set(this.contLoss);
    c.contW.set(this.contW);
    return c;
  }

  recomputeItem(i: number, layout: SepLayout, protos: SepItemProto[]): void {
    const n = this.n;
    for (let j = 0; j < n; j++) {
      this.pairLoss[i * n + j] = 0;
      this.pairLoss[j * n + i] = 0;
    }
    this.contLoss[i] = 0;
    const a = layout.items[i];
    const aProto = protos[a.typeIdx];
    if (outsideContainer(a.bbox, layout.l, layout.w)) {
      this.contLoss[i] = quantifyContainer(a.bbox, aProto, layout.l, layout.w);
    }
    const q: BBox = [a.bbox[0] - layout.gap, a.bbox[1] - layout.gap, a.bbox[2] + layout.gap, a.bbox[3] + layout.gap];
    this.candBuf.length = 0;
    layout.index.anyOverlapping(q, (j) => {
      if (j !== i) this.candBuf.push(j);
      return false;
    });
    for (const j of this.candBuf) {
      const b = layout.items[j];
      const bProto = protos[b.typeIdx];
      if (itemsCollideExact(a.pts, a.poles, a.bbox, aProto, b, bProto, layout.gap, layout.gapSq)) {
        const loss = quantifyPolyPoly(a.poles, aProto, b.poles, bProto, layout.gap);
        this.pairLoss[i * n + j] = loss;
        this.pairLoss[j * n + i] = loss;
      }
    }
  }

  restoreLossesKeepWeights(saved: CollisionTracker): void {
    this.pairLoss.set(saved.pairLoss);
    this.contLoss.set(saved.contLoss);
  }

  updateWeights(): void {
    const n = this.n;
    let maxLoss = 0;
    for (let i = 0; i < n; i++) if (this.contLoss[i] > maxLoss) maxLoss = this.contLoss[i];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (this.pairLoss[i * n + j] > maxLoss) maxLoss = this.pairLoss[i * n + j];
    if (maxLoss <= 0) return;
    const mult = (loss: number): number =>
      loss === 0 ? GLS_WEIGHT_DECAY : GLS_WEIGHT_MIN_INC_RATIO + (GLS_WEIGHT_MAX_INC_RATIO - GLS_WEIGHT_MIN_INC_RATIO) * (loss / maxLoss);
    const clamp = (v: number): number => Math.min(Math.max(v, 1), GLS_WEIGHT_MAX);
    for (let i = 0; i < n; i++) this.contW[i] = clamp(this.contW[i] * mult(this.contLoss[i]));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const w = clamp(this.pairW[i * n + j] * mult(this.pairLoss[i * n + j]));
        this.pairW[i * n + j] = w;
        this.pairW[j * n + i] = w;
      }
    }
  }

  getLoss(i: number): number {
    const n = this.n;
    let s = this.contLoss[i];
    for (let j = 0; j < n; j++) s += this.pairLoss[i * n + j];
    return s;
  }

  totalLoss(): number {
    const n = this.n;
    let s = 0;
    for (let i = 0; i < n; i++) s += this.contLoss[i];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) s += this.pairLoss[i * n + j];
    return s;
  }
}

// Sample evaluation: kind 0 = clear, 1 = collision, 2 = invalid.
export interface SampleEval {
  kind: number;
  loss: number;
}
const INVALID: SampleEval = { kind: 2, loss: Infinity };
function cmpEval(a: SampleEval, b: SampleEval): number {
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
  if (a.kind === 2) return 0;
  return a.loss < b.loss ? -1 : a.loss > b.loss ? 1 : 0;
}

class BestSamples {
  samples: [Transform2D, SampleEval][] = [];
  private size: number;
  constructor(size: number, private uniqueThresh: number) {
    this.size = Math.max(size, 1);
  }
  upperBound(): SampleEval {
    return this.samples.length >= this.size ? this.samples[this.size - 1][1] : INVALID;
  }
  report(dt: Transform2D, ev: SampleEval): void {
    if (cmpEval(ev, this.upperBound()) >= 0) return;
    const sim = this.samples.filter(([d]) => similar(d, dt, this.uniqueThresh));
    if (sim.length === 0) {
      if (this.samples.length === this.size) this.samples.pop();
      this.samples.push([dt, ev]);
      this.samples.sort((a, b) => cmpEval(a[1], b[1]));
    } else if (sim.every(([, se]) => cmpEval(ev, se) < 0)) {
      this.samples = this.samples.filter(([d]) => !similar(d, dt, this.uniqueThresh));
      this.samples.push([dt, ev]);
      this.samples.sort((a, b) => cmpEval(a[1], b[1]));
    }
  }
  best(): [Transform2D, SampleEval] | null {
    return this.samples.length ? this.samples[0] : null;
  }
}

function similar(a: Transform2D, b: Transform2D, th: number): boolean {
  if (Math.abs(a.tx - b.tx) < th && Math.abs(a.ty - b.ty) < th) {
    const TWO = 2 * Math.PI;
    let da = (((a.rot - b.rot) % TWO) + TWO) % TWO;
    if (da > Math.PI) da = TWO - da;
    return da < D2R;
  }
  return false;
}

interface SamplerEntry {
  tplIdx: number;
  rot: number;
  xLo: number;
  xHi: number;
  yLo: number;
  yHi: number;
}

class UniformSampler {
  constructor(private entries: SamplerEntry[]) {}
  static create(sb: BBox, proto: SepItemProto, l: number, w: number): UniformSampler | null {
    const entries: SamplerEntry[] = [];
    proto.templates.forEach((tpl, tplIdx) => {
      const cxLo = -tpl.relBBox[0], cxHi = l - tpl.relBBox[2];
      const cyLo = -tpl.relBBox[1], cyHi = w - tpl.relBBox[3];
      if (cxLo > cxHi || cyLo > cyHi) return;
      const xLo = Math.max(cxLo, sb[0]), xHi = Math.min(cxHi, sb[2]);
      const yLo = Math.max(cyLo, sb[1]), yHi = Math.min(cyHi, sb[3]);
      if (xLo <= xHi && yLo <= yHi) entries.push({ tplIdx, rot: tpl.rot, xLo, xHi, yLo, yHi });
    });
    return entries.length ? new UniformSampler(entries) : null;
  }
  sample(rng: Rng): [Transform2D, number] {
    const e = this.entries[rng.rangeUsize(this.entries.length)];
    return [{ rot: e.rot, tx: rng.rangeF64(e.xLo, e.xHi), ty: rng.rangeF64(e.yLo, e.yHi) }, e.tplIdx];
  }
}

class SepEvaluator {
  private cachedRot = NaN;
  private cachedLocalPts: P2[];
  private cachedLocalPoles: Pole[];
  private candPts: P2[] = [];
  private candPoles: Pole[] = [];
  private overlapIdx: number[] = [];
  private visited: Uint32Array;
  private gen = 0;

  constructor(
    private layout: SepLayout,
    private protos: SepItemProto[],
    private proto: SepItemProto,
    private ct: CollisionTracker | null,
    private ignoreIdx: number | null
  ) {
    this.cachedLocalPts = proto.localVerts.map(() => [0, 0] as P2);
    this.cachedLocalPoles = proto.basePoles.map(() => ({ x: 0, y: 0, r: 0 }));
    this.visited = new Uint32Array(layout.items.length);
  }

  private prepareLocal(rot: number, tplHint: number): void {
    if (Math.abs(this.cachedRot - rot) < 1e-12) return;
    if (tplHint >= 0) {
      const tpl = this.proto.templates[tplHint];
      if (Math.abs(tpl.rot - rot) < 1e-12) {
        for (let i = 0; i < tpl.localPts.length; i++) {
          this.cachedLocalPts[i][0] = tpl.localPts[i][0];
          this.cachedLocalPts[i][1] = tpl.localPts[i][1];
        }
        for (let i = 0; i < tpl.poles.length; i++) {
          const p = this.cachedLocalPoles[i];
          p.x = tpl.poles[i].x;
          p.y = tpl.poles[i].y;
          p.r = tpl.poles[i].r;
        }
        this.cachedRot = rot;
        return;
      }
    }
    const c = Math.cos(rot), s = Math.sin(rot);
    const lv = this.proto.localVerts;
    for (let i = 0; i < lv.length; i++) {
      this.cachedLocalPts[i][0] = lv[i][0] * c - lv[i][1] * s;
      this.cachedLocalPts[i][1] = lv[i][0] * s + lv[i][1] * c;
    }
    const bp = this.proto.basePoles;
    for (let i = 0; i < bp.length; i++) {
      const p = this.cachedLocalPoles[i];
      p.x = bp[i].x * c - bp[i].y * s;
      p.y = bp[i].x * s + bp[i].y * c;
      p.r = bp[i].r;
    }
    this.cachedRot = rot;
  }

  private pairWeight(j: number): number {
    return this.ct && this.ignoreIdx !== null ? this.ct.pairW[this.ignoreIdx * this.ct.n + j] : 1;
  }

  evaluate(dt: Transform2D, tplHint: number, upper: SampleEval | null): SampleEval {
    let lossBound = Infinity;
    if (upper) {
      if (upper.kind === 1) lossBound = upper.loss;
      else if (upper.kind === 0) lossBound = 0;
    }
    let total = 0;
    let candBox: BBox;
    const proto = this.proto;
    const lay = this.layout;
    if (proto.radius !== null) {
      const r = proto.radius;
      this.candPts.length = 0;
      this.candPoles.length = 0;
      this.candPoles.push({ x: dt.tx, y: dt.ty, r });
      candBox = [dt.tx - r, dt.ty - r, dt.tx + r, dt.ty + r];
    } else {
      this.prepareLocal(dt.rot, tplHint);
      this.candPts.length = 0;
      let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
      for (const lp of this.cachedLocalPts) {
        const wx = lp[0] + dt.tx, wy = lp[1] + dt.ty;
        if (wx < mnx) mnx = wx;
        if (wy < mny) mny = wy;
        if (wx > mxx) mxx = wx;
        if (wy > mxy) mxy = wy;
        this.candPts.push([wx, wy]);
      }
      this.candPoles.length = 0;
      for (const p of this.cachedLocalPoles) this.candPoles.push({ x: p.x + dt.tx, y: p.y + dt.ty, r: p.r });
      candBox = [mnx, mny, mxx, mxy];
    }

    if (outsideContainer(candBox, lay.l, lay.w)) {
      const cw = this.ct && this.ignoreIdx !== null ? this.ct.contW[this.ignoreIdx] : 1;
      total += quantifyContainer(candBox, proto, lay.l, lay.w) * cw;
      if (total > lossBound) return INVALID;
    }

    const query: BBox = [candBox[0] - lay.gap, candBox[1] - lay.gap, candBox[2] + lay.gap, candBox[3] + lay.gap];
    this.overlapIdx.length = 0;
    lay.index.anyOverlapping(query, (j) => {
      if (j !== this.ignoreIdx) this.overlapIdx.push(j);
      return false;
    });
    this.gen = (this.gen + 1) >>> 0;
    const gen = this.gen;
    let anyCollision = total > 0;

    if (proto.radius === null) {
      const aFf = this.candPoles.slice(0, Math.min(proto.nFfPoles, this.candPoles.length));
      for (const j of this.overlapIdx) {
        const b = lay.items[j];
        const bProto = this.protos[b.typeIdx];
        if (bProto.radius !== null) continue;
        const bFf = b.poles.slice(0, Math.min(bProto.nFfPoles, b.poles.length));
        if (polesWithinDist(aFf, bFf, lay.gap)) {
          this.visited[j] = gen;
          anyCollision = true;
          total += quantifyPolyPoly(this.candPoles, proto, b.poles, bProto, lay.gap) * this.pairWeight(j);
          if (total > lossBound) return INVALID;
        }
      }
    }

    for (const j of this.overlapIdx) {
      if (this.visited[j] === gen) continue;
      const b = lay.items[j];
      const bProto = this.protos[b.typeIdx];
      let hit: boolean;
      const ra = proto.radius, rb = bProto.radius;
      if (ra !== null && rb !== null) {
        const dx = this.candPoles[0].x - b.poles[0].x, dy = this.candPoles[0].y - b.poles[0].y;
        const th = ra + rb + lay.gap;
        hit = dx * dx + dy * dy <= th * th;
      } else if (ra !== null) {
        hit = circlePolyWithinDist(this.candPoles[0].x, this.candPoles[0].y, ra, b.pts, b.bbox, b.edgeBoxes, lay.gap);
      } else if (rb !== null) {
        hit = itemsCollideExact(this.candPts, this.candPoles, candBox, proto, b, bProto, lay.gap, lay.gapSq);
      } else {
        hit = worldPolyNarrowWithinDist(this.candPts, candBox, b.pts, b.bbox, b.edgeBoxes, lay.gap, lay.gapSq);
      }
      if (hit) {
        anyCollision = true;
        total += quantifyPolyPoly(this.candPoles, proto, b.poles, bProto, lay.gap) * this.pairWeight(j);
        if (total > lossBound) return INVALID;
      }
    }
    return anyCollision ? { kind: 1, loss: total } : { kind: 0, loss: 0 };
  }
}

interface CDConfig {
  tInit: number;
  tLimit: number;
  rInit: number;
  rLimit: number;
  wiggle: boolean;
}

function refineCoordDesc(
  initDt: Transform2D, initEval: SampleEval, ev: SepEvaluator, cfg: CDConfig, rng: Rng
): [Transform2D, SampleEval] {
  let pos = initDt;
  let cur = initEval;
  let axis = rng.rangeUsize(cfg.wiggle ? 5 : 4);
  let sx = cfg.tInit, sy = cfg.tInit, sr = cfg.rInit;
  let steps = 0;
  while (!(sx < cfg.tLimit && sy < cfg.tLimit && (sr < cfg.rLimit || !cfg.wiggle)) && steps < 400) {
    steps++;
    let c0: Transform2D, c1: Transform2D;
    switch (axis) {
      case 0: c0 = { ...pos, tx: pos.tx + sx }; c1 = { ...pos, tx: pos.tx - sx }; break;
      case 1: c0 = { ...pos, ty: pos.ty + sy }; c1 = { ...pos, ty: pos.ty - sy }; break;
      case 2: c0 = { ...pos, tx: pos.tx + sx, ty: pos.ty + sy }; c1 = { ...pos, tx: pos.tx - sx, ty: pos.ty - sy }; break;
      case 3: c0 = { ...pos, tx: pos.tx - sx, ty: pos.ty + sy }; c1 = { ...pos, tx: pos.tx + sx, ty: pos.ty - sy }; break;
      default: c0 = { ...pos, rot: pos.rot + sr }; c1 = { ...pos, rot: pos.rot - sr }; break;
    }
    const e0 = ev.evaluate(c0, -1, cur);
    const bound1 = cmpEval(e0, cur) < 0 ? e0 : cur;
    const e1 = ev.evaluate(c1, -1, bound1);
    const [bestC, bestE] = cmpEval(e0, e1) <= 0 ? [c0, e0] : [c1, e1];
    const better = cmpEval(bestE, cur) < 0;
    const worse = cmpEval(bestE, cur) > 0;
    if (!worse) {
      pos = bestC;
      cur = bestE;
    }
    const mult = better ? CD_STEP_SUCCESS : CD_STEP_FAIL;
    if (axis === 0) sx *= mult;
    else if (axis === 1) sy *= mult;
    else if (axis === 2 || axis === 3) {
      const sm = Math.sqrt(mult);
      sx *= sm;
      sy *= sm;
    } else sr *= mult;
    if (!better) axis = rng.rangeUsize(cfg.wiggle ? 5 : 4);
  }
  return [pos, cur];
}

function searchPlacement(
  layout: SepLayout, protos: SepItemProto[], typeIdx: number, refIdx: number | null,
  ct: CollisionTracker | null, cfg: SparrowSepConfig, rng: Rng
): [Transform2D, SampleEval] | null {
  const proto = protos[typeIdx];
  const best = new BestSamples(cfg.nCoordDescents, proto.minDim * UNIQUE_SAMPLE_THRESHOLD);
  const ev = new SepEvaluator(layout, protos, proto, ct, refIdx);
  const sheet: BBox = [0, 0, layout.l, layout.w];
  if (refIdx !== null) {
    const dt = layout.items[refIdx].dt;
    best.report(dt, ev.evaluate(dt, -1, best.upperBound()));
    const foc = UniformSampler.create(layout.items[refIdx].bbox, proto, layout.l, layout.w);
    if (foc) {
      for (let i = 0; i < cfg.nFocussedSamples; i++) {
        const [d, ti] = foc.sample(rng);
        best.report(d, ev.evaluate(d, ti, best.upperBound()));
      }
    }
  }
  const cont = UniformSampler.create(sheet, proto, layout.l, layout.w);
  if (cont) {
    for (let i = 0; i < cfg.nContainerSamples; i++) {
      const [d, ti] = cont.sample(rng);
      best.report(d, ev.evaluate(d, ti, best.upperBound()));
    }
  }
  const wiggle = proto.radius === null;
  const pre: CDConfig = { tInit: proto.minDim * PRE_TL[0], tLimit: proto.minDim * PRE_TL[1], rInit: PRE_R[0], rLimit: PRE_R[1], wiggle };
  const fin: CDConfig = { tInit: proto.minDim * SND_TL[0], tLimit: proto.minDim * SND_TL[1], rInit: SND_R[0], rLimit: SND_R[1], wiggle };
  for (const [dt, e] of best.samples.slice()) {
    const [d2, e2] = refineCoordDesc(dt, e, ev, pre, rng);
    best.report(d2, e2);
  }
  const b = best.best();
  return b ? refineCoordDesc(b[0], b[1], ev, fin, rng) : null;
}

function disruptSolution(layout: SepLayout, protos: SepItemProto[], cfg: SparrowSepConfig, rng: Rng): void {
  const n = layout.items.length;
  if (n < 2) return;
  let totalCh = 0;
  for (const g of layout.items) totalCh += protos[g.typeIdx].convexHullArea;
  const cutoffArea = totalCh * cfg.largeItemChPercentile;
  const chAreas = protos.map((p) => p.convexHullArea).sort((a, b) => b - a);
  let accum = 0;
  let cutoff = 0;
  for (const pch of chAreas) {
    for (const g of layout.items) if (Math.abs(protos[g.typeIdx].convexHullArea - pch) < 1e-9) accum += pch;
    cutoff = pch;
    if (accum > cutoffArea) break;
  }
  const large: number[] = [];
  for (let i = 0; i < n; i++) if (protos[layout.items[i].typeIdx].convexHullArea >= cutoff - 1e-9) large.push(i);
  const idx1 = large[rng.rangeUsize(large.length)];
  const p1 = protos[layout.items[idx1].typeIdx];
  const diff = large.filter((j) => {
    if (j === idx1) return false;
    const p2 = protos[layout.items[j].typeIdx];
    return Math.abs(p1.convexHullArea - p2.convexHullArea) > p1.convexHullArea * 0.01 || Math.abs(p1.diameter - p2.diameter) > p1.diameter * 0.01;
  });
  let idx2: number;
  if (diff.length) idx2 = diff[rng.rangeUsize(diff.length)];
  else {
    let j = rng.rangeUsize(n - 1);
    if (j >= idx1) j++;
    idx2 = j;
  }
  const dt1 = layout.items[idx1].dt;
  const dt2 = layout.items[idx2].dt;
  const t1 = layout.items[idx1].typeIdx;
  const t2 = layout.items[idx2].typeIdx;
  layout.moveItem(idx1, protos[t1], dt2);
  layout.moveItem(idx2, protos[t2], dt1);

  const jobs: [number, Transform2D, Transform2D, number][] = [
    [idx1, dt1, dt2, idx2],
    [idx2, dt2, dt1, idx1],
  ];
  for (const [swIdx, oldDt, newDt, otherIdx] of jobs) {
    const contained: number[] = [];
    const swBox = layout.items[swIdx].bbox;
    const swPts = layout.items[swIdx].pts;
    const swR = protos[layout.items[swIdx].typeIdx].radius;
    layout.index.anyOverlapping(swBox, (k) => {
      if (k === swIdx || k === otherIdx) return false;
      const poi = layout.items[k].poles[0];
      let inside: boolean;
      if (swR !== null) {
        const c = layout.items[swIdx].poles[0];
        const dx = poi.x - c.x, dy = poi.y - c.y;
        inside = dx * dx + dy * dy <= swR * swR;
      } else inside = pointInPolygon(poi.x, poi.y, swPts);
      if (inside) contained.push(k);
      return false;
    });
    const dRot = newDt.rot - oldDt.rot;
    const c = Math.cos(-dRot), s = Math.sin(-dRot);
    for (const k of contained) {
      const kdt = layout.items[k].dt;
      const dx = kdt.tx - newDt.tx, dy = kdt.ty - newDt.ty;
      const rx = dx * c - dy * s + oldDt.tx;
      const ry = dx * s + dy * c + oldDt.ty;
      const kt = layout.items[k].typeIdx;
      layout.moveItem(k, protos[kt], {
        rot: kdt.rot - dRot,
        tx: Math.min(Math.max(rx, 0), layout.l),
        ty: Math.min(Math.max(ry, 0), layout.w),
      });
    }
  }
}

const elapsed = (tStart: number): number => (performance.now() - tStart) / 1000;

function buildWarmStart(
  l: number, w: number, gap: number, protos: SepItemProto[], base: Snap, addSets: number,
  cfg: SparrowSepConfig, rng: Rng, deadline: number, tStart: number
): SepLayout | null {
  const layout = new SepLayout(l, w, gap, protos, base);
  const order: number[] = [];
  for (let s = 0; s < addSets; s++) for (const p of protos) for (let q = 0; q < p.quantity; q++) order.push(p.typeIdx);
  order.sort((a, b) => protos[b].convexHullArea * protos[b].diameter - protos[a].convexHullArea * protos[a].diameter);
  for (const ti of order) {
    if (elapsed(tStart) >= deadline) return null;
    const r = searchPlacement(layout, protos, ti, null, null, cfg, rng);
    if (!r) return null;
    layout.pushItem(protos[ti], r[0]);
  }
  return layout;
}

function buildFreshCompressedStart(
  l: number, w: number, gap: number, protos: SepItemProto[], nSets: number, cfg: SparrowSepConfig,
  rng: Rng, deadline: number, tStart: number
): SepLayout | null {
  const keyed: [number, number][] = [];
  for (let s = 0; s < nSets; s++) {
    for (const p of protos) {
      for (let q = 0; q < p.quantity; q++) {
        keyed.push([p.convexHullArea * p.diameter * (0.85 + 0.3 * rng.nextF64()), p.typeIdx]);
      }
    }
  }
  keyed.sort((a, b) => b[0] - a[0]);
  const fast: SparrowSepConfig = {
    ...cfg, nContainerSamples: Math.max(Math.floor(cfg.nContainerSamples / 2), 20), nFocussedSamples: 0, nCoordDescents: 1,
  };
  const layout = new SepLayout(l, w, gap, protos, []);
  for (const [, ti] of keyed) {
    if (elapsed(tStart) >= deadline) return null;
    const r = searchPlacement(layout, protos, ti, null, null, fast, rng);
    if (!r) return null;
    layout.pushItem(protos[ti], r[0]);
  }
  return layout;
}

function separateUntilFeasibleOrStuck(
  layout: SepLayout, ct: CollisionTracker, protos: SepItemProto[], cfg: SparrowSepConfig, rng: Rng,
  deadline: number, tStart: number
): [Snap, number] {
  let minSnap = layout.snapshot();
  let minLoss = ct.totalLoss();
  if (minLoss === 0) return [minSnap, 0];
  let minCt = ct.clone();
  const n = layout.items.length;
  const order: number[] = [];
  for (let i = 0; i < n; i++) order.push(i);
  let strikes = 0;
  while (strikes < cfg.strikeLimit && elapsed(tStart) < deadline) {
    let noImprv = 0;
    const initialStrikeLoss = ct.totalLoss();
    while (noImprv < cfg.iterNoImprvLimit && elapsed(tStart) < deadline) {
      rng.shuffle(order);
      let moved = false;
      for (const idx of order) {
        if (elapsed(tStart) >= deadline) break;
        if (ct.getLoss(idx) <= 0) continue;
        const ti = layout.items[idx].typeIdx;
        const r = searchPlacement(layout, protos, ti, idx, ct, cfg, rng);
        if (r) {
          layout.moveItem(idx, protos[ti], r[0]);
          ct.recomputeItem(idx, layout, protos);
          moved = true;
        }
      }
      const loss = ct.totalLoss();
      if (loss === 0) return [layout.snapshot(), 0];
      if (loss < minLoss) {
        if (loss < minLoss * 0.98) noImprv = 0;
        minSnap = layout.snapshot();
        minCt = ct.clone();
        minLoss = loss;
      } else noImprv++;
      if (!moved) break;
      ct.updateWeights();
    }
    if (initialStrikeLoss * 0.98 <= minLoss) strikes++;
    else strikes = 0;
    layout.restore(protos, minSnap);
    ct.restoreLossesKeepWeights(minCt);
  }
  return [minSnap, minLoss];
}

function verifyExactFeasible(layout: SepLayout, protos: SepItemProto[]): boolean {
  const n = layout.items.length;
  for (let i = 0; i < n; i++) {
    const a = layout.items[i];
    const ap = protos[a.typeIdx];
    if (outsideContainer(a.bbox, layout.l, layout.w)) return false;
    for (let j = i + 1; j < n; j++) {
      const b = layout.items[j];
      if (itemsCollideExact(a.pts, a.poles, a.bbox, ap, b, protos[b.typeIdx], layout.gap, layout.gapSq)) return false;
    }
  }
  return true;
}

export function snapToOutput(protos: SepItemProto[], snap: Snap, nSets: number, l: number, w: number): [Placement[], number] {
  const byType: number[][] = protos.map(() => []);
  snap.forEach(([ti], idx) => byType[ti].push(idx));
  const out: Placement[] = [];
  let used = 0;
  for (let setId = 1; setId <= nSets; setId++) {
    for (const p of protos) {
      for (let q = 0; q < p.quantity; q++) {
        const idx = byType[p.typeIdx].pop();
        if (idx === undefined) throw new Error("exact set item count");
        const dt = snap[idx][1];
        if (p.radius !== null) {
          const r = p.radius;
          const cx = Math.min(Math.max(dt.tx, r), l - r);
          const cy = Math.min(Math.max(dt.ty, r), w - r);
          used = Math.max(used, cx + r);
          out.push({ set_id: setId, piece_id: p.id, center: [cx, cy] });
        } else {
          const c = Math.cos(dt.rot), s = Math.sin(dt.rot);
          const verts = p.localVerts.map(([lx, ly]) => [lx * c - ly * s + dt.tx, lx * s + ly * c + dt.ty] as [number, number]);
          for (const v of verts) used = Math.max(used, v[0]);
          out.push({ set_id: setId, piece_id: p.id, vertices: verts });
        }
      }
    }
  }
  return [out, used];
}

export interface SepOutcome {
  sets: number;
  usedLen: number;
  placements: Placement[];
}

export function squeezeExtraSets(
  l: number, w: number, protos: SepItemProto[], baseSets: number, baseTransforms: Snap, setArea: number,
  cfg: SparrowSepConfig, seed: number, deadline: number, tStart: number,
  lbfSeedFn: (targetSets: number, seed: number) => Snap | null
): SepOutcome | null {
  const rng = new Rng(seed ^ 0xa5a55a5a);
  let curSets = baseSets;
  let curSnap = baseTransforms.slice();
  let best: SepOutcome | null = null;
  for (;;) {
    const target = curSets + 1;
    if (target * setArea > l * w + 1e-6) break;
    if (elapsed(tStart) >= deadline - 0.1) break;
    const pool: [Snap, number][] = [];
    let round = 0;
    let solved: Snap | null = null;
    while (elapsed(tStart) < deadline) {
      let layout: SepLayout | null;
      if (round === 0) {
        layout = buildWarmStart(l, w, cfg.sepGap, protos, curSnap, 1, cfg, rng, deadline, tStart);
      } else if (cfg.lbfRestartEvery > 0 && round % cfg.lbfRestartEvery === 1) {
        const s = lbfSeedFn(target, rng.nextSeed());
        layout = s ? new SepLayout(l, w, cfg.sepGap, protos, s) : buildFreshCompressedStart(l, w, cfg.sepGap, protos, target, cfg, rng, deadline, tStart);
      } else if (pool.length) {
        const sample = Math.min(Math.abs(rng.nextNormal() * cfg.solutionPoolStddev), 0.999);
        const sel = Math.floor(sample * pool.length);
        layout = new SepLayout(l, w, cfg.sepGap, protos, pool[sel][0]);
        disruptSolution(layout, protos, cfg, rng);
      } else {
        const s = lbfSeedFn(target, rng.nextSeed());
        layout = s ? new SepLayout(l, w, cfg.sepGap, protos, s) : buildFreshCompressedStart(l, w, cfg.sepGap, protos, target, cfg, rng, deadline, tStart);
      }
      if (!layout) break;
      const ct = new CollisionTracker(layout, protos);
      const [candSnap, minLoss] = separateUntilFeasibleOrStuck(layout, ct, protos, cfg, rng, deadline, tStart);
      if (minLoss === 0) {
        layout.restore(protos, candSnap);
        if (verifyExactFeasible(layout, protos)) {
          solved = candSnap;
          break;
        }
      }
      let pos = 0;
      while (pos < pool.length && pool[pos][1] <= minLoss) pos++;
      pool.splice(pos, 0, [candSnap, minLoss]);
      if (pool.length > 16) pool.length = 16;
      round++;
    }
    if (solved) {
      const [placements, usedLen] = snapToOutput(protos, solved, target, l, w);
      curSets = target;
      curSnap = solved;
      best = { sets: target, usedLen, placements };
    } else break;
  }
  return best;
}
