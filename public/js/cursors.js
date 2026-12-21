// Decoration only ("Làm màu" mode): when a stream frame adds or moves pieces, a fake multiplayer cursor flies in from the
// side, grabs a copy of the piece and drags it onto its real place. The real piece stays hidden until the drop.
// Original code written for this page (idea from the swarm-cursors demo). It never changes solver data.
// Moves with transform only, inside a pointer-less overlay, so it cannot shift the layout.

const COLORS = ["#e5484d", "#3e63dd", "#30a46c", "#f5a524", "#8e4ec6"];
const NAMES = ["An", "Bình", "Chi", "Dũng", "Hà"];
const ARROW = '<svg viewBox="0 0 16 20" width="16" height="20" aria-hidden="true"><path d="M1 1l13 8-6 1.4L5 17z" fill="currentColor" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>';
const SVGNS = "http://www.w3.org/2000/svg";
const MAX_QUEUE = 8; // pieces beyond this just appear normally
const SAFETY_MS = 3500; // a hidden piece is always shown again after this long

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function initCursors({ canvas, live, enabled }) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let overlay = null;
  let agents = [];
  let queue = [];
  let raf = 0;
  let last = 0;

  function reveal(job) {
    if (!job || job.done) return;
    job.done = true;
    clearTimeout(job.safety);
    job.el.style.visibility = "";
    job.ghost?.remove();
  }

  function build() {
    overlay = document.createElement("div");
    overlay.className = "swarm-layer";
    overlay.setAttribute("aria-hidden", "true");
    const n = matchMedia("(max-width: 640px)").matches ? 2 : 4;
    agents = Array.from({ length: n }, (_, i) => {
      const el = document.createElement("div");
      el.className = "swarm-cursor";
      el.style.color = COLORS[i];
      el.style.opacity = "0";
      el.innerHTML = `${ARROW}<span class="swarm-tag" style="background:${COLORS[i]}">${NAMES[i]}</span>`;
      overlay.append(el);
      return { el, x: -0.1, y: 0.5, job: null, phase: "idle", t: 0, dur: 0, from: null, to: null };
    });
    canvas.append(overlay);
  }

  function ghostFor(el, bw, bh) {
    const bb = el.getBBox();
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("class", "swarm-piece");
    svg.setAttribute("viewBox", `${bb.x} ${bb.y} ${bb.width || 1} ${bb.height || 1}`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.style.width = `${bw}px`;
    svg.style.height = `${bh}px`;
    const c = el.cloneNode(false);
    c.removeAttribute("class");
    c.setAttribute("fill-opacity", "0.9");
    c.setAttribute("stroke", "#1b2a33");
    c.setAttribute("stroke-width", "1.5");
    svg.append(c);
    return svg;
  }

  // One job = one piece. Phases: fly (edge -> pickup spot) -> grab -> drag (pickup -> real place) -> drop -> leave.
  function begin(a, job) {
    const W = overlay.clientWidth, H = overlay.clientHeight;
    const o = overlay.getBoundingClientRect();
    const r = job.el.getBoundingClientRect();
    const bw = Math.max(6, r.width), bh = Math.max(6, r.height);
    const fx = clamp((r.left - o.left + r.width / 2) / W, 0.02, 0.98);
    const fy = clamp((r.top - o.top + r.height / 2) / H, 0.05, 0.95);
    const side = fx < 0.5 ? 1 : -1; // pick the piece up on the side with more room
    job.final = { x: fx, y: fy };
    job.start = { x: clamp(fx + side * rnd(0.12, 0.2), 0.04, 0.96), y: clamp(fy + rnd(-0.35, 0.35), 0.08, 0.92) };
    job.ghost = ghostFor(job.el, bw, bh);
    job.ghost.style.opacity = "0";
    overlay.insertBefore(job.ghost, overlay.firstChild);
    job.el.style.visibility = "hidden";
    job.safety = setTimeout(() => reveal(job), SAFETY_MS);
    a.job = job;
    a.phase = "fly";
    a.t = 0;
    a.dur = rnd(0.5, 0.8);
    a.from = { x: a.x, y: a.y };
    a.to = job.start;
    if (a.x < 0 || a.x > 1) a.from = { x: side > 0 ? 1.06 : -0.06, y: job.start.y };
  }

  function advance(a) {
    const job = a.job;
    a.t = 0;
    a.from = { x: a.x, y: a.y };
    if (a.phase === "fly") {
      a.phase = "grab";
      a.to = { x: a.x, y: a.y };
      a.dur = 0.15;
    } else if (a.phase === "grab") {
      a.phase = "drag";
      a.to = job.final;
      a.dur = rnd(0.7, 1.1);
    } else if (a.phase === "drag") {
      a.phase = "drop";
      a.to = job.final;
      a.dur = 0.15;
      reveal(job);
      job.el.classList.remove("is-moving");
      void job.el.getBoundingClientRect();
      job.el.classList.add("is-moving");
    } else {
      a.job = null;
      if (queue.length) { begin(a, queue.shift()); return; }
      a.phase = "leave";
      a.to = { x: a.x < 0.5 ? -0.08 : 1.08, y: a.y };
      a.dur = 0.5;
    }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - (last || now)) / 1000);
    last = now;
    const W = overlay.clientWidth, H = overlay.clientHeight;
    for (const a of agents) {
      if (a.phase === "idle" || a.phase === "gone") {
        if (queue.length) begin(a, queue.shift());
        continue;
      }
      a.t += dt;
      const k = a.dur ? Math.min(1, a.t / a.dur) : 1;
      const e = ease(k);
      a.x = a.from.x + (a.to.x - a.from.x) * e;
      a.y = a.from.y + (a.to.y - a.from.y) * e;
      const px = (a.x * W).toFixed(1), py = (a.y * H).toFixed(1);
      a.el.style.opacity = a.phase === "leave" && k > 0.6 ? "0" : "1";
      a.el.style.transform = `translate(${px}px,${py}px) scale(${a.phase === "grab" ? 0.85 : 1})`;
      const job = a.job;
      if (job && !job.done && (a.phase === "grab" || a.phase === "drag")) {
        job.ghost.style.opacity = "1";
        job.ghost.style.transform = `translate(${px}px,${py}px) translate(-50%,-50%)`;
      }
      if (k >= 1) {
        if (a.phase === "leave") { a.phase = "gone"; a.el.style.opacity = "0"; } else advance(a);
      }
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
    for (const a of agents) reveal(a.job);
    for (const job of queue) reveal(job);
    queue = [];
    overlay?.remove();
    overlay = null;
    agents = [];
  }

  function sync() {
    const streaming = !live.hidden && live.dataset.stream === "1" && !document.hidden;
    if (streaming) start(); else stop();
  }

  // els: SVG elements of pieces that a stream frame just added or moved. A few are animated, the rest appear as usual.
  function pieces(els) {
    if (!overlay || !els?.length) return;
    const room = MAX_QUEUE - queue.length;
    if (room <= 0) return;
    const pick = els.length <= room ? els : els.slice().sort(() => Math.random() - 0.5).slice(0, room);
    for (const el of pick) {
      if (!el?.isConnected || el.style.visibility === "hidden") continue;
      queue.push({ el, done: false });
    }
  }

  new MutationObserver(sync).observe(live, { attributes: true, attributeFilter: ["hidden", "data-stream"] });
  document.addEventListener("visibilitychange", sync);
  reduce.addEventListener?.("change", sync);
  return { refresh: sync, pieces };
}
