// "Làm màu" intro: the page starts blank with a Play button. Play runs one short show: about ten fake multiplayer
// cursors grab the page's components one by one, from top to bottom, each from outside the screen edge, and drag them
// into their slots until the whole app is assembled. Then the app stays and works as usual. The show plays again only
// after the user leaves "Làm màu" and comes back.
// Decoration only: it never touches the solver. Components move with a temporary CSS transform and opacity, so the layout
// (and the scroll size) cannot change. Everything is restored exactly when the show ends.
// Original code written for this page (idea from the swarm-cursors demo).

const COLORS = ["#e5484d", "#3e63dd", "#30a46c", "#f5a524", "#8e4ec6", "#0ea5a5", "#d6409f", "#6b7280", "#e8590c", "#2f9e44"];
const NAMES = ["An", "Bình", "Chi", "Dũng", "Hà", "Khoa", "Lan", "Minh", "Nga", "Phúc"];
const ARROW = '<svg viewBox="0 0 16 20" width="16" height="20" aria-hidden="true"><path d="M1 1l13 8-6 1.4L5 17z" fill="currentColor" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>';
// The components. Items may nest: a parent arrives first and brings its plain content; nested items arrive after it.
const ITEMS = [".brand", ".fabric-badge", "#server-status", ".sidebar", ".run-config", ".stream-bar", ".input-box", ".run-dock", "#run-btn", "#run-all-btn", ".sheet-card", ".toolbar", ".mats", ".lower-card", ".lower-head", ".lower-panel"].join(",");
const GAP = 0.12; // seconds between the starts of two items in reading order

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function initShow({ cover, button, onChange = () => {} }) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let session = null;
  let state = "off"; // off | armed | playing | done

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
    const docEl = document.documentElement;
    const vw = docEl.clientWidth, vh = innerHeight;
    const startScroll = scrollY;

    // 1. collect the visible components, in reading order (top to bottom, parents before children)
    const els = [...document.querySelectorAll(ITEMS)].filter((el) => {
      if (el.closest("[hidden], dialog, .settings-wrap, .show-ui")) return false;
      const r = el.getBoundingClientRect();
      return r.width > 8 && r.height > 8;
    });
    const depth = (el) => els.filter((p) => p !== el && p.contains(el)).length;
    const items = els.map((el) => {
      const r = el.getBoundingClientRect();
      return { el, left: r.left, top: r.top + scrollY, w: r.width, h: r.height, depth: depth(el), parent: null, start: 0, end: 0 };
    }).sort((a, b) => a.top - b.top || a.depth - b.depth);
    for (const it of items) it.parent = items.filter((p) => p !== it && p.el.contains(it.el)).sort((a, b) => b.depth - a.depth)[0] ?? null;
    if (!items.length) { cover.hidden = true; state = "done"; onChange(); return; }

    // 2. where each component starts: outside the left or right screen edge, poking in a little so the cursor can grab it
    for (const it of items) {
      const fromLeft = it.left + it.w / 2 < vw / 2;
      const poke = Math.min(70, it.w * 0.5);
      it.dx = fromLeft ? poke - (it.left + it.w) : vw - poke - it.left;
      it.grab = { x: fromLeft ? it.w - poke / 2 : poke / 2, y: Math.min(it.h / 2, 110) }; // grab point inside the component
      it.tilt = rnd(-5, 5);
    }

    // 3. timetable: each item goes to the agent that is free first, never before its parent has arrived
    const nAgents = Math.max(1, Math.min(10, items.length));
    const agents = Array.from({ length: nAgents }, (_, i) => ({ el: makeCursor(i), free: 0, pos: null, side: i % 2 ? 1 : -1, idx: i }));
    items.forEach((it, k) => {
      const a = agents.reduce((best, c) => (c.free < best.free ? c : best), agents[0]);
      const begin = Math.max(k * GAP, a.free, it.parent ? it.parent.end : 0);
      const grabX = it.left + it.dx + it.grab.x, grabY = it.top + it.grab.y;
      const prev = a.pos ?? { x: a.side > 0 ? vw + 30 : -30, y: clamp(grabY, scrollY + 30, scrollY + vh - 30) };
      const dist = Math.hypot(grabX - prev.x, grabY - prev.y);
      it.agent = a;
      it.from = prev;
      it.grabAt = { x: grabX, y: grabY };
      it.tFly = 0.4 + Math.min(0.5, dist / 3000);
      it.tDrag = 0.55 + Math.min(0.5, Math.abs(it.dx) / 2500);
      it.start = begin;
      it.end = begin + it.tFly + 0.12 + it.tDrag + 0.1;
      a.free = it.end;
      a.pos = { x: it.left + it.grab.x, y: grabY };
    });
    const lastEnd = Math.max(...items.map((i) => i.end));
    const tScroll = lastEnd + 0.4, tAll = tScroll + 0.6;

    // 4. prepare: hide every component, block input, stop sideways overflow from the off-screen starts
    const saved = new Map(items.map((it) => [it.el, { transform: it.el.style.transform, opacity: it.el.style.opacity, willChange: it.el.style.willChange, transition: it.el.style.transition, boxShadow: it.el.style.boxShadow }]));
    for (const it of items) { it.el.style.opacity = "0"; it.el.style.willChange = "transform"; it.el.style.transition = "none"; }
    const savedOverflow = docEl.style.overflowX;
    docEl.style.overflowX = CSS.supports("overflow-x", "clip") ? "clip" : "hidden"; // no sideways scrolling from the off-screen starts
    const layer = document.createElement("div"); // cursors, in page coordinates
    layer.className = "swarm-layer show-ui";
    layer.style.height = `${docEl.scrollHeight}px`;
    layer.setAttribute("aria-hidden", "true");
    for (const a of agents) layer.append(a.el);
    const blocker = document.createElement("div"); // swallows clicks while the show plays
    blocker.className = "show-blocker show-ui";
    document.body.append(layer, blocker);
    const stopInput = (e) => e.preventDefault();
    addEventListener("wheel", stopInput, { passive: false });
    addEventListener("touchmove", stopInput, { passive: false });
    document.body.classList.add("is-assembling");
    cover.hidden = true; // the page is already prepared (components hidden), so nothing flashes

    const t0 = performance.now();
    let raf = 0;
    let scrollNow = startScroll;

    function frame(now) {
      const t = (now - t0) / 1000;
      // camera: follow the newest item that has started and is not yet finished
      let lead = items[0];
      for (const it of items) if (it.start <= t) lead = it;
      const maxScroll = Math.max(0, docEl.scrollHeight - vh);
      const target = t < tScroll ? clamp(lead.top + lead.grab.y - vh * 0.35, 0, maxScroll) : startScroll;
      scrollNow += (target - scrollNow) * Math.min(1, 0.14 + (t >= tScroll ? 0.1 : 0));
      scrollTo(0, scrollNow);

      for (const it of items) {
        const s = saved.get(it.el);
        const u = t - it.start;
        if (u < 0) continue;
        const a = it.agent;
        let ox = 0, k = 0, cx, cy;
        if (u < it.tFly) { const e = ease(u / it.tFly); cx = it.from.x + (it.grabAt.x - it.from.x) * e; cy = it.from.y + (it.grabAt.y - it.from.y) * e; }
        else if (u < it.tFly + 0.12) { cx = it.grabAt.x; cy = it.grabAt.y; ox = it.dx; k = 1; }
        else if (u < it.tFly + 0.12 + it.tDrag) { const e = ease((u - it.tFly - 0.12) / it.tDrag); ox = it.dx * (1 - e); cx = it.left + ox + it.grab.x; cy = it.grabAt.y; k = 1 - 0.3 * e; }
        else { ox = 0; cx = it.left + it.grab.x; cy = it.grabAt.y; k = 0; }
        a.el.style.opacity = "1";
        a.el.style.transform = `translate(${cx.toFixed(1)}px,${cy.toFixed(1)}px) scale(${(k > 0 ? 0.88 : 1).toFixed(2)})`;
        if (u >= it.tFly) {
          const lift = u < it.tFly + 0.12 + it.tDrag ? k : 0;
          it.el.style.opacity = s.opacity || "1";
          it.el.style.transform = lift ? `${s.transform} translate(${ox.toFixed(1)}px,0) rotate(${(it.tilt * Math.min(1, Math.abs(ox) / 60)).toFixed(2)}deg)` : s.transform;
          it.el.style.boxShadow = lift ? `0 ${(10 * lift).toFixed(0)}px ${(26 * lift).toFixed(0)}px rgba(0,0,0,${(0.3 * lift).toFixed(2)})` : s.boxShadow;
        }
      }
      for (const a of agents) if (a.free && t > a.free + 0.05) a.el.style.opacity = String(Math.max(0, 1 - (t - a.free - 0.05) / 0.3));
      if (t < tAll) raf = requestAnimationFrame(frame); else finish();
    }

    function finish() {
      cancelAnimationFrame(raf);
      for (const [el, s] of saved) {
        el.style.transform = s.transform; el.style.opacity = s.opacity; el.style.willChange = s.willChange;
        el.style.transition = s.transition; el.style.boxShadow = s.boxShadow;
      }
      docEl.style.overflowX = savedOverflow;
      removeEventListener("wheel", stopInput);
      removeEventListener("touchmove", stopInput);
      layer.remove();
      blocker.remove();
      document.body.classList.remove("is-assembling");
      scrollTo(0, startScroll);
      cover.hidden = true;
      session = null;
      state = "done";
      onChange();
    }

    session = { stop: finish };
    state = "playing";
    onChange();
    raf = requestAnimationFrame(frame);
  }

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
