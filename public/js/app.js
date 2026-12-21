// Bàn cắt: compact demo UI. API contract in public/js/api.js stays unchanged.

import { api, ApiError } from "./api.js";
import {
  validateProblem,
  problemStats,
  pieceArea,
  pieceThumbnail,
  typeColor,
  hashText,
  clonePlacements,
  rotatePlacement,
  checkLayoutViolations,
} from "./geometry.js";
import { toBtcLayout, jitterPlacements, btcCheck } from "./btc.js";
import { HistoryStack } from "./history.js";
import { FabricView, MAX_ZOOM, escapeHtml, svgToPng } from "./fabric.js";
import { ReplayController } from "./replay.js";
import { initShow } from "./cursors.js";

const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat("vi-VN");
const nf1 = new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf3 = new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const POLL_MS = 500;
const RETRY_MS = 3000;
const MAX_LIST = 2000;
const IO_MAX_CHARS = 300000;
const ACTIVE = new Set(["queued", "running"]);
let selectPending = false; // a picked dataset is still loading: S.input is the old one
const LOG_MAX_ZOOM = Math.log(MAX_ZOOM);

const S = {
  config: null,
  ladder: [],
  lang: null,
  mode: null,
  timeLimit: null,
  datasets: [],
  input: null,
  inputs: new Map(),
  jobs: new Map(),
  focusA: null,
  focusB: null,
  split: false,
  colorBy: "type",
  online: false,

  // Client-side edit state for focusA only (never sent to server).
  workingJobId: null,
  workingPlacements: [],
  selectedIdx: null,
  violations: null,
  btcJitter: true,
  btcViolations: [],
  history: new HistoryStack(200),
};

// ---------------------------------------------------------------- storage & helpers

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

let toastTimer;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2800);
}

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const langOf = (id) => S.config?.languages.find((l) => l.id === id);
const modeOf = (langId, modeId) => langOf(langId)?.modes.find((m) => m.id === modeId);
const rungNo = (modeId) => S.ladder.findIndex((r) => r.id === modeId) + 2;
const jobsForInput = (key) => [...S.jobs.values()].filter((j) => j.inputKey === key);
const zoomToSlider = (z) => Math.round((Math.log(Math.max(1, Math.min(MAX_ZOOM, z))) / LOG_MAX_ZOOM) * 1000);
const sliderToZoom = (v) => Math.exp((Number(v) / 1000) * LOG_MAX_ZOOM);

function setupTabs(tabIds) {
  const tabs = tabIds.map($);
  const activate = (tab) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute("aria-controls")).hidden = !on;
    }
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => activate(t));
    t.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      activate(next);
      next.focus();
    });
  });
  return { tabs, activate };
}

const inputTabs = setupTabs(["tab-single", "tab-pair", "tab-btc"]);
setupTabs(["tab-cmp", "tab-io"]);

// ---------------------------------------------------------------- fabric views

const tooltip = $("tooltip");
let syncing = false;
let dragRaf = 0;

function syncZoomUI(view, L) {
  const z = view && L ? L / view.w : 1;
  $("zoom-slider").value = String(zoomToSlider(z));
  $("zoom-val").textContent = `${nf1.format(z)}×`;
}

function onViewChange(view, src) {
  if (replay.isPlaying) replay.skip();
  if (src.opts.editable) syncZoomUI(view, src.L);
  if (syncing || !S.split) return;
  syncing = true;
  (src.opts.editable ? viewB : viewA).setView(view, true);
  syncing = false;
}

function onPieceSelect(idx) {
  if (replay.isPlaying) replay.skip();
  S.selectedIdx = idx;
  refreshEditControls();
}

function onPieceDrag(idx, updated) {
  if (replay.isPlaying) replay.skip();
  S.workingPlacements[idx] = updated;
  if (dragRaf) return;
  dragRaf = requestAnimationFrame(() => {
    dragRaf = 0;
    evaluateViolations();
  });
}

function onPieceCommit(idx, orig, final) {
  if (replay.isPlaying) replay.skip();
  if (dragRaf) {
    cancelAnimationFrame(dragRaf);
    dragRaf = 0;
  }
  S.workingPlacements[idx] = final;
  S.history.push({ idx, before: orig, after: final });
  evaluateViolations();
  refreshEditControls();
  renderIO();
}

const replay = new ReplayController({
  onStart({ totalSets, animMs }) {
    viewA.beginReplay(animMs);
    $("replay-sets").textContent = `Bộ 0/${nf.format(totalSets)}`;
    $("replay-util").textContent = `${nf2.format(0)}%`;
    $("replay-prog").style.width = "0%";
    $("replay-bar").hidden = false;
  },
  onStep({ step, totalSets, util, newIndices }) {
    viewA.revealReplayPieces(newIndices);
    $("replay-sets").textContent = `Bộ ${nf.format(step)}/${nf.format(totalSets)}`;
    $("replay-util").textContent = `${nf2.format(util * 100)}%`;
    $("replay-prog").style.width = `${((step / totalSets) * 100).toFixed(1)}%`;
  },
  onFinish() {
    viewA.endReplay();
    $("replay-bar").hidden = true;
  },
});

function startReplay() {
  const job = S.jobs.get(S.workingJobId);
  const input = job ? S.inputs.get(job.inputKey) : null;
  if (!job || !input || !S.workingPlacements.length) return;
  replay.play(S.workingPlacements, input.problem);
}

const viewA = new FabricView($("mat-a"), {
  tooltip,
  editable: true,
  onViewChange,
  onPieceSelect,
  onPieceDrag,
  onPieceCommit,
  onInteract: () => replay.skip(),
});
const viewB = new FabricView($("mat-b"), {
  tooltip,
  editable: false,
  onViewChange,
});

// ---------------------------------------------------------------- connection & config

let retryTimer;
async function connect() {
  clearTimeout(retryTimer);
  setServer("pending", "Đang kết nối…");
  try {
    const cfg = await api.config();
    S.config = cfg;
    S.online = true;
    setServer("ok", "Sẵn sàng");
    $("offline").hidden = true;
    applyConfig();
    loadDatasets();
  } catch (err) {
    S.online = false;
    setServer("down", "Ngoại tuyến");
    $("offline").hidden = false;
    $("offline-detail").textContent = err instanceof ApiError && !err.unreachable ? err.message : "";
    retryTimer = setTimeout(connect, RETRY_MS);
  }
  refreshRunButton();
}

function setServer(state, text) {
  const el = $("server-status");
  el.dataset.state = state;
  el.textContent = text;
}

function clampTime(v) {
  const tl = S.config.time_limits;
  return Math.min(tl.max, Math.max(tl.min, Math.round(v)));
}

function applyConfig() {
  const cfg = S.config;
  const { L, W } = cfg.fabric;
  document.querySelectorAll("[data-fabric-size]").forEach((el) => (el.textContent = `${nf.format(L)} × ${nf.format(W)}`));
  viewA.setFabric(L, W);
  viewB.setFabric(L, W);

  S.ladder = [];
  for (const lang of cfg.languages) {
    for (const m of lang.modes) {
      if (!S.ladder.some((r) => r.id === m.id)) S.ladder.push({ id: m.id, label: m.label });
    }
  }
  const tl = cfg.time_limits;
  S.timeLimit = clampTime(Number(store.get("bancat-time")) || tl.default);
  $("dz-text").textContent = `Tải JSON (≤ ${nf.format(Math.round(cfg.limits.max_upload_bytes / 1000))} kB)`;

  const savedLang = store.get("bancat-lang2");
  selectLang(langOf(savedLang) ? savedLang : (langOf("rust") ? "rust" : cfg.languages[0]?.id), store.get("bancat-mode"));
  buildTimeControl();
}

// ---------------------------------------------------------------- merged run config bar

function renderLangSelect() {
  const sel = $("lang-select");
  sel.replaceChildren();
  for (const lang of S.config.languages) {
    const opt = document.createElement("option");
    opt.value = lang.id;
    opt.textContent = lang.label;
    sel.appendChild(opt);
  }
  sel.value = S.lang ?? "";
}

function renderModeSelect() {
  const sel = $("mode-select");
  sel.replaceChildren();
  const lang = langOf(S.lang);
  if (!lang) return;
  for (const m of lang.modes) {
    const opt = document.createElement("option");
    opt.value = m.id;
    opt.textContent = m.label;
    if (m.description) opt.title = m.description;
    sel.appendChild(opt);
  }
  sel.value = S.mode ?? "";
  const active = modeOf(S.lang, S.mode);
  sel.title = active?.description || "Chế độ chạy";
  updateModeNote();
}

// The serverless site has one CPU core: the Rust modes that search with several threads run slower there.
const HARDWARE_MODES = new Set(["deep", "deep_sparrow", "deep_sparrow_fast", "v4"]);
function updateModeNote() {
  $("mode-note").hidden = !((window.APP_CONFIG?.hardwareNote !== false || api.usingFallback()) && S.config?.run_mode === "sync" && S.lang === "rust" && HARDWARE_MODES.has(S.mode));
}

