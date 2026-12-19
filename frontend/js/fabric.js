// Exact-scale fabric view. The SVG viewBox is in millimetres and always keeps the fabric ratio L:W,
// so one uniform scale applies to both axes: no distortion. The fitted view shows the whole fabric: no cropping.

import { svgEl, polygonPoints, typeColor, setColor } from "./geometry.js";

const nf = new Intl.NumberFormat("vi-VN");
const nf3 = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 3, minimumFractionDigits: 3 });

const TICK_STEPS = [5, 10, 25, 50, 100, 250, 500, 1000, 2000];
const MAX_ZOOM = 40;

export class FabricView {
  /**
   * @param {HTMLElement} root  element with [data-ruler], [data-canvas], [data-scale] children
   * @param {{onViewChange?: Function, onPieceSelect?: Function, tooltip: HTMLElement}} opts
   */
  constructor(root, opts) {
    this.root = root;
    this.opts = opts;
    this.L = 6000;
    this.W = 1500;
    this.view = { x: 0, y: 0, w: this.L, h: this.W };
    this.highlightSet = null;
    this.data = null;

    this.canvas = root.querySelector("[data-canvas]");
    this.rulerEl = root.querySelector("[data-ruler]");
    this.scaleEl = root.querySelector("[data-scale]");

    this.svg = svgEl("svg", { preserveAspectRatio: "xMidYMid meet", role: "img", tabindex: "0" });
    this.defs = svgEl("defs");
    this.svg.appendChild(this.defs);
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
    this.#bindKeys();
    this.resizeObs = new ResizeObserver(() => this.#refreshScale());
    this.resizeObs.observe(this.canvas);
    this.setFabric(this.L, this.W);
  }

  setFabric(L, W) {
    this.L = L;
    this.W = W;
    this.canvas.style.aspectRatio = `${L} / ${W}`;
    for (const [k, v] of Object.entries({ width: L, height: W })) this.fabricRect.setAttribute(k, v);
    this.chalk.setAttribute("y2", W);
    this.gridG.replaceChildren();
    const step = 500;
    for (let x = step; x < L; x += step) {
      this.gridG.appendChild(svgEl("line", { x1: x, x2: x, y1: 0, y2: W, "vector-effect": "non-scaling-stroke", class: x % 1000 ? "minor" : "" }));
    }
    for (let y = step; y < W; y += step) {
      this.gridG.appendChild(svgEl("line", { x1: 0, x2: L, y1: y, y2: y, "vector-effect": "non-scaling-stroke", class: y % 1000 ? "minor" : "" }));
    }
    this.fit();
  }

  /** @param {{problem, placements, colorBy: "type"|"set", label: string}|null} data */
  render(data) {
    this.data = data;
    this.piecesG.replaceChildren();
    this.highlightSet = null;
    this.svg.classList.remove("has-highlight");
    if (!data) {
      this.svg.setAttribute("aria-label", `Tấm vải trống ${this.L} × ${this.W} mm`);
      return;
    }
    const { problem, placements, colorBy } = data;
    const typeIdx = new Map(problem.pieces.map((p, i) => [p.id, i]));
    const radius = new Map(problem.pieces.map((p) => [p.id, p.radius]));
    const frag = document.createDocumentFragment();
    for (const m of placements) {
      let el;
      if (m.vertices) {
        el = svgEl("polygon", { points: polygonPoints(m.vertices) });
      } else if (m.center) {
        el = svgEl("circle", { cx: m.center[0], cy: m.center[1], r: m.radius ?? radius.get(m.piece_id) ?? 0 });
      } else continue;
      const ti = typeIdx.get(m.piece_id) ?? 0;
      el.setAttribute("fill", colorBy === "set" ? setColor(m.set_id ?? 0) : typeColor(ti));
      el.setAttribute("vector-effect", "non-scaling-stroke");
      el.dataset.set = m.set_id;
      el.dataset.piece = m.piece_id;
      frag.appendChild(el);
    }
    this.piecesG.appendChild(frag);
    this.svg.setAttribute("aria-label", `${data.label}: ${placements.length} mảnh trên tấm vải ${this.L} × ${this.W} mm`);
  }

  recolor(colorBy) {
    if (!this.data) return;
    this.data.colorBy = colorBy;
    const typeIdx = new Map(this.data.problem.pieces.map((p, i) => [p.id, i]));
    for (const el of this.piecesG.children) {
      el.setAttribute("fill", colorBy === "set" ? setColor(+el.dataset.set) : typeColor(typeIdx.get(el.dataset.piece) ?? 0));
    }
  }

  setHighlight(setId) {
    this.highlightSet = setId;
    this.svg.classList.toggle("has-highlight", setId != null);
    for (const el of this.piecesG.children) el.classList.toggle("in-set", setId != null && el.dataset.set === String(setId));
  }

  /** Chalk line that sweeps the fabric while a run works. frac in 0..1, or null to hide. */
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

  pxPerMm() {
    const px = this.canvas.clientWidth;
    return px > 0 ? px / this.view.w : 0;
  }

  #refreshScale() {
    const ppm = this.pxPerMm();
    if (!ppm) return;
    this.#drawRuler(ppm);
    const fullPx = Math.round(this.L * ppm);
    const fullPy = Math.round(this.W * ppm);
    const bar = [100, 250, 500, 1000, 2000].find((mm) => mm * ppm >= 70) ?? 2000;
    const zoomTxt = this.zoom > 1.001 ? `, phóng ${nf.format(Math.round(this.zoom * 10) / 10)}×` : "";
    this.scaleEl.innerHTML =
      `<span class="scale-bar" style="width:${(bar * ppm).toFixed(1)}px"></span>` +
      `<span class="scale-len">${nf.format(bar)} mm</span>` +
      `<span class="scale-ppm">${nf3.format(ppm)} px/mm${zoomTxt}</span>` +
      `<span class="scale-size">Vải ${nf.format(this.L)} × ${nf.format(this.W)} mm, cả tấm ${nf.format(fullPx)} × ${nf.format(fullPy)} px</span>`;
  }

