// Decoration only: a few animated "multiplayer" cursors drag ghost pieces across the fabric while a run streams.
// Original code, written for this page (idea from the swarm-cursors demo). It never reads or changes solver data.
// Moves with transform only, inside a pointer-less overlay, so it cannot shift the layout.

const COLORS = ["#e5484d", "#3e63dd", "#30a46c", "#f5a524", "#8e4ec6"];
const NAMES = ["An", "Bình", "Chi", "Dũng", "Hà"];
const ARROW = '<svg viewBox="0 0 16 20" width="16" height="20" aria-hidden="true"><path d="M1 1l13 8-6 1.4L5 17z" fill="currentColor" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>';

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const rnd = (a, b) => a + Math.random() * (b - a);

export function initCursors({ canvas, live, enabled }) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let overlay = null;
  let agents = [];
  let raf = 0;
  let last = 0;

  function build() {
    overlay = document.createElement("div");
    overlay.className = "swarm-layer";
    overlay.setAttribute("aria-hidden", "true");
    const phone = matchMedia("(max-width: 640px)").matches;
    const n = phone ? 3 : 5;
    agents = Array.from({ length: n }, (_, i) => {
      const el = document.createElement("div");
      el.className = "swarm-cursor";
      el.style.color = COLORS[i];
      el.innerHTML = `${ARROW}<span class="swarm-tag" style="background:${COLORS[i]}">${NAMES[i]}</span>`;
      const box = document.createElement("div");
      box.className = "swarm-piece";
      box.style.borderColor = COLORS[i];
      overlay.append(box, el);
      const a = { el, box, x: rnd(0.1, 0.9), y: rnd(0.2, 0.8), phase: "idle", t: 0, dur: 0, from: null, to: null, w: 0, h: 0 };
      next(a, i * 0.35);
      return a;
    });
    canvas.append(overlay);
  }

  // Phases: seek (glide to a piece) -> grab (short press) -> drag (carry the ghost box) -> drop -> seek …
  function next(a, delay = 0) {
    a.t = -delay;
    a.from = { x: a.x, y: a.y };
    if (a.phase === "idle" || a.phase === "drop") {
      a.phase = "seek";
      a.to = { x: rnd(0.08, 0.92), y: rnd(0.15, 0.85) };
      a.dur = rnd(0.9, 1.6);
    } else if (a.phase === "seek") {
      a.phase = "grab";
      a.to = { x: a.x, y: a.y };
      a.dur = 0.18;
      a.w = rnd(0.05, 0.12);
      a.h = a.w * rnd(1.2, 2.4);
    } else if (a.phase === "grab") {
      a.phase = "drag";
      a.to = { x: rnd(0.08, 0.92), y: rnd(0.15, 0.85) };
      a.dur = rnd(1.1, 2);
    } else {
      a.phase = "drop";
      a.to = { x: a.x, y: a.y };
      a.dur = 0.25;
    }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - (last || now)) / 1000);
    last = now;
    const W = overlay.clientWidth, H = overlay.clientHeight;
    for (const a of agents) {
      a.t += dt;
      if (a.t < 0) continue;
      const k = a.dur ? Math.min(1, a.t / a.dur) : 1;
      const e = ease(k);
      a.x = a.from.x + (a.to.x - a.from.x) * e;
      a.y = a.from.y + (a.to.y - a.from.y) * e;
      const scale = a.phase === "grab" ? 0.85 : 1;
      a.el.style.transform = `translate(${(a.x * W).toFixed(1)}px,${(a.y * H).toFixed(1)}px) scale(${scale})`;
      const carrying = a.phase === "grab" || a.phase === "drag";
      a.box.style.opacity = carrying ? "1" : "0";
      if (carrying) {
        a.box.style.width = `${(a.w * W).toFixed(1)}px`;
        a.box.style.height = `${(a.h * H).toFixed(1)}px`;
        a.box.style.transform = `translate(${(a.x * W).toFixed(1)}px,${(a.y * H).toFixed(1)}px)`;
      }
      if (k >= 1) next(a);
    }
  }

  function start() {
    if (overlay || reduce.matches || !enabled()) return;
    build();
    last = 0;
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    cancelAnimationFrame(raf);
    overlay?.remove();
    overlay = null;
    agents = [];
  }

  function sync() {
    const streaming = !live.hidden && live.dataset.stream === "1" && !document.hidden;
    if (streaming) start(); else stop();
  }

  new MutationObserver(sync).observe(live, { attributes: true, attributeFilter: ["hidden", "data-stream"] });
  document.addEventListener("visibilitychange", sync);
  reduce.addEventListener?.("change", sync);
  return { refresh: sync };
}