function selectLang(langId, preferMode) {
  const lang = langOf(langId);
  if (!lang) return;
  S.lang = langId;
  store.set("bancat-lang2", langId);
  const keep = [preferMode, S.mode].find((m) => m && lang.modes.some((x) => x.id === m));
  S.mode = keep ?? lang.modes[0]?.id ?? null;
  store.set("bancat-mode", S.mode ?? "");
  renderLangSelect();
  renderModeSelect();
  updateTimeVisibility();
  refreshRunButton();
}

function selectMode(modeId) {
  S.mode = modeId;
  store.set("bancat-mode", modeId);
  const active = modeOf(S.lang, S.mode);
  $("mode-select").title = active?.description || "Chế độ chạy";
  updateModeNote();
  updateTimeVisibility();
  refreshRunButton();
}

$("lang-select").addEventListener("change", (e) => selectLang(e.target.value));
$("mode-select").addEventListener("change", (e) => selectMode(e.target.value));

function buildTimeControl() {
  const tl = S.config.time_limits;
  Object.assign($("time-range"), { min: tl.min, max: tl.max, step: 1, value: S.timeLimit });
  const box = $("time-presets");
  box.replaceChildren();
  for (const p of tl.presets) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.dataset.value = String(p);
    b.textContent = `${p}s`;
    box.appendChild(b);
  }
  syncTime();
}

function syncTime() {
  $("time-range").value = String(S.timeLimit);
  $("time-out").textContent = `${S.timeLimit}s`;
  $("time-range").setAttribute("aria-valuetext", `${S.timeLimit} giây`);
  $("time-presets").querySelectorAll(".chip").forEach((b) => {
    b.setAttribute("aria-pressed", String(Number(b.dataset.value) === S.timeLimit));
  });
  refreshRunButton();
}

function updateTimeVisibility() {
  const mode = modeOf(S.lang, S.mode);
  $("time-bar").hidden = !mode?.uses_time_limit;
  $("stream-bar").hidden = !mode?.stream;
  $("auto-stop-opt").hidden = !$("stream-on").checked;
}

// Stream and auto-stop are on by default; the choice is remembered (v2 keys reset old saved choices).
$("stream-on").checked = store.get("bancat-stream2") !== "0";
$("auto-stop").checked = store.get("bancat-autostop2") !== "0";
updateTimeVisibility();
$("stream-on").addEventListener("change", () => {
  store.set("bancat-stream2", $("stream-on").checked ? "1" : "0");
  updateTimeVisibility();
});
$("auto-stop").addEventListener("change", () => store.set("bancat-autostop2", $("auto-stop").checked ? "1" : "0"));

$("time-range").addEventListener("input", (e) => {
  S.timeLimit = clampTime(Number(e.target.value));
  store.set("bancat-time", String(S.timeLimit));
  syncTime();
});
$("time-presets").addEventListener("click", (e) => {
  const b = e.target.closest(".chip");
  if (!b) return;
  S.timeLimit = clampTime(Number(b.dataset.value));
  store.set("bancat-time", String(S.timeLimit));
  syncTime();
});

// ---------------------------------------------------------------- datasets & input chooser

const problemCache = new Map();

async function getDatasetProblem(id) {
  let problem = problemCache.get(id);
  if (!problem) {
    problem = await api.dataset(id);
    problemCache.set(id, problem);
  }
  return problem;
}

async function loadDatasets() {
  try {
    const data = await api.datasets();
    S.datasets = data.files ?? [];
    renderDatasetList();
    renderDatasetDatalist();
    if (!S.input) {
      const saved = store.get("bancat-ds");
      const pick = S.datasets.find((d) => d.id === saved) ?? S.datasets[0];
      if (pick) selectDataset(pick.id, false);
    }
  } catch (err) {
    $("ds-count").textContent = `Lỗi tải danh sách: ${err.message}`;
  }
}

function renderDatasetDatalist() {
  const dl = $("ds-options");
  const frag = document.createDocumentFragment();
  for (const d of S.datasets) {
    const opt = document.createElement("option");
    opt.value = d.id;
    frag.appendChild(opt);
  }
  dl.replaceChildren(frag);
}

function filteredDatasets() {
  const q = $("ds-search").value.trim().toLowerCase();
  const digits = q.replace(/\D/g, "");
  let list = S.datasets.filter((d) => {
    if (!q) return true;
    if (d.id.toLowerCase().includes(q)) return true;
    return digits && d.id.replace(/\D/g, "").replace(/^0+/, "").includes(digits.replace(/^0+/, "") || "0");
  });
  const sort = $("ds-sort").value;
  const by = {
    "pieces-desc": (a, b) => b.pieces - a.pieces,
    "pieces-asc": (a, b) => a.pieces - b.pieces,
    "types-desc": (a, b) => b.types - a.types,
  };
  if (by[sort]) list = [...list].sort((a, b) => by[sort](a, b) || a.id.localeCompare(b.id));
  return list;
}

function renderDatasetList() {
  const list = filteredDatasets();
  const box = $("ds-list");
  box.querySelectorAll(".ds").forEach((n) => n.remove());
  const shown = list.slice(0, MAX_LIST);
  const frag = document.createDocumentFragment();
  for (const d of shown) {
    const lab = document.createElement("label");
    lab.className = "ds";
    const sel = S.input?.kind === "dataset" && S.input.id === d.id;
    lab.innerHTML = `<input type="radio" name="ds" value="${escapeHtml(d.id)}" ${sel ? "checked" : ""}>` +
      `<span class="ds-id">${escapeHtml(d.id)}</span>` +
      `<span class="ds-meta">${d.types}L · ${d.pieces}M</span>`;
    frag.appendChild(lab);
  }
  box.appendChild(frag);
  $("ds-count").textContent = list.length === 0
    ? "Không tìm thấy."
    : list.length > shown.length
      ? `${shown.length}/${nf.format(list.length)} đề`
      : `${nf.format(list.length)} đề`;
}

let searchTimer;
$("ds-search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderDatasetList, 120);
});
$("ds-sort").addEventListener("change", renderDatasetList);
$("ds-list").addEventListener("change", (e) => e.target.name === "ds" && selectDataset(e.target.value));
$("ds-random").addEventListener("click", () => {
  const list = filteredDatasets();
  if (!list.length) return;
  const d = list[Math.floor(Math.random() * list.length)];
  selectDataset(d.id);
  requestAnimationFrame(() => {
    const el = $("ds-list").querySelector(`input[value="${CSS.escape(d.id)}"]`);
    el?.closest(".ds")?.scrollIntoView({ block: "nearest" });
  });
});

let selectSeq = 0;
async function selectDataset(id, remember = true) {
  const seq = ++selectSeq;
  if (remember) store.set("bancat-ds", id);
  selectPending = true;
  refreshRunButton();
  try {
    const problem = await getDatasetProblem(id);
    if (seq !== selectSeq) return;
    showMsg("single-msg", null);
    setInput({ key: `ds:${id}`, kind: "dataset", id, name: id, problem });
    const radio = $("ds-list").querySelector(`input[value="${CSS.escape(id)}"]`);
    if (radio) radio.checked = true;
  } catch (err) {
    toast(`Lỗi tải ${id}: ${err.message}`);
  } finally {
    if (seq === selectSeq) {
      selectPending = false;
      refreshRunButton();
    }
  }
}

function showMsg(id, lines, ok = false) {
  const box = $(id);
  box.hidden = !lines;
  box.classList.toggle("is-ok", ok);
  box.innerHTML = lines ? `<ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>` : "";
}

// single file upload
async function handleFile(file) {
  if (!file) return;
  const max = S.config?.limits.max_upload_bytes ?? Infinity;
  if (file.size > max) {
    return showMsg("single-msg", [`Quá giới hạn ${nf.format(Math.round(max / 1000))} kB.`]);
  }
  let obj;
  const text = await file.text();
  try {
    obj = JSON.parse(text);
  } catch {
    return showMsg("single-msg", ["JSON không hợp lệ."]);
  }
  const v = validateProblem(obj, S.config?.fabric);
  if (!v.ok) return showMsg("single-msg", v.errors);
  showMsg("single-msg", [`Đã nạp ${file.name}`], true);
  $("ds-list").querySelectorAll("input:checked").forEach((i) => (i.checked = false));
  selectSeq++; // drop a slower dataset fetch still in flight
  setInput({ key: `up:${hashText(text)}`, kind: "upload", name: file.name, problem: v.problem });
}

$("file-input").addEventListener("change", (e) => {
  handleFile(e.target.files[0]);
  e.target.value = "";
});
const dz = $("dropzone");
["dragenter", "dragover"].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.add("is-over"); }));
["dragleave", "drop"].forEach((t) => dz.addEventListener(t, () => dz.classList.remove("is-over")));
dz.addEventListener("drop", (e) => {
  e.preventDefault();
  handleFile(e.dataTransfer.files[0]);
});

