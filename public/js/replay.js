// Visual-only set-by-set layout replay controller.

import { pieceArea } from "./geometry.js";

const DEFAULT_STEP_MS = 240;
const MAX_TOTAL_MS = 6000;
const SETTLE_MAX_MS = 240;

export function prefersReducedMotion() {
  return Boolean(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
}

/**
 * Group placements by numeric set_id in ascending order and compute piece areas.
 * @param {Array<object>} placements
 * @param {{L?: number, W?: number, pieces?: Array<object>}} problem
 */
export function buildReplaySteps(placements, problem) {
  const sheetArea = (problem?.L ?? 0) * (problem?.W ?? 0);
  const areaById = new Map((problem?.pieces ?? []).map((p) => [p.id, pieceArea(p)]));
  const groups = new Map();

  for (let i = 0; i < (placements?.length ?? 0); i++) {
    const m = placements[i];
    const num = Number(m?.set_id);
    const setId = Number.isFinite(num) ? num : 0;
    let group = groups.get(setId);
    if (!group) {
      group = { setId, indices: [], area: 0 };
      groups.set(setId, group);
    }
    group.indices.push(i);
    const fallbackArea = m?.vertices || m?.radius !== undefined ? pieceArea(m) : 0;
    group.area += areaById.get(m?.piece_id) ?? fallbackArea;
  }

  const steps = [...groups.values()].sort((a, b) => a.setId - b.setId);
  return { steps, sheetArea };
}

export class ReplayController {
  /** @param {{onStart?: Function, onStep?: Function, onFinish?: Function}} handlers */
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.playing = false;
    this._token = 0;
    this._timer = 0;
    this._raf = 0;
  }

  get isPlaying() {
    return this.playing;
  }

  play(placements, problem) {
    this.stop(false);
    const { steps, sheetArea } = buildReplaySteps(placements, problem);
    const total = steps.length;
    if (!total || prefersReducedMotion()) {
      this.handlers.onFinish?.({ skipped: true, totalSets: total });
      return false;
    }

    const settleMs = Math.min(SETTLE_MAX_MS, Math.max(100, Math.floor(MAX_TOTAL_MS / (total + 1))));
    const budgetMs = Math.max(200, MAX_TOTAL_MS - settleMs);
    const stepMs = total === 1 ? DEFAULT_STEP_MS : Math.min(DEFAULT_STEP_MS, budgetMs / total);
    const animMs = Math.max(80, Math.min(220, Math.round(stepMs * 0.9)));

    const token = ++this._token;
    this.playing = true;
    this.handlers.onStart?.({ totalSets: total, stepMs, animMs });

    const startLoop = () => {
      if (token !== this._token) return;
      this._raf = 0;
      const t0 = performance.now();
      let shown = 0;
      let cumArea = 0;

      const tick = () => {
        if (token !== this._token) return;
        this._timer = 0;
        const now = performance.now();
        const target = Math.min(total, Math.floor((now - t0) / stepMs) + 1);
        const newIndices = [];
        while (shown < target) {
          const st = steps[shown++];
          cumArea += st.area;
          for (const idx of st.indices) newIndices.push(idx);
        }
        this.handlers.onStep?.({
          step: shown,
          totalSets: total,
          util: sheetArea > 0 ? cumArea / sheetArea : 0,
          newIndices,
          animMs,
        });

        if (shown >= total) {
          this._timer = setTimeout(() => {
            if (token !== this._token) return;
            this._timer = 0;
            this.playing = false;
            this.handlers.onFinish?.({ skipped: false, totalSets: total });
          }, settleMs);
          return;
        }

        const nextAt = t0 + shown * stepMs;
        this._timer = setTimeout(tick, Math.max(16, Math.round(nextAt - performance.now())));
      };

      tick();
    };

    if (typeof requestAnimationFrame === "function") {
      this._raf = requestAnimationFrame(startLoop);
    } else {
      this._timer = setTimeout(startLoop, 16);
    }
    return true;
  }

  skip() {
    if (!this.playing) return false;
    this.stop(true);
    return true;
  }

  stop(notifyFinish = true) {
    const wasPlaying = this.playing;
    this._token++;
    if (this._raf) {
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(this._raf);
      this._raf = 0;
    }
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = 0;
    }
    this.playing = false;
    if (wasPlaying && notifyFinish) {
      this.handlers.onFinish?.({ skipped: true });
    }
  }
}