  #drawRuler(ppm) {
    const r = this.ruler;
    const width = this.canvas.clientWidth;
    r.setAttribute("viewBox", `0 0 ${width} 26`);
    r.setAttribute("preserveAspectRatio", "xMinYMin meet");
    const minor = TICK_STEPS.find((s) => s * ppm >= 7) ?? 2000;
    const major = TICK_STEPS.find((s) => s >= minor * 4 && s * ppm >= 64) ?? 2000;
    const start = Math.ceil(this.view.x / minor) * minor;
    const end = this.view.x + this.view.w;
    const parts = [];
    for (let t = start; t <= end + 1e-6; t += minor) {
      const x = (t - this.view.x) * ppm;
      const isMajor = Math.abs(t % major) < 1e-6;
      parts.push(`<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="26" y2="${isMajor ? 12 : 20}" class="${isMajor ? "maj" : ""}"/>`);
      if (isMajor && x > 2 && x < width - 30) parts.push(`<text x="${(x + 3).toFixed(1)}" y="11">${nf.format(t)}</text>`);
    }
    r.innerHTML = parts.join("");
  }

  #bindPointer() {
    const tip = this.opts.tooltip;
    let drag = null;
    this.svg.addEventListener("pointermove", (e) => {
      if (drag) {
        const ppm = this.pxPerMm();
        this.setView({ ...drag.view, x: drag.view.x - (e.clientX - drag.x) / ppm, y: drag.view.y - (e.clientY - drag.y) / ppm });
        drag.moved = drag.moved || Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 3;
        tip.hidden = true;
        return;
      }
      const t = e.target;
      if (t.dataset?.piece) {
        tip.innerHTML = `<strong>${escapeHtml(t.dataset.piece)}</strong><span>Bộ ${escapeHtml(t.dataset.set)}</span>`;
        tip.hidden = false;
        const pad = 14;
        const tw = tip.offsetWidth;
        const left = e.clientX + pad + tw > window.innerWidth ? e.clientX - pad - tw : e.clientX + pad;
        tip.style.transform = `translate(${left}px, ${e.clientY + pad}px)`;
      } else tip.hidden = true;
    });
    this.svg.addEventListener("pointerleave", () => (tip.hidden = true));
    this.svg.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, view: { ...this.view }, moved: false, target: e.target };
      if (this.zoom > 1.001) this.svg.setPointerCapture(e.pointerId);
    });
    this.svg.addEventListener("pointerup", (e) => {
      if (!drag) return;
      const { moved, target } = drag;
      drag = null;
      if (moved) return;
      const set = target.dataset?.set;
      this.opts.onPieceSelect?.(set != null && String(this.highlightSet) !== set ? set : null, this);
    });
    this.svg.addEventListener("pointercancel", () => (drag = null));
    this.svg.addEventListener(
      "wheel",
      (e) => {
        if (!e.ctrlKey && this.zoom <= 1.001) return; // let the page scroll
        e.preventDefault();
        const rect = this.svg.getBoundingClientRect();
        this.zoomBy(e.deltaY < 0 ? 1.25 : 0.8, (e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
      },
      { passive: false },
    );
  }

  #bindKeys() {
    this.svg.addEventListener("keydown", (e) => {
      const step = this.view.w * 0.1;
      const map = {
        "+": () => this.zoomBy(1.25), "=": () => this.zoomBy(1.25), "-": () => this.zoomBy(0.8), "0": () => this.fit(),
        ArrowLeft: () => this.setView({ ...this.view, x: this.view.x - step }),
        ArrowRight: () => this.setView({ ...this.view, x: this.view.x + step }),
        ArrowUp: () => this.setView({ ...this.view, y: this.view.y - step }),
        ArrowDown: () => this.setView({ ...this.view, y: this.view.y + step }),
        Escape: () => this.opts.onPieceSelect?.(null, this),
      };
      if (map[e.key]) {
        e.preventDefault();
        map[e.key]();
      }
    });
  }

  /** Standalone SVG at 1 px per mm (L × W px), colours resolved, for PNG export. */
  exportSvgString({ cloth = "#fbfbf8", stroke = "#1d2a33" } = {}) {
    const parts = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.L}" height="${this.W}" viewBox="0 0 ${this.L} ${this.W}">`,
      `<rect width="${this.L}" height="${this.W}" fill="${cloth}"/>`,
      `<g stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round">`,
    ];
    for (const el of this.piecesG.children) {
      const fill = el.getAttribute("fill");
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