// pair mode ("Hai set"): mix exactly 2 datasets client-side with A:/B: prefixes
$("pair-random").addEventListener("click", () => {
  if (S.datasets.length < 2) return;
  const i = Math.floor(Math.random() * S.datasets.length);
  let j = Math.floor(Math.random() * (S.datasets.length - 1));
  if (j >= i) j++;
  $("pair-a-id").value = S.datasets[i].id;
  $("pair-b-id").value = S.datasets[j].id;
});

async function handlePairLoad() {
  const idA = $("pair-a-id").value.trim();
  const idB = $("pair-b-id").value.trim();
  const rA = $("pair-a-ratio").value.trim() === "" ? 1 : Number($("pair-a-ratio").value);
  const rB = $("pair-b-ratio").value.trim() === "" ? 1 : Number($("pair-b-ratio").value);
  const errors = [];
  if (!idA) errors.push("Thiếu mã set A.");
  if (!idB) errors.push("Thiếu mã set B.");
  if (!Number.isInteger(rA) || rA < 1) errors.push("Tỉ lệ A phải nguyên dương.");
  if (!Number.isInteger(rB) || rB < 1) errors.push("Tỉ lệ B phải nguyên dương.");
  if (errors.length) return showMsg("pair-msg", errors);

  const btn = $("pair-load");
  btn.disabled = true;
  selectSeq++;
  selectPending = true; // Run stays off until the mixed set is the current input
  refreshRunButton();
  try {
    let probA, probB;
    try {
      [probA, probB] = await Promise.all([getDatasetProblem(idA), getDatasetProblem(idB)]);
    } catch (err) {
      return showMsg("pair-msg", [`Không tải được dữ liệu: ${err.message}`]);
    }
    const pieces = [];
    for (const [prefix, src, ratio] of [["A", probA, rA], ["B", probB, rB]]) {
      if (!Array.isArray(src?.pieces)) return showMsg("pair-msg", [`Set ${prefix} thiếu mảng pieces.`]);
      for (const p of src.pieces) {
        pieces.push({ ...p, id: `${prefix}:${p.id}`, quantity: p.quantity * ratio });
      }
    }
    const v = validateProblem({ L: probA.L, W: probA.W, pieces }, S.config?.fabric);
    if (!v.ok) return showMsg("pair-msg", v.errors);
    const labelA = rA === 1 ? idA : `${idA}×${rA}`;
    const labelB = rB === 1 ? idB : `${idB}×${rB}`;
    const name = `${labelA}+${labelB}`;
    showMsg("pair-msg", [`Đã trộn ${name} (${v.problem.pieces.length} loại)`], true);
    $("ds-list").querySelectorAll("input:checked").forEach((i) => (i.checked = false));
    selectSeq++;
    setInput({ key: `up:${hashText(JSON.stringify(v.problem))}`, kind: "upload", name, problem: v.problem });
  } finally {
    btn.disabled = false;
    selectPending = false;
    refreshRunButton();
  }
}

$("pair-load").addEventListener("click", handlePairLoad);

// ---------------------------------------------------------------- BTC tab: run, jitter, BTC-style check
$("btc-run").addEventListener("click", async () => {
  const id = $("btc-ds-id").value.trim();
  if (!id) return showMsg("btc-result", ["Thiếu mã set."]);
  const btn = $("btc-run");
  btn.disabled = true;
  try {
    let problem;
    try {
      problem = await getDatasetProblem(id);
    } catch (err) {
      return showMsg("btc-result", [`Không tải được dữ liệu: ${err.message}`]);
    }
    $("ds-list").querySelectorAll("input:checked").forEach((i) => (i.checked = false));
    selectSeq++;
    setInput({ key: `ds:${id}`, kind: "dataset", id, name: id, problem });
    showMsg("btc-result", ["Đang chạy…"], true);
    const rec = await startRun(S.lang, S.mode);
    if (!rec) return showMsg("btc-result", ["Không chạy được."]);
    while (ACTIVE.has(rec.status)) await new Promise((r) => setTimeout(r, 300));
    if (rec.status !== "done") return showMsg("btc-result", [rec.error || "Lần chạy lỗi."]);
    const placements = rec.result.layout?.placements ?? [];
    const jittered = jitterPlacements(problem, placements);
    const raw = btcCheck(problem, toBtcLayout(problem, placements).placements).length;
    const bad = btcCheck(problem, toBtcLayout(problem, jittered).placements).length;
    const sets = rec.result.sets;
    showMsg(
      "btc-result",
      [`${nf.format(sets)} bộ · BTC: ${bad === 0 ? "hợp lệ" : `${nf.format(bad)} vi phạm`} (trước khi xoay nhẹ: ${nf.format(raw)}). Xuất bằng "JSON BTC".`],
      bad === 0,
    );
  } finally {
    btn.disabled = false;
  }
});

// ---------------------------------------------------------------- input selection + preview

function setInput(input) {
  selectPending = false;
  const changed = S.input?.key !== input.key;
  S.input = input;
  S.inputs.set(input.key, input);
  renderPreview();
  if (changed) {
    const best = sortJobs(jobsForInput(input.key))[0];
    S.focusA = best?.id ?? null;
    S.focusB = null;
  }
  renderStage();
  renderCompare();
  refreshRunButton();
}

function renderPreview() {
  const { problem, name } = S.input;
  const st = problemStats(problem);
  $("preview").hidden = false;
  $("preview-name").textContent = name;
  $("preview-stats").textContent = `${st.types}L · ${st.pieces}M · ≤${nf.format(st.maxSets)} bộ`;
  const ul = $("thumbs");
  ul.replaceChildren();
  problem.pieces.forEach((p, i) => {
    const li = document.createElement("li");
    li.appendChild(pieceThumbnail(p, typeColor(i)));
    const cap = document.createElement("span");
    cap.innerHTML = `${escapeHtml(p.id)} <b>×${p.quantity}</b>`;
    li.appendChild(cap);
    li.title = `${p.id} (×${p.quantity})`;
    ul.appendChild(li);
  });
}

// ---------------------------------------------------------------- running jobs

function refreshRunButton() {
  const lang = langOf(S.lang);
  const mode = modeOf(S.lang, S.mode);
  const ready = S.online && lang && mode && S.input && !selectPending;
  $("run-btn").disabled = !ready;
  $("run-all-btn").disabled = !(S.online && S.input && !selectPending);
  $("load-layout-btn").disabled = !S.input;
  if (!S.online) $("run-label").textContent = "Chờ máy chủ…";
  else if (!S.input) $("run-label").textContent = "Chọn đề";
  else {
    const tl = mode?.uses_time_limit ? ` · ${S.timeLimit}s` : "";
    $("run-label").textContent = `Chạy${tl}`;
  }
}

let syncSeq = 0;
async function startRun(langId, modeId, { focus = true } = {}) {
  const input = S.input;
  const mode = modeOf(langId, modeId);
  if (!input || !mode) return null;
  const payload = { lang: langId, mode: modeId };
  if (input.kind === "dataset") payload.dataset_id = input.id;
  else Object.assign(payload, { problem: input.problem, name: input.name });
  if (mode.uses_time_limit) payload.time_limit = S.timeLimit;
  const streamOn = Boolean(mode.stream) && $("stream-on").checked;
  if (streamOn) {
    payload.stream = true;
    payload.auto_stop = $("auto-stop").checked;
  }
  const sync = S.config.run_mode === "sync";
  const makeRec = (id) => ({
    id,
    lang: langId,
    mode: modeId,
    langLabel: langOf(langId).label,
    modeLabel: mode.label,
    inputKey: input.key,
    inputName: input.name,
    status: sync ? "running" : "queued",
    elapsed: 0,
    seenAt: performance.now(),
    usesTL: Boolean(mode.uses_time_limit),
    timeLimit: mode.uses_time_limit ? S.timeLimit : null,
    streaming: streamOn,
    logLines: [],
    logSeq: 0,
    work: null,
    workSeq: null,
    showWork: false,
    progress: null,
    progressRev: null,
    progressPlacements: null,
    stoppedEarly: null,
    result: null,
    error: null,
  });
  const show = (rec) => {
    S.jobs.set(rec.id, rec);
    if (focus) {
      S.focusA = rec.id;
      $("run-error").hidden = true;
    }
    renderStage();
    renderCompare();
  };
  try {
    if (sync) {
      const rec = makeRec(`sync-${++syncSeq}`);
      show(rec);
      const t0 = performance.now();
      const tick = setInterval(() => {
        rec.elapsed = (performance.now() - t0) / 1000;
        rec.seenAt = performance.now();
        renderStage();
      }, 500);
      try {
        if (streamOn) {
          rec.ndjson = true;
          rec.abort = new AbortController();
          rec.status = "running";
          const t1 = performance.now();
          await api.streamRun(payload, (d) => {
            if (rec.status === "cancelled") return;
            d.status = d.status === "queued" ? "running" : d.status;
            applyUpdate(rec, d);
            if (d.status === "running") rec.elapsed = d.elapsed ?? (performance.now() - t1) / 1000;
          }, rec.abort.signal);
          if (ACTIVE.has(rec.status)) {
            rec.status = "error";
            rec.error = "Máy chủ ngắt kết nối giữa chừng (quá giới hạn thời gian của hàm?).";
          }
          if (rec.status === "error" || rec.status === "cancelled") { renderStage(); renderCompare(); }
          return rec; // applyUpdate already drew the end state
        }
        const { job } = await api.startRun(payload);
        rec.status = job.status;
        rec.elapsed = job.elapsed ?? rec.elapsed;
        if (job.time_limit != null && rec.usesTL) rec.timeLimit = job.time_limit;
        if (job.status === "done") rec.result = job.result;
        else rec.error = job.error || "Lần chạy lỗi.";
      } catch (err) {
        if (err.name === "AbortError") rec.status = "cancelled";
        else {
          rec.status = "error";
          rec.error = err.unreachable ? "Mất kết nối máy chủ." : err.message;
        }
        rec.abort = null;
      } finally {
        clearInterval(tick);
      }
      renderStage();
      renderCompare();
      onJobFinished(rec);
      if (rec.status === "done" && rec.id === S.focusA) startReplay();
      return rec;
    }
    const { job_id } = await api.startRun(payload);
    const rec = makeRec(job_id);
    show(rec);
    ensurePolling();
    return rec;
  } catch (err) {
    showRunError(err.unreachable ? "Mất kết nối máy chủ." : `Lỗi gửi lần chạy: ${err.message}`);
    if (err.unreachable) lostConnection();
    return null;
  }
}

