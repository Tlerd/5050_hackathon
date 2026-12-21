// "Làm màu" intro: the page starts blank with a Play button. Play runs one short show: about ten fake multiplayer
// cursors fly in, grab the page's components one by one and drag them into place until the app is assembled.
// Then the app stays and works as usual. The show plays again only after the user leaves "Làm màu" and comes back.
// Decoration only: it never touches the solver, and it moves elements with a temporary CSS transform and opacity, so the
// layout cannot change. Everything is restored exactly when the show ends.
// Original code written for this page (idea from the swarm-cursors demo).

const COLORS = ["#e5484d", "#3e63dd", "#30a46c", "#f5a524", "#8e4ec6", "#0ea5a5", "#d6409f", "#6b7280", "#e8590c", "#2f9e44"];
const NAMES = ["An", "Bình", "Chi", "Dũng", "Hà", "Khoa", "Lan", "Minh", "Nga", "Phúc"];
const ARROW = '<svg viewBox="0 0 16 20" width="16" height="20" aria-hidden="true"><path d="M1 1l13 8-6 1.4L5 17z" fill="currentColor" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>';
// What the cursors may grab. Everything else is simply there when the cover goes away.
const GRAB = [".brand", ".fabric-badge", "#server-status", ".tabs button", "#run-btn", ".sidebar .btn", ".stage-title", ".kpi", ".tb-group", ".mat", ".sidebar .field", ".seg", ".stream-opt"].join(",");
const MAX_ITEMS = 30;
const T = { fly: 0.5, grab: 0.12, drag: 0.75, rel: 0.1, leave: 0.5 };
const ITEM = T.fly + T.grab + T.drag + T.rel;

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function initShow({ cover, button, onChange = () => {} }) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let session = null;

  function candidates() {
    const vw = document.documentElement.clientWidth, vh = innerHeight;
    const list = [...document.querySelectorAll(GRAB)].filter((el) => {
      if (el.closest("[hidden], dialog, .settings-wrap, .show-ui")) return false;
      const r = el.getBoundingClientRect();
      return r.width > 14 && r.height > 10 && r.left >= 0 && r.top >= 0 && r.right <= vw && r.bottom <= vh && r.width * r.height < vw * vh * 0.5;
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
    if (session || reduce.matches) return;
    const vw = document.documentElement.clientWidth, vh = innerHeight;
    const pool = candidates().sort(() => Math.random() - 0.5).slice(0, MAX_ITEMS);
    const nAgents = Math.max(1, Math.min(10, pool.length));
    const layer = document.createElement("div");
    layer.className = "swarm-layer show-ui is-blocking"; // blocks clicks while the show plays
    layer.setAttribute("aria-hidden", "true");
    document.body.append(layer);

    const saved = new Map(); // element -> inline styles to restore
    const agents = Array.from({ length: nAgents }, (_, i) => ({ el: makeCursor(i), items: [], delay: i * 0.22, side: i % 2 ? 1 : -1 }));
    pool.forEach((el, k) => {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      // the element starts away from home but its rect stays inside the visible area, so no scroll bars can appear
      const dx = clamp((Math.random() < 0.5 ? -1 : 1) * rnd(0.12, 0.35) * vw, -r.left + 4, vw - r.right - 4);
      const dy = clamp((Math.random() < 0.5 ? -1 : 1) * rnd(0.1, 0.3) * vh, -r.top + 4, vh - r.bottom - 4);
      agents[k % nAgents].items.push({ el, cx, cy, dx, dy, tilt: rnd(-5, 5), shown: false });
      saved.set(el, { transform: el.style.transform, opacity: el.style.opacity, willChange: el.style.willChange, transition: el.style.transition, boxShadow: el.style.boxShadow });
      el.style.opacity = "0";
      el.style.willChange = "transform";
      el.style.transition = "none";
    });
    for (const a of agents) layer.append(a.el);
    cover.hidden = true; // the page is already prepared (components hidden), so nothing flashes
    state = "playing";
    onChange();

    const t0 = performance.now();
    let raf = 0;

    function frame(now) {
      const elapsed = (now - t0) / 1000;
      let alive = false;
      for (const a of agents) {
        const t = elapsed - a.delay;
        const total = a.items.length * ITEM + T.leave;
        if (t < 0) { alive = true; continue; }
        if (t >= total) { a.el.style.opacity = "0"; continue; }
        alive = true;
        const k = Math.min(a.items.length - 1, Math.floor(t / ITEM));
        let u = t - k * ITEM;
        let x, y, grab = 0, alpha = 1;
        if (t >= a.items.length * ITEM) {
          const last = a.items[a.items.length - 1];
          const e = ease((t - a.items.length * ITEM) / T.leave);
          x = last.cx + (a.side * (vw / 2 + 40) - 0) * e * 0.9; y = last.cy; alpha = 1 - e;
        } else {
          const it = a.items[k];
          const prev = k ? a.items[k - 1] : { cx: a.side > 0 ? vw + 30 : -30, cy: clamp(it.cy + rnd(-1, 1) * 0, 20, vh - 20) };
          const sx = it.cx + it.dx, sy = it.cy + it.dy;
          if (u < T.fly) { const e = ease(u / T.fly); x = prev.cx + (sx - prev.cx) * e; y = prev.cy + (sy - prev.cy) * e; }
          else if ((u -= T.fly) < T.grab) { x = sx; y = sy; grab = u / T.grab; show(it, 1, sx, sy); }
          else if ((u -= T.grab) < T.drag) { const e = ease(u / T.drag); x = sx + (it.cx - sx) * e; y = sy + (it.cy - sy) * e; grab = 1; show(it, 1 - e, x, y); }
          else { u -= T.drag; x = it.cx; y = it.cy; grab = 1 - Math.min(1, u / T.rel); drop(it); }
        }
        a.el.style.opacity = String(alpha);
        a.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${(1 - 0.15 * grab).toFixed(2)})`;
      }
      if (alive) raf = requestAnimationFrame(frame); else finish();
    }

    // while carried, the component is drawn at (offset of cursor from home) with a small tilt and a lifted shadow
    function show(it, k, x, y) {
      it.shown = true;
      const s = saved.get(it.el);
      it.el.style.opacity = s.opacity || "1";
      it.el.style.transform = `${s.transform} translate(${(x - it.cx).toFixed(1)}px,${(y - it.cy).toFixed(1)}px) rotate(${(it.tilt * k).toFixed(2)}deg)`;
      it.el.style.boxShadow = `0 ${(10 * k + 2).toFixed(0)}px ${(24 * k + 4).toFixed(0)}px rgba(0,0,0,${(0.28 * k).toFixed(2)})`;
    }
    function drop(it) {
      const s = saved.get(it.el);
      it.el.style.opacity = s.opacity;
      it.el.style.transform = s.transform;
      it.el.style.boxShadow = s.boxShadow;
    }

    function finish() {
      cancelAnimationFrame(raf);
      for (const [el, s] of saved) {
        el.style.transform = s.transform; el.style.opacity = s.opacity; el.style.willChange = s.willChange;
        el.style.transition = s.transition; el.style.boxShadow = s.boxShadow;
      }
      layer.remove();
      cover.hidden = true;
      session = null;
      state = "done";
      onChange();
    }

    session = { stop: finish };
    raf = requestAnimationFrame(frame);
  }

  let state = "off"; // off | armed | playing | done
  // "Làm màu" picked: blank page with the Play button. (Reduced motion: no cover, no show, the page stays as it is.)
  function arm() {
    session?.stop();
    if (reduce.matches) { cover.hidden = true; state = "done"; onChange(); return; }
    cover.hidden = false;
    state = "armed";
    onChange();
    button.focus({ preventScroll: true });
  }
  // back to "Demo": everything restored and the cover gone.
  function reset() {
    session?.stop();
    cover.hidden = true;
    state = "off";
    onChange();
  }

  button.addEventListener("click", play);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && session) session.stop(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && session) session.stop(); });
  addEventListener("resize", () => { if (session) session.stop(); });
  return { arm, reset, state: () => state };
}
