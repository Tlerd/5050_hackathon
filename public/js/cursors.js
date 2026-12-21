// "Làm màu" show: about ten fake multiplayer cursors fly in, grab components of the page, drag them around and put
// them back. Decoration only: it never touches the solver, and it only moves elements with a temporary CSS transform,
// so the layout (and the scroll size) cannot change. Everything is restored exactly when the show ends.
// Original code written for this page (idea from the swarm-cursors demo).

const COLORS = ["#e5484d", "#3e63dd", "#30a46c", "#f5a524", "#8e4ec6", "#0ea5a5", "#d6409f", "#6b7280", "#e8590c", "#2f9e44"];
const NAMES = ["An", "Bình", "Chi", "Dũng", "Hà", "Khoa", "Lan", "Minh", "Nga", "Phúc"];
const ARROW = '<svg viewBox="0 0 16 20" width="16" height="20" aria-hidden="true"><path d="M1 1l13 8-6 1.4L5 17z" fill="currentColor" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>';
// What the cursors may grab. Anything else on the page is left alone.
const GRAB = [".brand", ".fabric-badge", "#server-status", ".tabs button", "#run-btn", ".sidebar .btn", ".stage-title", ".kpi", ".tb-group", ".mat", ".sidebar .field", ".seg", ".stream-opt"].join(",");

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function initShow({ button, isBusy }) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let session = null;

  function candidates() {
    const vw = document.documentElement.clientWidth, vh = innerHeight;
    const list = [...document.querySelectorAll(GRAB)].filter((el) => {
      if (el.closest("[hidden], dialog, .settings-wrap, .show-ui")) return false;
      const r = el.getBoundingClientRect();
      return r.width > 14 && r.height > 10 && r.left >= 0 && r.top >= 0 && r.right <= vw && r.bottom <= vh && r.width * r.height < vw * vh * 0.45;
    });
    return list.filter((a) => !list.some((b) => b !== a && (a.contains(b) || b.contains(a)))); // no parent and child together
  }

  function makeCursor(i) {
    const el = document.createElement("div");
    el.className = "swarm-cursor";
    el.style.color = COLORS[i % COLORS.length];
    el.style.opacity = "0";
    el.innerHTML = `${ARROW}<span class="swarm-tag" style="background:${COLORS[i % COLORS.length]}">${NAMES[i % NAMES.length]}</span>`;
    return el;
  }

  function play() {
    if (session || reduce.matches || isBusy()) return;
    const vw = document.documentElement.clientWidth, vh = innerHeight;
    const pool = candidates().sort(() => Math.random() - 0.5);
    if (!pool.length) return;
    const layer = document.createElement("div");
    layer.className = "swarm-layer show-ui";
    layer.setAttribute("aria-hidden", "true");
    document.body.append(layer);

    const n = Math.min(10, pool.length);
    const agents = [];
    const grabbed = new Map(); // element -> saved inline style
    for (let i = 0; i < n; i++) {
      const target = pool[i];
      const r = target.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      // where the element can go: its rect must stay inside the visible area, so no scroll bars can appear
      const dxMin = -r.left + 4, dxMax = vw - r.right - 4, dyMin = -r.top + 4, dyMax = vh - r.bottom - 4;
      const dx = clamp(rnd(-0.35, 0.35) * vw, dxMin, dxMax), dy = clamp(rnd(-0.3, 0.3) * vh, dyMin, dyMax);
      const side = cx < vw / 2 ? -1 : 1;
      agents.push({
        el: makeCursor(i), target, cx, cy, dx, dy,
        delay: i * 0.28,
        from: { x: side > 0 ? vw + 20 : -20, y: clamp(cy + rnd(-160, 160), 20, vh - 20) },
        tilt: rnd(-4, 4),
        t: 0, done: false,
      });
      layer.append(agents[i].el);
      grabbed.set(target, { transform: target.style.transform, willChange: target.style.willChange, transition: target.style.transition, boxShadow: target.style.boxShadow, zIndex: target.style.zIndex });
    }
    for (const el of grabbed.keys()) { el.style.willChange = "transform"; el.style.transition = "none"; }

    // timeline of one agent (seconds): fly in, grab, drag out, hold, drag back, release, leave
    const T = { fly: 0.8, grab: 0.18, out: 1.2, hold: 0.35, back: 1.1, rel: 0.2, leave: 0.6 };
    const total = T.fly + T.grab + T.out + T.hold + T.back + T.rel + T.leave;
    const t0 = performance.now();
    let raf = 0;

    function pose(a, t) {
      let u = t, ox = 0, oy = 0, grab = 0, x, y, alpha = 1;
      const home = { x: a.cx, y: a.cy };
      if (u < T.fly) { const e = ease(u / T.fly); x = a.from.x + (home.x - a.from.x) * e; y = a.from.y + (home.y - a.from.y) * e; }
      else if ((u -= T.fly) < T.grab) { x = home.x; y = home.y; grab = u / T.grab; }
      else if ((u -= T.grab) < T.out) { const e = ease(u / T.out); ox = a.dx * e; oy = a.dy * e; grab = 1; }
      else if ((u -= T.out) < T.hold) { ox = a.dx; oy = a.dy; grab = 1; }
      else if ((u -= T.hold) < T.back) { const e = ease(u / T.back); ox = a.dx * (1 - e); oy = a.dy * (1 - e); grab = 1; }
      else if ((u -= T.back) < T.rel) { grab = 1 - u / T.rel; }
      else { u -= T.rel; const e = ease(Math.min(1, u / T.leave)); x = home.x + (a.from.x - home.x) * e; y = home.y + (a.from.y - home.y) * e; alpha = 1 - e; }
      if (x === undefined) { x = home.x + ox; y = home.y + oy; }
      return { x, y, ox, oy, grab, alpha };
    }

    function frame(now) {
      const elapsed = (now - t0) / 1000;
      let alive = false;
      for (const a of agents) {
        const t = elapsed - a.delay;
        if (t < 0) { alive = true; continue; }
        if (t >= total) {
          if (!a.done) { a.done = true; a.el.style.opacity = "0"; a.target.style.transform = grabbed.get(a.target).transform; a.target.style.boxShadow = grabbed.get(a.target).boxShadow; }
          continue;
        }
        alive = true;
        const p = pose(a, t);
        a.el.style.opacity = String(p.alpha);
        a.el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) scale(${(1 - 0.15 * p.grab).toFixed(2)})`;
        if (p.grab > 0) {
          const moving = Math.min(1, (Math.abs(p.ox) + Math.abs(p.oy)) / 30);
          a.target.style.transform = `${grabbed.get(a.target).transform} translate(${p.ox.toFixed(1)}px,${p.oy.toFixed(1)}px) rotate(${(a.tilt * moving).toFixed(2)}deg)`;
          a.target.style.boxShadow = `0 ${(10 * p.grab).toFixed(0)}px ${(24 * p.grab).toFixed(0)}px rgba(0,0,0,${(0.28 * p.grab).toFixed(2)})`;
        }
      }
      if (alive) raf = requestAnimationFrame(frame); else finish();
    }

    function finish() {
      cancelAnimationFrame(raf);
      for (const [el, s] of grabbed) {
        el.style.transform = s.transform; el.style.willChange = s.willChange; el.style.transition = s.transition;
        el.style.boxShadow = s.boxShadow; el.style.zIndex = s.zIndex;
      }
      layer.remove();
      session = null;
      button.dataset.playing = "0";
      button.querySelector("span").textContent = "Phát";
    }

    session = { stop: finish };
    button.dataset.playing = "1";
    button.querySelector("span").textContent = "Dừng";
    raf = requestAnimationFrame(frame);
  }

  button.addEventListener("click", () => (session ? session.stop() : play()));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && session) session.stop(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && session) session.stop(); });
  addEventListener("resize", () => { if (session) session.stop(); });
  return { stop: () => session?.stop(), playing: () => Boolean(session) };
}