function showRunError(msg) {
  const box = $("run-error");
  box.textContent = msg;
  box.hidden = false;
}

$("run-btn").addEventListener("click", () => startRun(S.lang, S.mode));

$("run-all-btn").addEventListener("click", async () => {
  const combos = S.config.languages.flatMap((l) => l.modes.map((m) => [l.id, m.id]));
  const btn = $("run-all-btn");
  btn.disabled = true;
  let first = S.jobs.get(S.focusA)?.status !== "done";
  let n = 0;
  for (const [l, m] of combos) {
    const rec = await startRun(l, m, { focus: first });
    if (rec) { n++; first = false; }
  }
  btn.disabled = false;
  if (n) toast(`Đã gửi ${n} lần chạy.`);
});

$("cancel-btn").addEventListener("click", async () => {
  const job = S.jobs.get(S.focusA);
  if (!job || !ACTIVE.has(job.status)) return;
  if (job.abort) {  // serverless live view: closing the stream stops the solver
    job.abort.abort();
    job.status = "cancelled";
    renderStage();
    renderCompare();
    return;
  }
  if (S.config.run_mode === "sync") {
    toast("Chế độ này không hủy được.");
    return;
  }
  $("cancel-btn").disabled = true;
  try {
    await api.cancel(job.id);
    job.status = "cancelled";
  } catch (err) {
    toast(`Không hủy được: ${err.message}`);
  }
  $("cancel-btn").disabled = false;
  renderStage();
  renderCompare();
});

let pollTimer = null;
const inFlight = new Set();
function ensurePolling() {
  if (!pollTimer) pollTimer = setInterval(pollOnce, POLL_MS);
}

async function pollOnce() {
  const active = [...S.jobs.values()].filter((j) => ACTIVE.has(j.status));
  if (!active.length) {
    clearInterval(pollTimer);
    pollTimer = null;
    return;
  }
  await Promise.all(active.map(async (job) => {
    if (inFlight.has(job.id)) return;
    inFlight.add(job.id);
    try {
      const d = await api.run(job.id, job.streaming
        ? { rev: job.progressRev ?? "", log: job.logSeq, work: job.workSeq ?? "" }
        : null);
      applyUpdate(job, d);
      if (!S.online) regained();
    } catch (err) {
      if (err.unreachable) lostConnection();
      else if (err.status === 404) {
        job.status = "error";
        job.error = "Máy chủ không còn giữ lần chạy này.";
        renderStage();
        renderCompare();
      }
    } finally {
      inFlight.delete(job.id);
    }
  }));
}

// Apply one server answer (a poll answer or a frame of the NDJSON stream) to a job record.
function applyUpdate(job, d) {
      const was = job.status;
      if (job.streaming && d.log_gen !== undefined && d.log_gen !== job.logGen) {
        job.logGen = d.log_gen; // the log source changed (plain log -> solver log): start again
        if (job.logGen === 1 && job.logLines.length) {
          job.logLines = [];
          job.logSeq = 0;
          if (!job.ndjson) return; // next poll returns the whole solver log (a stream frame already holds it)
        }
      }
      if (job.streaming && d.log?.length) {
        job.logLines.push(...d.log);
        job.logSeq = d.log[d.log.length - 1][0];
        if (job.logLines.length > 400) job.logLines.splice(0, job.logLines.length - 400);
        if (job.id === S.focusA && ACTIVE.has(d.status)) renderLiveStream(job);
      }
      if (job.streaming && d.progress) {
        job.progress = d.progress;
        job.progressRev = d.progress.rev;
        if (d.progress_layout?.placements) {
          job.progressPlacements = d.progress_layout.placements;
          job.showWork = false;
        }
        if (d.work?.output?.placements) {
          job.work = d.work;
          job.workSeq = d.work.seq;
          (job.lossHist ||= []).push(d.work.loss);
          if (job.lossHist.length > 120) job.lossHist.shift();
          job.showWork = true;
        }
        if (job.id === S.focusA && ACTIVE.has(d.status)) { renderStreamStage(job); renderLiveStream(job); }
      }
      if (d.stopped_early) job.stoppedEarly = d.stopped_early;
      job.status = d.status;
      job.elapsed = d.elapsed ?? job.elapsed;
      job.seenAt = performance.now();
      if (d.time_limit != null && job.usesTL) job.timeLimit = d.time_limit;
      if (d.status === "done") job.result = d.result;
      if (d.status === "error") job.error = d.error || "Lần chạy lỗi.";
      if (was !== job.status) {
        if (!ACTIVE.has(job.status)) onJobFinished(job);
        renderStage();
        renderCompare();
        if (job.status === "done" && job.id === S.focusA) startReplay();
      }
}

function onJobFinished(job) {
  if (job.inputKey !== S.input?.key || job.id === S.focusA) return;
  const label = `${job.langLabel} · ${job.modeLabel}`;
  toast(job.status === "done" ? `${label}: ${job.result.sets} bộ` : `${label}: lỗi/hủy`);
}

function lostConnection() {
  if (!S.online) return;
  S.online = false;
  setServer("down", "Mất kết nối");
  refreshRunButton();
}
function regained() {
  S.online = true;
  setServer("ok", "Sẵn sàng");
  refreshRunButton();
}

setInterval(() => {
  const job = S.jobs.get(S.focusA);
  if (job && ACTIVE.has(job.status)) renderLive(job);
}, 100);

function liveElapsed(job) {
  return job.status === "running" ? job.elapsed + (performance.now() - job.seenAt) / 1000 : job.elapsed;
}

const PHASE_LABEL = {
  base: "Xếp nền",
  search: "Tìm cách xếp",
  portfolio: "Thử nhiều cách xếp",
  tail: "Dồn phần đuôi",
  sparrow: "Ép thêm bộ (Sparrow)",
};

function fabricInfoHtml(problem, pieceCount, sets) {
  const setArea = problem.pieces.reduce((s, p) => s + pieceArea(p) * p.quantity, 0);
  const total = problem.L * problem.W;
  const waste = Math.max(0, total - sets * setArea);
  const row = (dt, dd) => `<div class="kpi"><dt>${dt}</dt><dd>${dd}</dd></div>`;
  return [
    row("Diện tích vải", `${nf.format(Math.round(total))} mm²`),
    row("Vải thừa", `${nf.format(Math.round(waste))} mm²`),
    row("Tỷ lệ thừa", `${nf2.format(total > 0 ? (waste / total) * 100 : 0)}%`),
    row("Số mảnh", nf.format(pieceCount)),
  ].join("");
}

function streamSets(job) {
  const input = S.inputs.get(job.inputKey);
  return { input, sets: job.progress?.sets ?? 0, pieces: job.progressPlacements?.length ?? 0 };
}

