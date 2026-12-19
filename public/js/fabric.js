// Exact-scale fabric view. The SVG viewBox is in millimetres and keeps the L:W ratio locked.

import {
  svgEl,
  polygonPoints,
  typeColor,
  setColor,
  clonePlacement,
  translatePlacement,
} from "./geometry.js";

const nf = new Intl.NumberFormat("vi-VN");
const nf3 = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 3, minimumFractionDigits: 3 });

const TICK_STEPS = [5, 10, 25, 50, 100, 250, 500, 1000, 2000];
export const MAX_ZOOM = 40;

export class FabricView {
  /**
   * @param {HTMLElement} root  element with [data-ruler], [data-canvas], [data-scale] children
   * @param {{tooltip: HTMLElement, editable?: boolean, onViewChange?: Function, onPieceSelect?: Function, onPieceDrag?: Function, onPieceCommit?: Function, onInteract?: Function}} opts
   */
  constructor(root, opts) {
    this.root = root;
    this.opts = opts;
    this.editable = Boolean(opts.editable);
    this.L = 6000;
    this.W = 1500;
    this.view = { x: 0, y: 0, w: this.L, h: this.W };
    this.data = null;
    this.pieceEls = [];
    this.selectedIdx = null;

    this.root.classList.toggle("is-editable", this.editable);

    this.canvas = root.querySelector("[data-canvas]");
    this.rulerEl = root.querySelector("[data-ruler]");
    this.scaleEl = root.querySelector("[data-scale]");

    this.svg = svgEl("svg", { preserveAspectRatio: "xMidYMid meet", role: "img", tabindex: "0" });
    this.fabricRect = svgEl("rect", { class: "fabric-cloth", x: 0, y: 0 });
    this.gridG = svgEl("g", { class: "fabric-grid", "aria-hidden": "true" });
    this.piecesG = svgEl("g", { class: "fabric-pieces" });
    this.chalk = svgEl("line", { class: "chalk-line", y1: 0, "vector-effect": "non-scaling-stroke" });
    this.chalk.style.display = "none";
    this.svg.append(this.fabricRect, this.gridG, this.piecesG, this.chalk);
    this.canvas.appendChild(this.svg);

    this.ruler = svgEl("svg", { class: "ruler-svg", "aria-hidden": "true" });
    this.rulerEl.appendChild(this.ruler);

    this.#bindPointer();
    this.resizeObs = new ResizeObserver(() => this.#refreshScale());
    this.resizeObs.observe(this.canvas);
    this.setFabric(this.L, this.W);
  }

  setFabric(L, W) {
    this.L = L;
    this.W = W;
    this.canvas.style.aspectRatio = `${L} / ${W}`;
    this.fabricRect.setAttribute("width", L);
    this.fabricRect.setAttribute("height", W);
    this.chalk.setAttribute("y2", W);
    this.gridG.replaceChildren();
    const step = 500;
    for (let x = step; x < L; x += step) {
      this.gridG.appendChild(svgEl("line", {
        x1: x, x2: x, y1: 0, y2: W,
        "vector-effect": "non-scaling-stroke",
        class: x % 1000 ? "minor" : "",
      }));
    }
    for (let y = step; y < W; y += step) {
      this.gridG.appendChild(svgEl("line", {
        x1: 0, x2: L, y1: y, y2: y,
        "vector-effect": "non-scaling-stroke",
        class: y % 1000 ? "minor" : "",
      }));
    }
    this.fit();
  }

  /** @param {{problem, placements, colorBy: "type"|"set", label: string}|null} data */
  render(data) {
    this.data = data;
    this.root.classList.remove("is-replaying");
    this.piecesG.style.removeProperty("--replay-dur");
    this.piecesG.replaceChildren();
    this.pieceEls = [];
    this.selectedIdx = null;
    if (!data) {
      this.svg.setAttribute("aria-label", `Tấm vải trống ${this.L} × ${this.W} mm`);
      return;
    }
    const { problem, placements, colorBy } = data;
    const typeIdx = new Map(problem.pieces.map((p, i) => [p.id, i]));
    const radius = new Map(problem.pieces.map((p) => [p.id, p.radius]));
    const frag = document.createDocumentFragment();
    for (let i = 0; i < placements.length; i++) {
      const m = placements[i];
      let el = null;
      if (m.vertices) {
        el = svgEl("polygon", { points: polygonPoints(m.vertices) });
      } else if (m.center) {
        el = svgEl("circle", { cx: m.center[0], cy: m.center[1], r: m.radius ?? radius.get(m.piece_id) ?? 0 });
      }
      this.pieceEls.push(el);
      if (!el) continue;
      const ti = typeIdx.get(m.piece_id) ?? 0;
      el.setAttribute("fill", colorBy === "set" ? setColor(m.set_id ?? 0) : typeColor(ti));
      el.setAttribute("vector-effect", "non-scaling-stroke");
      el.dataset.idx = String(i);
      el.dataset.set = String(m.set_id ?? 0);
      el.dataset.piece = m.piece_id;
      frag.appendChild(el);
    }
    this.piecesG.appendChild(frag);
    this.svg.setAttribute("aria-label", `${data.label}: ${placements.length} mảnh trên tấm vải ${this.L} × ${this.W} mm`);
  }

  updatePiece(idx, placement) {
    const el = this.pieceEls[idx];
    if (!el || !placement) return;
    if (placement.vertices) {
      el.setAttribute("points", polygonPoints(placement.vertices));
    } else if (placement.center) {
      el.setAttribute("cx", placement.center[0]);
      el.setAttribute("cy", placement.center[1]);
    }
  }

  setInvalidIndices(indexSet) {
    for (let i = 0; i < this.pieceEls.length; i++) {
      const el = this.pieceEls[i];
      if (!el) continue;
      el.classList.toggle("is-invalid", Boolean(indexSet?.has(i)));
    }
  }

  setSelected(idx) {
    if (this.selectedIdx != null && this.pieceEls[this.selectedIdx]) {
      this.pieceEls[this.selectedIdx].classList.remove("is-selected");
    }
    this.selectedIdx = idx;
    if (idx != null && this.pieceEls[idx]) {
      this.pieceEls[idx].classList.add("is-selected");
    }
  }

  recolor(colorBy) {
    if (!this.data) return;
    this.data.colorBy = colorBy;
    const typeIdx = new Map(this.data.problem.pieces.map((p, i) => [p.id, i]));
    for (const el of this.pieceEls) {
      if (!el) continue;
      el.setAttribute("fill", colorBy === "set" ? setColor(+el.dataset.set) : typeColor(typeIdx.get(el.dataset.piece) ?? 0));
    }
  }

  beginReplay(animMs = 200) {
    this.piecesG.style.setProperty("--replay-dur", `${animMs}ms`);
    this.root.classList.add("is-replaying");
    for (const el of this.pieceEls) {
      if (!el) continue;
      el.classList.add("is-replay-hidden");
      el.classList.remove("is-replay-enter");
    }
  }

  revealReplayPieces(indices) {
    for (const idx of indices) {
      const el = this.pieceEls[idx];
      if (!el) continue;
      el.classList.remove("is-replay-hidden");
      el.classList.add("is-replay-enter");
    }
  }

  endReplay() {
    this.root.classList.remove("is-replaying");
    this.piecesG.style.removeProperty("--replay-dur");
    for (const el of this.pieceEls) {
      if (!el) continue;
      el.classList.remove("is-replay-hidden", "is-replay-enter");
    }
  }

  /** Chalk line sweeping across the sheet while a run works. frac in 0..1, or null to hide. */
  setProgress(frac) {
    if (frac == null) {
      this.chalk.style.display = "none";
      return;
    }
    const x = Math.max(0, Math.min(1, frac)) * this.L;
    this.chalk.setAttribute("x1", x);
    this.chalk.setAttribute("x2", x);
    this.chalk.style.display = "";
  }

  // ---- view: zoom and pan, ratio locked to L:W ----

  fit() {
    this.setView({ x: 0, y: 0, w: this.L, h: this.W });
  }

  get zoom() {
    return this.L / this.view.w;
  }

  setView(v, silent = false) {
    const w = Math.min(this.L, Math.max(this.L / MAX_ZOOM, v.w));
    const h = (w * this.W) / this.L;
    const x = Math.min(this.L - w, Math.max(0, v.x));
    const y = Math.min(this.W - h, Math.max(0, v.y));
    this.view = { x, y, w, h };
    this.svg.setAttribute("viewBox", `${x} ${y} ${w} ${h}`);
    this.root.classList.toggle("is-zoomed", w < this.L - 1e-6);
    this.#refreshScale();
    if (!silent) this.opts.onViewChange?.(this.view, this);
  }

  zoomBy(factor, cxFrac = 0.5, cyFrac = 0.5) {
    const v = this.view;
    const w = v.w / factor;
    const h = (w * this.W) / this.L;
    this.setView({ x: v.x + (v.w - w) * cxFrac, y: v.y + (v.h - h) * cyFrac, w, h });
  }

  setZoom(targetZoom, cxFrac = 0.5, cyFrac = 0.5) {
    const z = Math.min(MAX_ZOOM, Math.max(1, targetZoom));
    const v = this.view;
    const w = this.L / z;
    const h = (w * this.W) / this.L;
    this.setView({ x: v.x + (v.w - w) * cxFrac, y: v.y + (v.h - h) * cyFrac, w, h });
  }

  pxPerMm() {
    const px = this.canvas.clientWidth;
    return px > 0 ? px / this.view.w : 0;
  }

  #refreshScale() {
    const ppm = this.pxPerMm();
    if (!ppm) return;
    this.#drawRuler(ppm);
    const bar = [100, 250, 500, 1000, 2000].find((mm) => mm * ppm >= 64) ?? 2000;
    const zoomTxt = this.zoom > 1.001 ? ` · ${nf.format(Math.round(this.zoom * 10) / 10)}×` : "";
    this.scaleEl.innerHTML =
      `<span class="scale-bar" style="width:${(bar * ppm).toFixed(1)}px"></span>` +
      `<span class="scale-len">${nf.format(bar)} mm</span>` +
      `<span class="scale-ppm">${nf3.format(ppm)} px/mm${zoomTxt}</span>` +
      `<span class="scale-size">${nf.format(this.L)} × ${nf.format(this.W)} mm</span>`;
  }