function renderStreamStage(job) {
  const { input } = streamSets(job);
  const placements = job.showWork && job.work ? job.work.output.placements : job.progressPlacements;
  if (!input || !placements) return;
  const key = job.showWork ? `w${job.id}` : `b${job.id}`;
  const prev = job.lastFrame;
  const same = prev && prev.key === key && prev.list.length === placements.length && viewA.pieceEls.length === placements.length;
  if (same && prev.list === placements) return; // nothing new
  if (same) {
    // Like the search animation in a path-finding demo: only the pieces that moved are redrawn and flash.
    placements.forEach((m, i) => {
      const o = prev.list[i];
      const moved = m.vertices ? m.vertices[0][0] !== o.vertices?.[0]?.[0] || m.vertices[0][1] !== o.vertices?.[0]?.[1]
        : m.center && (m.center[0] !== o.center?.[0] || m.center[1] !== o.center?.[1]);
      if (!moved) return;
      viewA.updatePiece(i, m);
      const el = viewA.pieceEls[i];
      if (el) {
        el.classList.remove("is-moving");
        void el.getBoundingClientRect();
        el.classList.add("is-moving");
      }
    });
  } else {
    viewA.render({
      problem: input.problem,
      placements,
      colorBy: S.colorBy,
      label: `${job.langLabel} · ${job.modeLabel} (${job.showWork ? "đang đẩy mảnh ra" : "tốt nhất hiện có"})`,
    });
  }
  job.lastFrame = { key, list: placements };
  if (job.showWork) {
    // pieces that still overlap or cross the fabric edge are shown in red; they turn normal as Sparrow separates them
    viewA.setInvalidIndices(checkLayoutViolations(placements, input.problem).invalidIndices);
  } else {
    viewA.setInvalidIndices(null);
  }
  $("stage-sub").textContent = job.showWork
    ? `Bố cục đang làm việc (mảnh có thể còn chồng nhau): ${job.work.label}, mức chồng lấn ${nf1.format(job.work.loss)}`
    : "Bố cục tốt nhất hiện có";
  $("stage-sub").title = $("stage-sub").textContent; // the line is cut with "…" when it is long
}

function renderSpark(job) {
  const svg = $("live-spark");
  const h = job.lossHist;
  svg.hidden = !job.streaming || !h || h.length < 2;
  if (svg.hidden) return;
  const lg = h.map((x) => Math.log10(Math.max(x, 1)));
  const lo = Math.min(...lg), hi = Math.max(...lg, lo + 0.1);
  const pts = lg.map((v, i) => `${((i / (lg.length - 1)) * 200).toFixed(1)},${(28 - ((v - lo) / (hi - lo)) * 26).toFixed(1)}`).join(" ");
  svg.innerHTML = `<polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.5"/>` +
    `<text x="2" y="9" font-size="8" fill="currentColor">mức chồng lấn (giảm = tốt)</text>`;
}

// The log lives in a floating window (non-modal dialog) opened by the "Nhật ký" button: it never moves the page.
const logDlg = $("log-dialog");
function setLogOpen(open) {
  if (open && !logDlg.open) logDlg.show();
  if (!open && logDlg.open) logDlg.close();
  const job = S.jobs.get(S.focusA);
  if (job) renderLogConsole(job);
  else $("log-toggle").setAttribute("aria-pressed", String(logDlg.open));
}
$("log-toggle").addEventListener("click", () => setLogOpen(!logDlg.open));
$("log-close").addEventListener("click", () => setLogOpen(false));
logDlg.addEventListener("keydown", (e) => { if (e.key === "Escape") setLogOpen(false); });

function renderLogConsole(job) {
  const box = $("live-log");
  const btn = $("log-toggle");
  btn.hidden = !job.streaming;
  btn.setAttribute("aria-pressed", String(logDlg.open));
  btn.classList.toggle("is-on", logDlg.open);
  if (!logDlg.open || !job.streaming) return;
  const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 8;
  box.textContent = job.logLines.map(([, t, tx]) => `[${nf1.format(t)}s] ${tx}`).join("\n");
  if (stick) box.scrollTop = box.scrollHeight;
}

function renderLiveStream(job) {
  const phase = $("live-phase");
  const info = $("live-info");
  renderLogConsole(job);
  renderSpark(job);
  if (!job.streaming || !job.progress) {
    phase.hidden = true;
    info.hidden = true;
    return;
  }
  const p = job.progress;
  const { input } = streamSets(job);
  const label = PHASE_LABEL[p.phase] ?? p.phase;
  const util = input ? (p.sets * input.problem.pieces.reduce((s, x) => s + pieceArea(x) * x.quantity, 0)) / (input.problem.L * input.problem.W) : 0;
  phase.hidden = false;
  phase.textContent = `${label}${p.detail ? ` · ${p.detail}` : ""} — ${p.sets} bộ · ${nf2.format(util * 100)}% vải`;
  info.hidden = !input;
  if (input) info.innerHTML = fabricInfoHtml(input.problem, p.pieces ?? 0, p.sets);
}

function renderLive(job) {
  const live = $("live");
  if (!job || !ACTIVE.has(job.status)) {
    live.hidden = true;
    viewA.setProgress(null);
    return;
  }
  live.hidden = false;
  const t = liveElapsed(job);
  const queued = job.status === "queued";
  live.dataset.state = job.status;
  live.dataset.stream = job.streaming ? "1" : "0";
  renderLiveStream(job);
  $("live-text").innerHTML = queued
    ? `<b>${escapeHtml(job.langLabel)} · ${escapeHtml(job.modeLabel)}</b> đang chờ lượt`
    : `<b>${escapeHtml(job.langLabel)} · ${escapeHtml(job.modeLabel)}</b> đang chạy`;
  const track = $("live-track");
  if (job.usesTL && job.timeLimit) {
    const frac = Math.min(1, t / job.timeLimit);
    $("live-time").textContent = `${nf1.format(t)} / ${job.timeLimit}s`;
    track.classList.remove("is-indeterminate");
    $("live-bar").style.width = `${(frac * 100).toFixed(1)}%`;
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", String(job.timeLimit));
    track.setAttribute("aria-valuenow", t.toFixed(0));
    viewA.setProgress(queued ? null : frac);
  } else {
    $("live-time").textContent = `${nf1.format(t)}s`;
    track.classList.add("is-indeterminate");
    $("live-bar").style.width = "";
    track.removeAttribute("aria-valuenow");
    viewA.setProgress(null);
  }
}

// ---------------------------------------------------------------- working layout & client-side edits

function clearWorkingLayout() {
  replay.stop(true);
  S.workingJobId = null;
  S.workingPlacements = [];
  S.selectedIdx = null;
  S.violations = null;
  S.btcViolations = [];
  S.history.clear();
  $("violation-badge").hidden = true;
  $("violation-badge").setAttribute("aria-expanded", "false");
  $("violation-list").hidden = true;
  $("btc-check").hidden = true;
  $("btc-list").hidden = true;
  $("btc-hint").hidden = true;
  $("btc-summary").setAttribute("aria-expanded", "false");
  refreshEditControls();
}

function loadWorkingLayout(job) {
  replay.stop(true);
  const input = S.inputs.get(job.inputKey);
  S.workingJobId = job.id;
  S.workingPlacements = clonePlacements(job.result.layout?.placements ?? []);
  S.selectedIdx = null;
  S.history.clear();
  $("btc-list").hidden = true;
  $("btc-summary").setAttribute("aria-expanded", "false");
  viewA.render({
    problem: input.problem,
    placements: S.workingPlacements,
    colorBy: S.colorBy,
    label: `${job.langLabel} · ${job.modeLabel}`,
  });
  evaluateViolations();
  refreshEditControls();
}

function buildBtcExport(problem, placements) {
  const src = S.btcJitter ? jitterPlacements(problem, placements) : placements;
  return toBtcLayout(problem, src);
}

function renderBtcCheck(problem, exactCount) {
  const box = $("btc-check");
  const summaryBtn = $("btc-summary");
  const summaryText = $("btc-summary-text");
  const hint = $("btc-hint");
  const listEl = $("btc-list");

  const btcLayout = buildBtcExport(problem, S.workingPlacements);
  const pairs = btcCheck(problem, btcLayout.placements);
  S.btcViolations = pairs;

  const n = pairs.length;
  const m = exactCount;
  const cls = n === 0 ? "btc-count-ok" : m === 0 ? "btc-count-warn" : "btc-count-bad";
  box.hidden = false;
  summaryText.innerHTML =
    `Kiểu BTC: <strong class="${cls}">${nf.format(n)} vi phạm</strong> (chính xác: ${nf.format(m)})`;
  hint.hidden = !(n > 0 && m === 0);
  summaryBtn.classList.toggle("is-expandable", n > 0);

  if (n === 0) {
    listEl.hidden = true;
    summaryBtn.setAttribute("aria-expanded", "false");
    listEl.replaceChildren();
  } else {
    const shown = pairs.slice(0, 80);
    listEl.innerHTML =
      shown.map((p) => {
        const distTxt = Number.isFinite(p.exactDistance)
          ? nf3.format(Math.max(0, p.exactDistance))
          : "∞";
        return `<li>${escapeHtml(p.aId)} (bộ ${escapeHtml(p.aSet ?? 0)}) – ${escapeHtml(p.bId)} (bộ ${escapeHtml(p.bSet ?? 0)}): cách ${distTxt} mm (thật)</li>`;
      }).join("") +
      (pairs.length > shown.length ? `<li>… +${nf.format(pairs.length - shown.length)} cặp</li>` : "");
  }
}

function evaluateViolations() {
  const job = S.jobs.get(S.workingJobId);
  const input = job ? S.inputs.get(job.inputKey) : null;
  const badge = $("violation-badge");
  const listEl = $("violation-list");
  if (!job || !input) {
    badge.hidden = true;
    listEl.hidden = true;
    $("btc-check").hidden = true;
    return;
  }
  const v = checkLayoutViolations(S.workingPlacements, input.problem);
  S.violations = v;
  viewA.setInvalidIndices(v.invalidIndices);

  badge.hidden = false;
  badge.classList.toggle("has-errors", v.count > 0);
  badge.textContent = v.count === 0 ? "0 lỗi" : `${nf.format(v.count)} lỗi`;
  if (v.count === 0) {
    listEl.hidden = true;
    badge.setAttribute("aria-expanded", "false");
    listEl.replaceChildren();
  } else {
    const shown = v.messages.slice(0, 40);
    listEl.innerHTML = shown.map((m) => `<li>${escapeHtml(m)}</li>`).join("") +
      (v.messages.length > shown.length ? `<li>… +${v.messages.length - shown.length} lỗi</li>` : "");
  }
  renderBtcCheck(input.problem, v.count);
}

$("violation-badge").addEventListener("click", () => {
  if (!S.violations?.count) return;
  const open = $("violation-list").hidden;
  $("violation-list").hidden = !open;
  $("violation-badge").setAttribute("aria-expanded", String(open));
});

$("btc-summary").addEventListener("click", () => {
  if (!S.btcViolations.length) return;
  const open = $("btc-list").hidden;
  $("btc-list").hidden = !open;
  $("btc-summary").setAttribute("aria-expanded", String(open));
});

$("btc-jitter").addEventListener("change", (e) => {
  S.btcJitter = e.target.checked;
  evaluateViolations();
});

function refreshEditControls() {
  const job = S.jobs.get(S.workingJobId);
  const hasJob = Boolean(S.workingJobId && S.workingPlacements.length);
  const sel = S.selectedIdx != null ? S.workingPlacements[S.selectedIdx] : null;
  const canRotate = Boolean(hasJob && sel && Array.isArray(sel.vertices));
  $("rot-ccw").disabled = !canRotate;
  $("rot-cw").disabled = !canRotate;
  $("rot-90").disabled = !canRotate;
  $("undo-btn").disabled = !S.history.canUndo;
  $("redo-btn").disabled = !S.history.canRedo;
  $("reset-btn").disabled = !S.history.isDirty;
  $("replay-btn").disabled = !hasJob;
  $("edited-tag").hidden = !(S.history.isDirty || Boolean(job?.isImport));
}

function rotateSelected(deg) {
  if (replay.isPlaying) replay.skip();
  if (S.selectedIdx == null) return;
  const before = S.workingPlacements[S.selectedIdx];
  if (!before || !Array.isArray(before.vertices)) return;
  const after = rotatePlacement(before, deg);
  S.workingPlacements[S.selectedIdx] = after;
  viewA.updatePiece(S.selectedIdx, after);
  S.history.push({ idx: S.selectedIdx, before, after });
  evaluateViolations();
  refreshEditControls();
  renderIO();
}

function applyHistoryEntry(entry, field) {
  if (!entry) return;
  const next = entry[field];
  S.workingPlacements[entry.idx] = next;
  viewA.updatePiece(entry.idx, next);
  viewA.setSelected(entry.idx);
  S.selectedIdx = entry.idx;
  evaluateViolations();
  refreshEditControls();
  renderIO();
}

function doUndo() {
  if (replay.isPlaying) replay.skip();
  applyHistoryEntry(S.history.undo(), "before");
}

function doRedo() {
  if (replay.isPlaying) replay.skip();
  applyHistoryEntry(S.history.redo(), "after");
}

function doReset() {
  if (replay.isPlaying) replay.skip();
  const job = S.jobs.get(S.workingJobId);
  if (!job?.result?.layout) return;
  loadWorkingLayout(job);
  renderIO();
  toast("Đã đặt lại bố cục gốc.");
}

$("rot-ccw").addEventListener("click", () => rotateSelected(-15));
$("rot-cw").addEventListener("click", () => rotateSelected(15));
$("rot-90").addEventListener("click", () => rotateSelected(90));
$("undo-btn").addEventListener("click", doUndo);
$("redo-btn").addEventListener("click", doRedo);
$("reset-btn").addEventListener("click", doReset);
$("replay-btn").addEventListener("click", startReplay);
$("replay-skip").addEventListener("click", () => replay.skip());

document.addEventListener("keydown", (e) => {
  const tag = e.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (mod && !e.shiftKey && key === "z") {
    if (S.history.canUndo) { e.preventDefault(); doUndo(); }
    return;
  }
  if (mod && (key === "y" || (e.shiftKey && key === "z"))) {
    if (S.history.canRedo) { e.preventDefault(); doRedo(); }
    return;
  }
  if (!mod && !e.altKey && key === "r") {
    if (S.selectedIdx != null) { e.preventDefault(); rotateSelected(e.shiftKey ? -15 : 15); }
    return;
  }
  if (e.key === "Escape") {
    if (replay.isPlaying) {
      replay.skip();
      return;
    }
    if (S.selectedIdx != null) {
      S.selectedIdx = null;
      viewA.setSelected(null);
      refreshEditControls();
    }
  }
});

// ---------------------------------------------------------------- stage & result

function renderStage() {
  const jobA = S.jobs.get(S.focusA);
  const input = S.input;
  const sub = $("stage-sub");
  $("run-error").hidden = true;
  renderLive(jobA);

  if (!input) {
    clearWorkingLayout();
    viewA.render(null);
    $("result").hidden = true;
    $("cap-a").textContent = "";
    return;
  }

  $("stage-title").textContent = input.name;
  if (!jobA) {
    clearWorkingLayout();
    viewA.render(null);
    $("result").hidden = true;
    sub.textContent = "Chưa chạy";
    $("cap-a").textContent = "";
  } else if (jobA.status === "done") {
    if (S.workingJobId !== jobA.id) loadWorkingLayout(jobA);
    sub.textContent = `${jobA.langLabel} · ${jobA.modeLabel} · ${S.workingPlacements.length} mảnh`;
    renderResult(jobA);
    $("cap-a").innerHTML = `<span class="cap-key">A</span>${escapeHtml(jobA.langLabel)} · ${escapeHtml(jobA.modeLabel)}`;
  } else {
    clearWorkingLayout();
    $("result").hidden = true;
    $("cap-a").textContent = "";
    if (jobA.streaming && jobA.progressPlacements) renderStreamStage(jobA);
    else viewA.render(null);
    if (ACTIVE.has(jobA.status)) sub.textContent = "Đang xử lý…";
    else if (jobA.status === "cancelled") sub.textContent = "Đã hủy";
    else {
      sub.textContent = "Lỗi";
      showRunError(jobA.error || "Lần chạy lỗi.");
    }
  }
  renderSplit();
  renderIO();
}

function renderSplit() {
  const matB = $("mat-b");
  matB.hidden = !S.split;
  if (!S.split) return;
  let jobB = S.jobs.get(S.focusB);
  if (!jobB || jobB.inputKey !== S.input?.key || jobB.status !== "done") {
    jobB = sortJobs(jobsForInput(S.input?.key)).find((j) => j.status === "done" && j.id !== S.focusA);
    S.focusB = jobB?.id ?? null;
  }
  if (jobB) {
    const input = S.inputs.get(jobB.inputKey);
    viewB.render({
      problem: input.problem,
      placements: jobB.result.layout?.placements ?? [],
      colorBy: S.colorBy,
      label: `${jobB.langLabel} · ${jobB.modeLabel}`,
    });
    $("cap-b").innerHTML = `<span class="cap-key">B</span>${escapeHtml(jobB.langLabel)} · ${escapeHtml(jobB.modeLabel)} · ${jobB.result.sets} bộ`;
  } else {
    viewB.render(null);
    $("cap-b").innerHTML = `<span class="cap-key">B</span>Cần thêm 1 lần chạy xong`;
  }
  viewB.setView(viewA.view, true);
}