  #drawRuler(ppm) {
    const r = this.ruler;
    const width = this.canvas.clientWidth;
    if (!width) return;
    r.setAttribute("viewBox", `0 0 ${width} 22`);
    r.setAttribute("preserveAspectRatio", "xMinYMin meet");
    const minor = TICK_STEPS.find((s) => s * ppm >= 7) ?? 2000;
    const major = TICK_STEPS.find((s) => s >= minor * 4 && s * ppm >= 64) ?? 2000;
    const start = Math.ceil(this.view.x / minor) * minor;
    const end = this.view.x + this.view.w;
    const parts = [];
    for (let t = start; t <= end + 1e-6; t += minor) {
      const x = (t - this.view.x) * ppm;
      const isMajor = Math.abs(t % major) < 1e-6;
      parts.push(`<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="22" y2="${isMajor ? 10 : 17}" class="${isMajor ? "maj" : ""}"/>`);
      if (isMajor && x > 2 && x < width - 30) {
        parts.push(`<text x="${(x + 3).toFixed(1)}" y="10">${nf.format(t)}</text>`);
      }
    }
    r.innerHTML = parts.join("");
  }

  #showTooltip(e, target) {
    const tip = this.opts.tooltip;
    if (!tip) return;
    if (!target.dataset?.piece) {
      tip.hidden = true;
      return;
    }
    const num = Number(target.dataset.idx) + 1;
    const bad = target.classList.contains("is-invalid");
    tip.innerHTML =
      `<strong>${escapeHtml(target.dataset.piece)}</strong>` +
      `<span>#${num} · Bộ ${escapeHtml(target.dataset.set)}${bad ? ' · <em class="tip-bad">Lỗi</em>' : ""}</span>`;
    tip.hidden = false;
    const pad = 12;
    const tw = tip.offsetWidth;
    const left = e.clientX + pad + tw > window.innerWidth ? e.clientX - pad - tw : e.clientX + pad;
    tip.style.transform = `translate(${left}px, ${e.clientY + pad}px)`;
  }

  #bindPointer() {
    const tip = this.opts.tooltip;
    let drag = null;

    this.svg.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      this.opts.onInteract?.(this);
      const idxAttr = e.target.dataset?.idx;
      if (this.editable && idxAttr != null && this.data?.placements?.[Number(idxAttr)]) {
        const idx = Number(idxAttr);
        const orig = clonePlacement(this.data.placements[idx]);
        drag = {
          kind: "piece",
          idx,
          startX: e.clientX,
          startY: e.clientY,
          orig,
          current: null,
          moved: false,
        };
        this.svg.setPointerCapture(e.pointerId);
        this.pieceEls[idx]?.classList.add("is-dragging");
        if (tip) tip.hidden = true;
        this.setSelected(idx);
        this.opts.onPieceSelect?.(idx, this);
        return;
      }
      drag = {
        kind: "pan",
        startX: e.clientX,
        startY: e.clientY,
        view: { ...this.view },
        moved: false,
      };
      this.svg.setPointerCapture(e.pointerId);
      this.root.classList.add("is-panning");
      if (tip) tip.hidden = true;
    });

    this.svg.addEventListener("pointermove", (e) => {
      if (drag?.kind === "piece") {
        const ppm = this.pxPerMm();
        if (!ppm) return;
        const dxPx = e.clientX - drag.startX;
        const dyPx = e.clientY - drag.startY;
        if (!drag.moved && Math.abs(dxPx) + Math.abs(dyPx) <= 2) return;
        drag.moved = true;
        drag.current = translatePlacement(drag.orig, dxPx / ppm, dyPx / ppm);
        this.updatePiece(drag.idx, drag.current);
        this.opts.onPieceDrag?.(drag.idx, drag.current, this);
        return;
      }
      if (drag?.kind === "pan") {
        const ppm = this.pxPerMm();
        if (!ppm) return;
        const dxPx = e.clientX - drag.startX;
        const dyPx = e.clientY - drag.startY;
        drag.moved = drag.moved || Math.abs(dxPx) + Math.abs(dyPx) > 3;
        this.setView({
          ...drag.view,
          x: drag.view.x - dxPx / ppm,
          y: drag.view.y - dyPx / ppm,
        });
        return;
      }
      this.#showTooltip(e, e.target);
    });

    const finishDrag = (cancelled) => {
      if (!drag) return;
      const cur = drag;
      drag = null;
      if (cur.kind === "piece") {
        this.pieceEls[cur.idx]?.classList.remove("is-dragging");
        if (cancelled) {
          this.updatePiece(cur.idx, cur.orig);
          this.opts.onPieceDrag?.(cur.idx, cur.orig, this);
        } else if (cur.moved && cur.current) {
          this.opts.onPieceCommit?.(cur.idx, cur.orig, cur.current, this);
        }
        return;
      }
      this.root.classList.remove("is-panning");
      if (!cancelled && !cur.moved && this.editable) {
        this.setSelected(null);
        this.opts.onPieceSelect?.(null, this);
      }
    };

    this.svg.addEventListener("pointerup", () => finishDrag(false));
    this.svg.addEventListener("pointercancel", () => finishDrag(true));
    this.svg.addEventListener("pointerleave", () => {
      if (tip) tip.hidden = true;
    });

    this.svg.addEventListener("dblclick", (e) => {
      if (e.target.dataset?.idx == null) this.fit();
    });

    this.svg.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.opts.onInteract?.(this);
        const rect = this.svg.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const dy = Math.max(-240, Math.min(240, e.deltaY));
        const factor = Math.exp(-dy * 0.0022);
        this.zoomBy(factor, (e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
      },
      { passive: false },
    );
  }

  /** Standalone SVG at 1 px per mm (L × W px), colours resolved, for PNG export. */
  exportSvgString({ cloth = "#fbfbf8", stroke = "#1d2a33" } = {}) {
    const parts = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.L}" height="${this.W}" viewBox="0 0 ${this.L} ${this.W}">`,
      `<rect width="${this.L}" height="${this.W}" fill="${cloth}"/>`,
      `<g stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round">`,
    ];
    for (const el of this.pieceEls) {
      if (!el) continue;
      const fill = el.classList.contains("is-invalid") ? "#dc2626" : el.getAttribute("fill");
      if (el.tagName === "polygon") parts.push(`<polygon points="${el.getAttribute("points")}" fill="${fill}"/>`);
      else parts.push(`<circle cx="${el.getAttribute("cx")}" cy="${el.getAttribute("cy")}" r="${el.getAttribute("r")}" fill="${fill}"/>`);
    }
    parts.push(`</g><rect width="${this.L}" height="${this.W}" fill="none" stroke="${stroke}" stroke-width="4"/></svg>`);
    return parts.join("");
  }
}

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Rasterise the exact-scale SVG into an L × W PNG blob. */
export function svgToPng(svgString, width, height) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svgString], { type: "image/svg+xml" }));
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = width;
      c.height = height;
      c.getContext("2d").drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error("Không tạo được PNG."))), "image/png");
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Không đọc được SVG để xuất PNG."));
    };
    img.src = url;
  });
}