function renderResult(job) {
  const r = job.result;
  $("result").hidden = false;
  $("verdict").className = r.valid ? "is-valid" : "is-invalid";
  $("verdict").innerHTML = `<span class="badge">${r.valid ? "Hợp lệ" : "Không hợp lệ"}</span>`;
  const kpi = (dt, dd) => `<div class="kpi"><dt>${dt}</dt><dd>${dd}</dd></div>`;
  $("kpis").innerHTML = [
    kpi("Bộ", nf.format(r.sets)),
    kpi("Dùng vải", `${nf2.format(r.util * 100)}%`),
    kpi("Thừa", `${nf2.format(r.waste_mm2 / 1e6)} m²`),
    kpi("Giây", nf1.format(r.seconds)),
  ].join("");
  const input = S.inputs.get(job.inputKey);
  $("result-info").innerHTML = input ? fabricInfoHtml(input.problem, r.layout?.placements?.length ?? 0, r.sets) : "";
  const note = $("stopped-note");
  note.hidden = !job.stoppedEarly;
  note.textContent = job.stoppedEarly ? `Dừng sớm: ${job.stoppedEarly}` : "";
  const errs = $("errors");
  if (!r.valid && r.errors?.length) {
    errs.hidden = false;
    errs.innerHTML = `<ul>${r.errors.slice(0, 12).map((e) => `<li>${escapeHtml(e)}</li>`).join("")}</ul>`;
  } else errs.hidden = true;
}

// toolbar view controls
document.querySelectorAll('input[name="colorby"]').forEach((r) => {
  r.addEventListener("change", (e) => {
    S.colorBy = e.target.value;
    viewA.recolor(S.colorBy);
    viewB.recolor(S.colorBy);
  });
});

$("zoom-slider").addEventListener("input", (e) => {
  viewA.setZoom(sliderToZoom(e.target.value));
});
$("zoom-fit").addEventListener("click", () => viewA.fit());
$("split-toggle").addEventListener("change", (e) => {
  S.split = e.target.checked;
  renderSplit();
  renderCompare();
});

function currentOutputLayout() {
  const job = S.jobs.get(S.focusA);
  if (job?.status !== "done" || !job.result?.layout) return null;
  if (S.workingJobId === job.id) {
    return { ...job.result.layout, placements: S.workingPlacements };
  }
  return job.result.layout;
}

function exportBaseName(job) {
  const base = job.inputName.replace(/\.json$/i, "");
  return job.isImport ? `${base}_import` : `${base}_${job.lang}_${job.mode}`;
}

$("dl-json").addEventListener("click", () => {
  const job = S.jobs.get(S.focusA);
  const layout = currentOutputLayout();
  if (!job || !layout) return;
  const blob = new Blob([JSON.stringify(layout, null, 2)], { type: "application/json" });
  download(blob, `${exportBaseName(job)}.json`);
});

$("dl-btc-json").addEventListener("click", () => {
  const job = S.jobs.get(S.focusA);
  const input = job ? S.inputs.get(job.inputKey) : null;
  const layout = currentOutputLayout();
  if (!job || !input || !layout) return;
  const btcLayout = buildBtcExport(input.problem, layout.placements ?? []);
  const blob = new Blob([JSON.stringify(btcLayout, null, 2)], { type: "application/json" });
  download(blob, `${exportBaseName(job)}_btc.json`);
});

$("dl-png").addEventListener("click", async () => {
  if (replay.isPlaying) replay.skip();
  const job = S.jobs.get(S.focusA);
  if (!job?.result) return;
  const btn = $("dl-png");
  btn.disabled = true;
  try {
    const blob = await svgToPng(viewA.exportSvgString(), viewA.L, viewA.W);
    download(blob, `${exportBaseName(job)}.png`);
  } catch (err) {
    toast(err.message);
  }
  btn.disabled = false;
});

// ---------------------------------------------------------------- load layout file ("Nạp bố trí")

let importSeq = 0;

function isFiniteNum(v) {
  return typeof v === "number" && Number.isFinite(v);
}

async function handleLoadLayoutFile(file) {
  if (!file || !S.input?.problem) return;
  const problem = S.input.problem;
  let obj;
  try {
    obj = JSON.parse(await file.text());
  } catch {
    return toast("JSON bố trí không hợp lệ.");
  }
  if (!Array.isArray(obj?.placements)) {
    return toast("Tệp bố trí thiếu mảng placements.");
  }

  const pieceMap = new Map(problem.pieces.map((p) => [p.id, p]));
  const cleaned = [];
  for (let i = 0; i < obj.placements.length; i++) {
    const m = obj.placements[i];
    const pid = m?.piece_id;
    const spec = pieceMap.get(pid);
    if (!spec) {
      return toast(`Mảnh không có trong đề: ${pid ?? "?"}`);
    }
    const setId = m.set_id ?? 0;
    if (spec.radius !== undefined) {
      if (!Array.isArray(m.center) || m.center.length !== 2 || !isFiniteNum(m.center[0]) || !isFiniteNum(m.center[1])) {
        return toast(`Mảnh #${i + 1} (${pid}): thiếu center hợp lệ.`);
      }
      const entry = { piece_id: pid, set_id: setId, center: [m.center[0], m.center[1]] };
      if (isFiniteNum(m.radius)) entry.radius = m.radius;
      cleaned.push(entry);
    } else {
      const okVerts =
        Array.isArray(m.vertices) &&
        m.vertices.length >= 3 &&
        m.vertices.every((v) => Array.isArray(v) && v.length === 2 && isFiniteNum(v[0]) && isFiniteNum(v[1]));
      if (!okVerts) {
        return toast(`Mảnh #${i + 1} (${pid}): thiếu vertices hợp lệ.`);
      }
      cleaned.push({
        piece_id: pid,
        set_id: setId,
        vertices: m.vertices.map(([x, y]) => [x, y]),
      });
    }
  }

  const check = checkLayoutViolations(cleaned, problem);
  const errors = [...check.messages];
  const need = new Map(problem.pieces.map((p) => [p.id, p.quantity]));
  const bySet = new Map();
  for (const m of cleaned) {
    let counts = bySet.get(m.set_id);
    if (!counts) {
      counts = new Map();
      bySet.set(m.set_id, counts);
    }
    counts.set(m.piece_id, (counts.get(m.piece_id) ?? 0) + 1);
  }
  for (const [setId, counts] of bySet) {
    let ok = counts.size === need.size;
    if (ok) {
      for (const [pid, qty] of need) {
        if (counts.get(pid) !== qty) {
          ok = false;
          break;
        }
      }
    }
    if (!ok) errors.push(`Bộ ${setId}: thiếu hoặc thừa mảnh`);
  }

  const valid = errors.length === 0;
  const sets = valid ? bySet.size : 0;
  const setArea = problem.pieces.reduce((s, p) => s + pieceArea(p) * p.quantity, 0);
  const fabricArea = problem.L * problem.W;
  const waste_mm2 = Math.round(fabricArea - sets * setArea);
  const util = fabricArea > 0 ? (sets * setArea) / fabricArea : 0;

  const rec = {
    id: `import-${++importSeq}`,
    isImport: true,
    lang: "import",
    mode: "import",
    langLabel: "Nạp tệp",
    modeLabel: file.name,
    inputKey: S.input.key,
    inputName: S.input.name,
    status: "done",
    elapsed: 0,
    seenAt: performance.now(),
    usesTL: false,
    timeLimit: null,
    result: {
      valid,
      sets,
      waste_mm2,
      util,
      seconds: 0,
      errors,
      layout: { placements: cleaned },
    },
    error: null,
  };

  S.jobs.set(rec.id, rec);
  S.focusA = rec.id;
  renderStage();
  renderCompare();
  toast(`Đã nạp ${file.name} (${cleaned.length} mảnh).`);
}

$("load-layout-btn").addEventListener("click", () => {
  if (!S.input) return;
  $("load-layout-input").click();
});
$("load-layout-input").addEventListener("change", (e) => {
  handleLoadLayoutFile(e.target.files[0]);
  e.target.value = "";
});

// ---------------------------------------------------------------- JSON viewer

function isFlat(v) {
  return Array.isArray(v) && v.every((x) => typeof x === "number" || (Array.isArray(x) && x.every((y) => typeof y === "number")));
}
const r3 = (_, x) => (typeof x === "number" ? Math.round(x * 1000) / 1000 : x);
function formatJson(v, ind = "", round = false) {
  if (v === null || typeof v !== "object" || isFlat(v)) return JSON.stringify(v, round ? r3 : null);
  const next = ind + "  ";
  if (Array.isArray(v)) {
    if (!v.length) return "[]";
    return `[\n${v.map((x) => next + formatJson(x, next, round)).join(",\n")}\n${ind}]`;
  }
  const keys = Object.keys(v);
  const oneLine = `{${keys.map((k) => `${JSON.stringify(k)}: ${formatJson(v[k], next, round)}`).join(", ")}}`;
  if (!oneLine.includes("\n") && (ind || oneLine.length <= 160)) return oneLine;
  return `{\n${keys.map((k) => `${next}${JSON.stringify(k)}: ${formatJson(v[k], next, round)}`).join(",\n")}\n${ind}}`;
}

const ioText = { in: "", out: "" };
function showJson(which, obj, meta) {
  ioText[which] = obj ? formatJson(obj) : "";
  const text = obj ? formatJson(obj, "", true) : "";
  const cut = text.length > IO_MAX_CHARS;
  $(`io-${which}-code`).textContent = cut ? `${text.slice(0, IO_MAX_CHARS)}\n…` : text;
  $(`io-${which}-meta`).textContent = meta;
}

function renderIO() {
  const input = S.input;
  if (!input) {
    showJson("in", null, "");
    showJson("out", null, "");
    $("io-copy-out").disabled = true;
    return;
  }
  const p = input.problem;
  const qty = p.pieces.reduce((s, x) => s + x.quantity, 0);
  showJson("in", p, `${p.pieces.length}L · ${qty}M`);
  const job = S.jobs.get(S.focusA);
  const layout = currentOutputLayout();
  if (layout) {
    const edited = S.workingJobId === job.id && (S.history.isDirty || Boolean(job.isImport)) ? " · đã sửa" : "";
    showJson("out", layout, `${layout.placements?.length ?? 0}M · ${job.result.sets} bộ${edited}`);
  } else {
    showJson("out", null, "");
    $("io-out-code").textContent = "Chưa có bố cục.";
  }
  $("io-copy-out").disabled = !layout;
}

document.querySelectorAll("[data-copy]").forEach((b) => {
  b.addEventListener("click", async () => {
    const which = b.dataset.copy;
    try {
      await navigator.clipboard.writeText(ioText[which]);
      toast(which === "in" ? "Đã chép đầu vào." : "Đã chép đầu ra.");
    } catch {
      toast("Không chép được. Chọn rồi nhấn Ctrl+C.");
    }
  });
});

// ---------------------------------------------------------------- compare table

const statusRank = { done: 0, running: 1, queued: 2, cancelled: 3, error: 4 };
function sortJobs(jobs) {
  return [...jobs].sort((a, b) => {
    const ra = statusRank[a.status] ?? 5;
    const rb = statusRank[b.status] ?? 5;
    if (ra !== rb) return ra - rb;
    if (a.status !== "done") return 0;
    const va = a.result.valid ? 0 : 1;
    const vb = b.result.valid ? 0 : 1;
    return va - vb || b.result.sets - a.result.sets || b.result.util - a.result.util || a.result.seconds - b.result.seconds;
  });
}

function renderCompare() {
  const key = S.input?.key;
  const jobs = sortJobs(key ? jobsForInput(key) : []);
  $("cmp-badge").textContent = jobs.length ? String(jobs.length) : "";
  const body = $("cmp-body");
  const act = document.activeElement;
  const refocus = body.contains(act)
    ? (act.dataset.focus ? `[data-focus="${CSS.escape(act.dataset.focus)}"]` : act.dataset.b ? `[data-b="${CSS.escape(act.dataset.b)}"]` : null)
    : null;
  body.replaceChildren();
  $("cmp-empty").hidden = jobs.length > 0;
  const best = jobs.find((j) => j.status === "done" && j.result.valid) ?? jobs.find((j) => j.status === "done");
  for (const j of jobs) {
    const tr = document.createElement("tr");
    if (j.id === S.focusA) tr.setAttribute("aria-current", "true");
    if (S.split && j.id === S.focusB) tr.classList.add("is-b");
    const done = j.status === "done";
    const r = j.result;
    const isBest = best && j.id === best.id;
    const dSets = done && best && !isBest ? r.sets - best.result.sets : null;
    const delta = (v) => v == null ? "" : `<span class="delta ${v < 0 ? "neg" : v > 0 ? "pos" : ""}">${v > 0 ? "+" : v < 0 ? "−" : "±"}${nf.format(Math.abs(v))}</span>`;
    const statusTxt = { queued: "Chờ", running: "Chạy", cancelled: "Hủy", error: "Lỗi" }[j.status];
    tr.innerHTML =
      `<th scope="row"><button type="button" class="row-btn" data-focus="${escapeHtml(j.id)}">` +
      `<span class="rung-mini">${j.isImport ? "↓" : rungNo(j.mode)}</span><b>${escapeHtml(j.langLabel)}</b> ${escapeHtml(j.modeLabel)}` +
      `${j.usesTL && j.timeLimit ? `<span class="tl">${j.timeLimit}s</span>` : ""}${isBest ? '<span class="best">Nhất</span>' : ""}</button></th>` +
      `<td class="num">${done ? `<span class="big">${nf.format(r.sets)}</span>${delta(dSets)}` : "—"}</td>` +
      `<td class="bar-col">${done
        ? `<div class="ubar" style="--u:${(r.util * 100).toFixed(2)}%"><span></span></div><span class="uval">${nf2.format(r.util * 100)}%</span>`
        : `<span class="pending ${j.status}">${statusTxt}${ACTIVE.has(j.status) ? ` ${nf1.format(liveElapsed(j))}s` : ""}</span>`}</td>` +
      `<td class="num">${done ? `${nf1.format(r.seconds)}s` : ""}</td>` +
      `<td>${done ? `<span class="chip-verdict ${r.valid ? "ok" : "bad"}">${r.valid ? "Hợp lệ" : "Lỗi"}</span>` : j.status === "error" ? `<span class="err-short" title="${escapeHtml(j.error)}">${escapeHtml(j.error)}</span>` : ""}</td>` +
      `<td class="act">${S.split && done && j.id !== S.focusA ? `<button type="button" class="btn btn-quiet btn-xs" data-b="${escapeHtml(j.id)}" ${j.id === S.focusB ? 'aria-pressed="true"' : ""}>Khung B</button>` : ""}</td>`;
    body.appendChild(tr);
  }
  if (refocus) body.querySelector(refocus)?.focus();

  const others = [...S.inputs.values()].filter((i) => i.key !== key && jobsForInput(i.key).length);
  $("input-switch-wrap").hidden = others.length === 0;
  $("input-switch").innerHTML = `<option value="">Chọn…</option>` +
    others.map((i) => `<option value="${escapeHtml(i.key)}">${escapeHtml(i.name)} (${jobsForInput(i.key).length})</option>`).join("");
}

$("cmp-body").addEventListener("click", (e) => {
  const f = e.target.closest("[data-focus]");
  const b = e.target.closest("[data-b]");
  if (b) {
    S.focusB = b.dataset.b;
    renderSplit();
    renderCompare();
    return;
  }
  if (f) {
    S.focusA = f.dataset.focus;
    if (S.focusB === S.focusA) S.focusB = null;
    renderStage();
    renderCompare();
  }
});

setInterval(() => {
  if ([...S.jobs.values()].some((j) => ACTIVE.has(j.status) && j.inputKey === S.input?.key)) renderCompare();
}, 1000);

$("input-switch").addEventListener("change", (e) => {
  const input = S.inputs.get(e.target.value);
  if (!input) return;
  if (input.kind === "dataset") {
    inputTabs.activate($("tab-single"));
    selectDataset(input.id);
    renderDatasetList();
  } else {
    setInput(input);
  }
});

// ---------------------------------------------------------------- theme & init

$("theme-toggle").addEventListener("click", () => {
  const root = document.documentElement;
  const current = root.dataset.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const next = current === "dark" ? "light" : "dark";
  root.dataset.theme = next;
  store.set("bancat-theme", next);
  $("theme-toggle").setAttribute("aria-label", next === "dark" ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối");
});

// Settings popup: theme toggle and the display mode (Demo, or Làm màu with a Play button that runs a decorative show).
const settingsBtn = $("settings-btn");
const settingsPop = $("settings-pop");
function setSettingsOpen(open) {
  settingsPop.hidden = !open;
  settingsBtn.setAttribute("aria-expanded", String(open));
}
settingsBtn.addEventListener("click", () => setSettingsOpen(settingsPop.hidden));
document.addEventListener("click", (e) => {
  if (!settingsPop.hidden && !e.target.closest(".settings-wrap")) setSettingsOpen(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !settingsPop.hidden) { setSettingsOpen(false); settingsBtn.focus(); }
});
$(store.get("bancat-view") === "show" ? "view-show" : "view-demo").checked = true;
const show = initShow({ button: $("show-play"), isBusy: () => !$("live").hidden });
function applyViewMode() {
  const on = $("view-show").checked;
  document.body.dataset.view = on ? "show" : "demo";
  if (!on) show.stop();
}
applyViewMode();
for (const id of ["view-demo", "view-show"]) {
  $(id).addEventListener("change", () => {
    store.set("bancat-view", $("view-show").checked ? "show" : "demo");
    applyViewMode();
  });
}
// The show never runs while a solver job is active: Play is greyed out and stops any show that is on.
new MutationObserver(() => {
  const busy = !$("live").hidden;
  $("show-play").disabled = busy;
  $("show-play").title = busy ? "Chờ chạy xong rồi hãy phát" : "Phát màn trình diễn trang trí";
  if (busy) show.stop();
}).observe($("live"), { attributes: true, attributeFilter: ["hidden"] });

$("retry-btn").addEventListener("click", connect);

viewA.render(null);
connect();
