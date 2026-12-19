// Bàn cắt: demo page. Everything about languages, modes, limits and time values comes from GET /api/config.

import { api, ApiError } from "./api.js";
import { validateProblem, problemStats, pieceThumbnail, typeColor, hashText } from "./geometry.js";
import { FabricView, escapeHtml, svgToPng } from "./fabric.js";

const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat("vi-VN");
const nf1 = new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const POLL_MS = 500;
const RETRY_MS = 3000;
const MAX_LIST = 2000; // the public dataset has 1000 files: show all of them
const ACTIVE = new Set(["queued", "running"]);

const S = {
  config: null,
  ladder: [], // union of mode ids across languages, in config order: [{id, label}]
  lang: null,
  mode: null,
  timeLimit: null,
  datasets: [],
  input: null, // { key, kind: "dataset"|"upload", id?, name, problem }
  inputs: new Map(), // key -> input, for inputs used in this session
  jobs: new Map(), // job_id -> record
  focusA: null,
  focusB: null,
  split: false,
  colorBy: "type",
  online: false,
};

// ---------------------------------------------------------------- helpers

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

let toastTimer;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3200);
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
const fmtSec = (s) => `${nf1.format(s)} giây`;

function jobsForInput(key) {
  return [...S.jobs.values()].filter((j) => j.inputKey === key);
}

// ---------------------------------------------------------------- views

const tooltip = $("tooltip");
let syncing = false;
function onViewChange(view, src) {
  if (syncing || !S.split) return;
  syncing = true;
  (src === viewA ? viewB : viewA).setView(view, true);
  syncing = false;
}
function onPieceSelect(setId, src) {
  src.setHighlight(setId);
}
const viewA = new FabricView($("mat-a"), { tooltip, onViewChange, onPieceSelect });
const viewB = new FabricView($("mat-b"), { tooltip, onViewChange, onPieceSelect });

// ---------------------------------------------------------------- connection

let retryTimer;
async function connect() {
  clearTimeout(retryTimer);
  setServer("pending", "Đang tìm máy chủ…");
  try {
    const cfg = await api.config();
    S.config = cfg;
    S.online = true;
    setServer("ok", "Máy chủ sẵn sàng");
    $("offline").hidden = true;
    applyConfig();
    loadDatasets();
  } catch (err) {
    S.online = false;
    setServer("down", "Chưa kết nối máy chủ");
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

function applyConfig() {
  const cfg = S.config;
  const { L, W } = cfg.fabric;
  document.querySelectorAll("[data-fabric-size]").forEach((el) => (el.textContent = `${nf.format(L)} × ${nf.format(W)}`));
  viewA.setFabric(L, W);
  viewB.setFabric(L, W);

  S.ladder = [];
  for (const lang of cfg.languages) {
    for (const m of lang.modes) if (!S.ladder.some((r) => r.id === m.id)) S.ladder.push({ id: m.id, label: m.label });
  }
  const tl = cfg.time_limits;
  S.timeLimit = clampTime(Number(store.get("bancat-time")) || tl.default);
  $("dz-limit").textContent = `JSON có mảng pieces, tối đa ${nf.format(Math.round(cfg.limits.max_upload_bytes / 1000))} kB`;
  $("run-note").textContent = `Máy chủ chạy tối đa ${cfg.limits.max_parallel_runs} lần cùng lúc. Lần chạy thêm sẽ chờ lượt.`;

  const savedLang = store.get("bancat-lang");
  selectLang(langOf(savedLang) ? savedLang : cfg.languages[0]?.id, store.get("bancat-mode"));
  buildTimeControl();
}

const clampTime = (v) => {
  const tl = S.config.time_limits;
  return Math.min(tl.max, Math.max(tl.min, Math.round(v)));
};

// ---------------------------------------------------------------- step 1 and 2

function renderLangs() {
  const box = $("lang-list");
  box.querySelectorAll(".lang").forEach((n) => n.remove());
  for (const lang of S.config.languages) {
    const lab = document.createElement("label");
    lab.className = "lang";
    const rungs = S.ladder.map((r) => `<i class="${lang.modes.some((m) => m.id === r.id) ? "on" : ""}"></i>`).join("");
    lab.innerHTML = `<input type="radio" name="lang" value="${escapeHtml(lang.id)}" ${lang.id === S.lang ? "checked" : ""}>
      <span class="lang-name">${escapeHtml(lang.label)}</span>
      <span class="lang-meta">${lang.modes.length} chế độ</span>
      <span class="lang-rungs" aria-hidden="true">${rungs}</span>`;
    box.appendChild(lab);
  }
}

function renderModes() {
  const box = $("mode-list");
  box.querySelectorAll(".rung").forEach((n) => n.remove());
  const lang = langOf(S.lang);
  S.ladder.forEach((r, i) => {
    const m = lang.modes.find((x) => x.id === r.id);
    const lab = document.createElement("label");
    lab.className = "rung" + (m ? "" : " is-off");
    lab.style.setProperty("--rung", i);
    const desc = m ? m.description : `${lang.label} chưa có chế độ này.`;
    lab.innerHTML = `<input type="radio" name="mode" value="${escapeHtml(r.id)}" ${m ? "" : "disabled"} ${m && r.id === S.mode ? "checked" : ""}>
      <span class="rung-no">${i + 2}</span>
      <span class="rung-body"><span class="rung-label">${escapeHtml(m ? m.label : r.label)}</span>
      <span class="rung-desc">${escapeHtml(desc)}</span></span>
      ${m?.uses_time_limit ? '<span class="rung-tag">có giới hạn giờ</span>' : ""}`;
    box.appendChild(lab);
  });
}

function selectLang(langId, preferMode) {
  if (!langOf(langId)) return;
  S.lang = langId;
  store.set("bancat-lang", langId);
  const lang = langOf(langId);
  const keep = [preferMode, S.mode].find((m) => m && lang.modes.some((x) => x.id === m));
  S.mode = keep ?? lang.modes[0]?.id ?? null;
  store.set("bancat-mode", S.mode ?? "");
  renderLangs();
  renderModes();
  updateTimeVisibility();
  refreshRunButton();
}

function selectMode(modeId) {
  S.mode = modeId;
  store.set("bancat-mode", modeId);
  updateTimeVisibility();
  refreshRunButton();
}

$("lang-list").addEventListener("change", (e) => {
  if (e.target.name === "lang") selectLang(e.target.value);
  $("lang-list").querySelector(`input[value="${CSS.escape(S.lang)}"]`)?.focus();
});
$("mode-list").addEventListener("change", (e) => e.target.name === "mode" && selectMode(e.target.value));

// ---------------------------------------------------------------- time limit

function buildTimeControl() {
  const tl = S.config.time_limits;
  const range = $("time-range");
  Object.assign(range, { min: tl.min, max: tl.max, step: 1, value: S.timeLimit });
  const box = $("time-presets");
  box.replaceChildren();
  for (const p of tl.presets) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.dataset.value = p;
    b.textContent = `${p} giây`;
    box.appendChild(b);
  }
  syncTime();
}

function syncTime() {
  $("time-range").value = S.timeLimit;
  $("time-out").textContent = `${S.timeLimit} giây`;
  $("time-range").setAttribute("aria-valuetext", `${S.timeLimit} giây`);
  $("time-presets").querySelectorAll(".chip").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.value === S.timeLimit)));
  refreshRunButton();
}

function updateTimeVisibility() {
  $("step-time").hidden = !modeOf(S.lang, S.mode)?.uses_time_limit;
}

$("time-range").addEventListener("input", (e) => {
  S.timeLimit = clampTime(+e.target.value);
  store.set("bancat-time", S.timeLimit);
  syncTime();
});
$("time-presets").addEventListener("click", (e) => {
  const b = e.target.closest(".chip");
  if (!b) return;
  S.timeLimit = clampTime(+b.dataset.value);
  store.set("bancat-time", S.timeLimit);
  syncTime();
});

// ---------------------------------------------------------------- input: dataset picker

async function loadDatasets() {
  try {
    const data = await api.datasets();
    S.datasets = data.files ?? [];
    renderDatasetList();
    const saved = store.get("bancat-ds");
    if (!S.input) {
      const pick = S.datasets.find((d) => d.id === saved) ?? S.datasets[0];
      if (pick) selectDataset(pick.id, false);
    }
  } catch (err) {
    $("ds-count").textContent = `Không tải được danh sách đề: ${err.message}`;
  }
}

function filteredDatasets() {
  const q = $("ds-search").value.trim().toLowerCase();
  const digits = q.replace(/\D/g, "");
  let list = S.datasets.filter((d) => !q || d.id.toLowerCase().includes(q) || (digits && d.id.replace(/\D/g, "").replace(/^0+/, "").includes(digits.replace(/^0+/, "") || "0")));
  const sort = $("ds-sort").value;
  const by = { "pieces-desc": (a, b) => b.pieces - a.pieces, "pieces-asc": (a, b) => a.pieces - b.pieces, "types-desc": (a, b) => b.types - a.types };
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
    lab.innerHTML = `<input type="radio" name="ds" value="${escapeHtml(d.id)}" ${sel ? "checked" : ""}>
      <span class="ds-id">${escapeHtml(d.id)}</span><span class="ds-meta">${d.types} loại, ${d.pieces} mảnh</span>`;
    frag.appendChild(lab);
  }
  box.appendChild(frag);
  $("ds-count").textContent = list.length === 0
    ? "Không có đề khớp. Thử mã khác."
    : list.length > shown.length
      ? `Hiện ${shown.length} trên ${nf.format(list.length)} đề khớp. Gõ mã để thu hẹp.`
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
    el?.closest(".ds")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
});

const problemCache = new Map();
let selectSeq = 0;
async function selectDataset(id, remember = true) {
  const seq = ++selectSeq;
  if (remember) store.set("bancat-ds", id);
  const key = `ds:${id}`;
  try {
    let problem = problemCache.get(id);
    if (!problem) {
      problem = await api.dataset(id);
      problemCache.set(id, problem);
    }
    if (seq !== selectSeq) return;
    setInput({ key, kind: "dataset", id, name: id, problem });
  } catch (err) {
    toast(`Không tải được đề ${id}: ${err.message}`);
  }
}

// ---------------------------------------------------------------- input: upload

function showUploadMsg(lines, ok = false) {
  const box = $("upload-msg");
  box.hidden = !lines;
  box.classList.toggle("is-ok", ok);
  box.innerHTML = lines ? `<ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>` : "";
}

async function handleFile(file) {
  if (!file) return;
  const max = S.config?.limits.max_upload_bytes ?? Infinity;
  if (file.size > max) {
    return showUploadMsg([`Tệp nặng ${nf.format(Math.round(file.size / 1000))} kB, vượt giới hạn ${nf.format(Math.round(max / 1000))} kB.`]);
  }
  let obj;
  const text = await file.text();
  try {
    obj = JSON.parse(text);
  } catch {
    return showUploadMsg(["Tệp không phải JSON hợp lệ."]);
  }
  const v = validateProblem(obj, S.config?.fabric);
  if (!v.ok) return showUploadMsg(v.errors);
  const key = `up:${hashText(text)}`;
  showUploadMsg([`Đã nạp ${file.name}: ${v.problem.pieces.length} loại mảnh.`], true);
  $("ds-list").querySelectorAll("input:checked").forEach((i) => (i.checked = false));
  setInput({ key, kind: "upload", name: file.name, problem: v.problem });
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

// ---------------------------------------------------------------- input: mixed styles

const MIX_MIN = 2;
const MIX_MAX = 5;

function syncMixRows() {
  const rows = [...$("mix-rows").querySelectorAll(".mix-row")];
  rows.forEach((row, i) => {
    const label = String.fromCharCode(65 + i);
    row.querySelector(".mix-prefix").textContent = label;
    row.querySelector(".mix-id").setAttribute("aria-label", `Mã đề ${label}`);
    row.querySelector(".mix-ratio").setAttribute("aria-label", `Tỉ lệ ${label}`);
    row.querySelector(".mix-rm").disabled = rows.length <= MIX_MIN;
  });
  $("mix-add").disabled = rows.length >= MIX_MAX;
}

function addMixRow() {
  if ($("mix-rows").children.length >= MIX_MAX) return;
  const row = document.createElement("div");
  row.className = "mix-row";
  row.innerHTML = `<span class="mix-prefix" aria-hidden="true"></span>
    <input type="text" class="mix-id" placeholder="set_000005" autocomplete="off" spellcheck="false">
    <input type="number" class="mix-ratio" min="1" step="1" inputmode="numeric" placeholder="1">
    <button type="button" class="btn btn-quiet btn-sm mix-rm" title="Xóa dòng" aria-label="Xóa dòng">×</button>`;
  row.querySelector(".mix-rm").addEventListener("click", () => {
    if ($("mix-rows").children.length <= MIX_MIN) return;
    row.remove();
    syncMixRows();
  });
  $("mix-rows").appendChild(row);
  syncMixRows();
}

async function handleMixLoad() {
  const entries = [];
  const errors = [];
  [...$("mix-rows").querySelectorAll(".mix-row")].forEach((row, i) => {
    const id = row.querySelector(".mix-id").value.trim();
    const rawRatio = row.querySelector(".mix-ratio").value.trim();
    if (!id) {
      if (rawRatio) errors.push(`Dòng ${String.fromCharCode(65 + i)}: có nhập tỉ lệ nhưng thiếu mã đề.`);
      return;
    }
    const ratio = rawRatio === "" ? 1 : Number(rawRatio);
    if (!Number.isInteger(ratio) || ratio < 1) {
      errors.push(`Dòng ${String.fromCharCode(65 + i)} (${id}): tỉ lệ phải là số nguyên dương.`);
      return;
    }
    entries.push({ id, ratio });
  });
  if (errors.length) return showUploadMsg(errors);
  if (entries.length < MIX_MIN || entries.length > MIX_MAX) {
    return showUploadMsg([`Cần nhập từ ${MIX_MIN} đến ${MIX_MAX} mã đề.`]);
  }
  const btn = $("mix-load");
  btn.disabled = true;
  try {
    const datasets = [];
    for (const e of entries) {
      try {
        datasets.push(await api.dataset(e.id));
      } catch (err) {
        return showUploadMsg([`Không tải được đề ${e.id}: ${err.message}`]);
      }
    }
    const first = datasets[0];
    const pieces = [];
    entries.forEach((e, i) => {
      const prefix = String.fromCharCode(65 + i);
      const src = datasets[i];
      if (!Array.isArray(src?.pieces)) {
        errors.push(`Đề ${e.id}: thiếu mảng "pieces".`);
        return;
      }
      for (const p of src.pieces) {
        pieces.push({ ...p, id: `${prefix}:${p.id}`, quantity: p.quantity * e.ratio });
      }
    });
    if (errors.length) return showUploadMsg(errors);
    const merged = { L: first.L, W: first.W, pieces };
    const v = validateProblem(merged, S.config?.fabric);
    if (!v.ok) return showUploadMsg(v.errors);
    const name = `mix_${entries.map((e) => (e.ratio === 1 ? e.id : `${e.id}x${e.ratio}`)).join("+")}`;
    const key = `up:${hashText(JSON.stringify(v.problem))}`;
    showUploadMsg([`Đã trộn ${entries.length} đề (${name}): ${v.problem.pieces.length} loại mảnh.`], true);
    $("ds-list").querySelectorAll("input:checked").forEach((i) => (i.checked = false));
    setInput({ key, kind: "upload", name, problem: v.problem });
  } finally {
    btn.disabled = false;
  }
}

addMixRow();
addMixRow();
$("mix-add").addEventListener("click", addMixRow);
$("mix-load").addEventListener("click", handleMixLoad);

// tabs
const tabs = [$("tab-ds"), $("tab-up")];
function selectTab(tab) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute("aria-controls")).hidden = !on;
  }
}
tabs.forEach((t, i) => {
  t.addEventListener("click", () => selectTab(t));
  t.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    selectTab(next);
    next.focus();
  });
});

// ---------------------------------------------------------------- input selection + preview

function setInput(input) {
  const changed = S.input?.key !== input.key;
  S.input = input;
  S.inputs.set(input.key, input);
  renderPreview();
  if (changed) {
    const jobs = jobsForInput(input.key);
    const best = sortJobs(jobs)[0];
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
  $("preview-stats").textContent =
    `${st.types} loại, ${st.pieces} mảnh mỗi bộ. Một bộ chiếm ${nf2.format(st.setArea / 1e6)} m², tấm vải ${nf2.format(st.fabricArea / 1e6)} m², nên tối đa lý thuyết ${nf.format(st.maxSets)} bộ.`;
  const ul = $("thumbs");
  ul.replaceChildren();
  problem.pieces.forEach((p, i) => {
    const li = document.createElement("li");
    li.appendChild(pieceThumbnail(p, typeColor(i)));
    const cap = document.createElement("span");
    cap.innerHTML = `${escapeHtml(p.id)} <b>×${p.quantity}</b>`;
    li.appendChild(cap);
    li.title = `${p.id}, ${p.quantity} mảnh mỗi bộ`;
    ul.appendChild(li);
  });
}

// ---------------------------------------------------------------- running

function refreshRunButton() {
  const btn = $("run-btn");
  const lang = langOf(S.lang);
  const mode = modeOf(S.lang, S.mode);
  const ready = S.online && lang && mode && S.input;
  btn.disabled = !ready;
  $("run-all-btn").disabled = !(S.online && S.input);
  if (!S.online) $("run-label").textContent = "Chờ máy chủ";
  else if (!S.input) $("run-label").textContent = "Chọn đề để chạy";
  else if (ready) {
    const extra = mode.uses_time_limit ? `, tối đa ${S.timeLimit} giây` : "";
    $("run-label").innerHTML = `Chạy <span class="run-what">${escapeHtml(lang.label)}, ${escapeHtml(mode.label)}${extra}</span>`;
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
  const sync = S.config.run_mode === "sync";
  const makeRec = (id) => ({
    id, lang: langId, mode: modeId, langLabel: langOf(langId).label, modeLabel: mode.label,
    inputKey: input.key, inputName: input.name, status: sync ? "running" : "queued", elapsed: 0, seenAt: performance.now(),
    usesTL: !!mode.uses_time_limit, timeLimit: mode.uses_time_limit ? S.timeLimit : null, result: null, error: null,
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
      // Serverless back-end: one request runs the CLI and returns the finished job.
      const rec = makeRec(`sync-${++syncSeq}`);
      show(rec);
      const t0 = performance.now();
      const tick = setInterval(() => { rec.elapsed = (performance.now() - t0) / 1000; rec.seenAt = performance.now(); renderStage(); }, 500);
      try {
        const { job } = await api.startRun(payload);
        rec.status = job.status;
        rec.elapsed = job.elapsed ?? rec.elapsed;
        if (job.time_limit != null && rec.usesTL) rec.timeLimit = job.time_limit;
        if (job.status === "done") rec.result = job.result;
        else rec.error = job.error || "Lần chạy lỗi, máy chủ không gửi chi tiết.";
      } catch (err) {
        rec.status = "error";
        rec.error = err.unreachable ? "Mất kết nối máy chủ (có thể function hết thời gian tối đa)." : err.message;
      } finally {
        clearInterval(tick);
      }
      renderStage();
      renderCompare();
      onJobFinished(rec);
      return rec;
    }
    const { job_id } = await api.startRun(payload);
    const rec = makeRec(job_id);
    show(rec);
    ensurePolling();
    return rec;
  } catch (err) {
    showRunError(err.unreachable ? "Mất kết nối máy chủ khi gửi lần chạy." : `Máy chủ từ chối lần chạy: ${err.message}`);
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
  // keep a finished layout on screen; otherwise follow the first queued run
  let first = S.jobs.get(S.focusA)?.status !== "done";
  let n = 0;
  for (const [l, m] of combos) {
    const rec = await startRun(l, m, { focus: first });
    if (rec) { n++; first = false; }
  }
  btn.disabled = false;
  if (n) toast(`Đã gửi ${n} lần chạy. Bảng so sánh tự điền khi có kết quả.`);
});

$("cancel-btn").addEventListener("click", async () => {
  const job = S.jobs.get(S.focusA);
  if (!job || !ACTIVE.has(job.status)) return;
  if (S.config.run_mode === "sync") { toast("Chế độ serverless không hủy được lần chạy đang xử lý."); return; }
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
      const d = await api.run(job.id);
      const was = job.status;
      job.status = d.status;
      job.elapsed = d.elapsed ?? job.elapsed;
      job.seenAt = performance.now();
      if (d.time_limit != null && job.usesTL) job.timeLimit = d.time_limit;
      if (d.status === "done") job.result = d.result;
      if (d.status === "error") job.error = d.error || "Lần chạy lỗi, máy chủ không gửi chi tiết.";
      if (was !== job.status) {
        if (!ACTIVE.has(job.status)) onJobFinished(job);
        renderStage();
        renderCompare();
      }
      if (!S.online) regained();
    } catch (err) {
      if (err.unreachable) lostConnection();
      else if (err.status === 404) {
        job.status = "error";
        job.error = "Máy chủ không còn giữ lần chạy này (có thể đã khởi động lại).";
        renderStage();
        renderCompare();
      }
    } finally {
      inFlight.delete(job.id);
    }
  }));
}

function onJobFinished(job) {
  if (job.inputKey !== S.input?.key) return;
  if (job.id !== S.focusA) {
    const label = `${job.langLabel}, ${job.modeLabel}`;
    toast(job.status === "done" ? `${label} xong: ${job.result.sets} bộ.` : `${label}: ${job.status === "error" ? "lỗi" : "đã hủy"}.`);
  }
}

function lostConnection() {
  if (!S.online) return;
  S.online = false;
  setServer("down", "Mất kết nối, đang thử lại");
  refreshRunButton();
}
function regained() {
  S.online = true;
  setServer("ok", "Máy chủ sẵn sàng");
  refreshRunButton();
}

// live ticker: interpolates elapsed between polls
setInterval(() => {
  const job = S.jobs.get(S.focusA);
  if (job && ACTIVE.has(job.status)) renderLive(job);
}, 100);

function liveElapsed(job) {
  return job.status === "running" ? job.elapsed + (performance.now() - job.seenAt) / 1000 : job.elapsed;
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
  const ahead = [...S.jobs.values()].filter((j) => j.status === "running").length;
  $("live-text").innerHTML = queued
    ? `<b>${escapeHtml(job.langLabel)}, ${escapeHtml(job.modeLabel)}</b> đang chờ lượt. ${ahead} lần chạy khác đang chiếm máy.`
    : `<b>${escapeHtml(job.langLabel)}, ${escapeHtml(job.modeLabel)}</b> đang xếp ${escapeHtml(job.inputName)}.`;
  const track = $("live-track");
  if (job.usesTL && job.timeLimit) {
    const frac = Math.min(1, t / job.timeLimit);
    $("live-time").textContent = `${nf1.format(t)} / ${job.timeLimit} giây`;
    track.classList.remove("is-indeterminate");
    $("live-bar").style.width = `${(frac * 100).toFixed(1)}%`;
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", String(job.timeLimit));
    track.setAttribute("aria-valuenow", t.toFixed(0));
    viewA.setProgress(queued ? null : frac);
  } else {
    $("live-time").textContent = `${nf1.format(t)} giây`;
    track.classList.add("is-indeterminate");
    $("live-bar").style.width = "";
    track.removeAttribute("aria-valuenow");
    viewA.setProgress(null);
  }
}

// ---------------------------------------------------------------- stage

function viewData(job) {
  const input = S.inputs.get(job.inputKey);
  return { problem: input.problem, placements: job.result.layout?.placements ?? [], colorBy: S.colorBy, label: `${job.langLabel}, ${job.modeLabel}` };
}

function renderStage() {
  const jobA = S.jobs.get(S.focusA);
  const input = S.input;
  const sub = $("stage-sub");
  $("run-error").hidden = true;
  renderLive(jobA);

  if (!input) {
    viewA.render(null);
    $("result").hidden = true;
    $("cap-a").textContent = "";
    return;
  }
  if (!jobA) {
    viewA.render(null);
    $("result").hidden = true;
    $("stage-title").textContent = input.name;
    sub.textContent = "Chưa chạy. Bấm nút chạy ở cột trái.";
    $("cap-a").textContent = "";
  } else {
    $("stage-title").textContent = input.name;
    if (jobA.status === "done") {
      viewA.render(viewData(jobA));
      sub.textContent = `${jobA.langLabel}, ${jobA.modeLabel}. ${jobA.result.layout?.placements?.length ?? 0} mảnh đã đặt.`;
      renderResult(jobA);
    } else {
      viewA.render(null);
      $("result").hidden = true;
      if (ACTIVE.has(jobA.status)) sub.textContent = "Đường phấn trên vải cho biết thời gian đã dùng so với giới hạn.";
      else if (jobA.status === "cancelled") sub.textContent = `${jobA.langLabel}, ${jobA.modeLabel}: đã hủy.`;
      else {
        sub.textContent = `${jobA.langLabel}, ${jobA.modeLabel}: lần chạy lỗi.`;
        const timeout = /time|giờ|quá hạn/i.test(jobA.error ?? "");
        showRunError(`${timeout ? "Hết thời gian. " : ""}${jobA.error}`);
      }
    }
    $("cap-a").innerHTML = jobA.status === "done" ? `<span class="cap-key">A</span>${escapeHtml(jobA.langLabel)}, ${escapeHtml(jobA.modeLabel)}` : "";
  }
  renderSplit();
  renderIO();
}

// ---------------------------------------------------------------- JSON input and output

const IO_MAX_CHARS = 300000; // longer text is cut in the view; copy and download still give the whole file

// Arrays of numbers and of number pairs stay on one line, so a vertex list reads as one row.
function isFlat(v) {
  return Array.isArray(v) && v.every((x) => typeof x === "number" || (Array.isArray(x) && x.every((y) => typeof y === "number")));
}
// round = true shortens numbers to 3 decimals for the view only.
const r3 = (k, x) => (typeof x === "number" ? Math.round(x * 1000) / 1000 : x);
function formatJson(v, ind = "", round = false) {
  if (v === null || typeof v !== "object" || isFlat(v)) return JSON.stringify(v, round ? r3 : null);
  const next = ind + "  ";
  if (Array.isArray(v)) {
    if (!v.length) return "[]";
    return `[\n${v.map((x) => next + formatJson(x, next, round)).join(",\n")}\n${ind}]`;
  }
  const keys = Object.keys(v);
  const oneLine = `{${keys.map((k) => `${JSON.stringify(k)}: ${formatJson(v[k], next, round)}`).join(", ")}}`;
  // An object of plain values (one piece, one placement) stays on one line, however long.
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
  $(`io-${which}-note`).textContent = cut
    ? `Đang hiện ${nf.format(IO_MAX_CHARS)} trên ${nf.format(text.length)} ký tự, số làm tròn 3 chữ số. Chép hoặc tải tệp để có đủ.`
    : text ? "Số hiện làm tròn 3 chữ số thập phân. Chép hoặc tải tệp giữ số đầy đủ." : "";
}
function renderIO() {
  const input = S.input;
  $("io").hidden = !input;
  if (!input) return;
  const p = input.problem;
  const qty = p.pieces.reduce((s, x) => s + x.quantity, 0);
  showJson("in", p, `${nf.format(p.pieces.length)} loại, ${nf.format(qty)} mảnh mỗi bộ`);
  const job = S.jobs.get(S.focusA);
  const layout = job?.status === "done" ? job.result.layout : null;
  if (layout) {
    showJson("out", layout, `${nf.format(layout.placements?.length ?? 0)} mảnh, ${nf.format(job.result.sets)} bộ`);
  } else {
    showJson("out", null, "");
    $("io-out-code").textContent = "Chưa có bố cục. Bấm nút chạy để có đầu ra.";
  }
  $("io-copy-out").disabled = !layout;
}
document.querySelectorAll("[data-copy]").forEach((b) =>
  b.addEventListener("click", async () => {
    const which = b.dataset.copy;
    try {
      await navigator.clipboard.writeText(ioText[which]);
      toast(which === "in" ? "Đã chép JSON đầu vào." : "Đã chép JSON đầu ra.");
    } catch {
      toast("Trình duyệt không cho chép. Chọn chữ trong khung rồi bấm Ctrl + C.");
    }
  }),
);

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
    viewB.render(viewData(jobB));
    $("cap-b").innerHTML = `<span class="cap-key">B</span>${escapeHtml(jobB.langLabel)}, ${escapeHtml(jobB.modeLabel)}, ${jobB.result.sets} bộ`;
  } else {
    viewB.render(null);
    $("cap-b").innerHTML = `<span class="cap-key">B</span>Cần thêm một lần chạy xong để so sánh.`;
  }
  viewB.setView(viewA.view, true);
}

function renderResult(job) {
  const r = job.result;
  const input = S.inputs.get(job.inputKey);
  const st = problemStats(input.problem);
  $("result").hidden = false;
  $("verdict").className = `verdict ${r.valid ? "is-valid" : "is-invalid"}`;
  $("verdict").innerHTML = r.valid
    ? `<span class="badge">Hợp lệ</span><span>Bộ kiểm tra <code>kiem_tra.py</code> chấp nhận bố cục này.</span>`
    : `<span class="badge">Không hợp lệ</span><span>Bộ kiểm tra <code>kiem_tra.py</code> từ chối bố cục này.</span>`;
  const kpi = (label, value, note = "") => `<div class="kpi"><dt>${label}</dt><dd><span class="kpi-v">${value}</span>${note ? `<span class="kpi-n">${note}</span>` : ""}</dd></div>`;
  $("kpis").innerHTML = [
    kpi("Số bộ", nf.format(r.sets), `trên tối đa lý thuyết ${nf.format(st.maxSets)}`),
    kpi("Tỉ lệ dùng vải", `${nf2.format(r.util * 100)}<small>%</small>`, "diện tích mảnh chia diện tích vải"),
    kpi("Vải thừa", `${nf2.format(r.waste_mm2 / 1e6)}<small>m²</small>`, `${nf.format(Math.round(r.waste_mm2))} mm²`),
    kpi("Thời gian", `${nf1.format(r.seconds)}<small>giây</small>`, job.usesTL && job.timeLimit ? `giới hạn ${job.timeLimit} giây` : "không giới hạn riêng"),
  ].join("");
  const errs = $("errors");
  if (!r.valid && r.errors?.length) {
    errs.hidden = false;
    errs.innerHTML = `<h3>Lỗi bộ kiểm tra báo</h3><ul>${r.errors.slice(0, 20).map((e) => `<li>${escapeHtml(e)}</li>`).join("")}</ul>${r.errors.length > 20 ? `<p>Và ${r.errors.length - 20} lỗi khác.</p>` : ""}`;
  } else errs.hidden = true;
  $("export-note").textContent = `PNG ${nf.format(input.problem.L)} × ${nf.format(input.problem.W)} px, 1 px bằng 1 mm.`;
}

document.querySelectorAll('input[name="colorby"]').forEach((r) =>
  r.addEventListener("change", (e) => {
    S.colorBy = e.target.value;
    viewA.recolor(S.colorBy);
    viewB.recolor(S.colorBy);
  }),
);
document.querySelectorAll("[data-zoom]").forEach((b) =>
  b.addEventListener("click", () => {
    const z = b.dataset.zoom;
    if (z === "fit") viewA.fit();
    else viewA.zoomBy(z === "in" ? 1.5 : 1 / 1.5);
  }),
);
$("split-toggle").addEventListener("change", (e) => {
  S.split = e.target.checked;
  renderSplit();
  renderCompare();
});

$("dl-json").addEventListener("click", () => {
  const job = S.jobs.get(S.focusA);
  if (!job?.result?.layout) return;
  const blob = new Blob([JSON.stringify(job.result.layout, null, 2)], { type: "application/json" });
  download(blob, `${job.inputName.replace(/\.json$/i, "")}_${job.lang}_${job.mode}.json`);
});
$("dl-png").addEventListener("click", async () => {
  const job = S.jobs.get(S.focusA);
  if (!job?.result) return;
  const btn = $("dl-png");
  btn.disabled = true;
  try {
    const blob = await svgToPng(viewA.exportSvgString(), viewA.L, viewA.W);
    download(blob, `${job.inputName.replace(/\.json$/i, "")}_${job.lang}_${job.mode}_1to1.png`);
  } catch (err) {
    toast(err.message);
  }
  btn.disabled = false;
});

// ---------------------------------------------------------------- compare

const statusRank = { done: 0, running: 1, queued: 2, cancelled: 3, error: 4 };
function sortJobs(jobs) {
  return [...jobs].sort((a, b) => {
    const ra = statusRank[a.status] ?? 5, rb = statusRank[b.status] ?? 5;
    if (ra !== rb) return ra - rb;
    if (a.status !== "done") return 0;
    const va = a.result.valid ? 0 : 1, vb = b.result.valid ? 0 : 1;
    return va - vb || b.result.sets - a.result.sets || b.result.util - a.result.util || a.result.seconds - b.result.seconds;
  });
}

function renderCompare() {
  const key = S.input?.key;
  const jobs = sortJobs(key ? jobsForInput(key) : []);
  const body = $("cmp-body");
  // keep keyboard focus across the periodic re-render
  const act = document.activeElement;
  const refocus = body.contains(act) ? (act.dataset.focus ? `[data-focus="${CSS.escape(act.dataset.focus)}"]` : act.dataset.b ? `[data-b="${CSS.escape(act.dataset.b)}"]` : null) : null;
  body.replaceChildren();
  $("cmp-empty").hidden = jobs.length > 0;
  $("compare-sub").textContent = S.input
    ? `Đề ${S.input.name}. Tốt nhất ở trên: hợp lệ, nhiều bộ, rồi tỉ lệ vải cao.`
    : "Các lần chạy trong phiên này hiện ở đây, tốt nhất ở trên.";
  const best = jobs.find((j) => j.status === "done" && j.result.valid) ?? jobs.find((j) => j.status === "done");
  for (const j of jobs) {
    const tr = document.createElement("tr");
    if (j.id === S.focusA) tr.setAttribute("aria-current", "true");
    if (S.split && j.id === S.focusB) tr.classList.add("is-b");
    const done = j.status === "done";
    const r = j.result;
    const isBest = best && j.id === best.id;
    const dSets = done && best && !isBest ? r.sets - best.result.sets : null;
    const dUtil = done && best && !isBest ? (r.util - best.result.util) * 100 : null;
    const delta = (v, unit, digits) => v == null ? "" : `<span class="delta ${v < 0 ? "neg" : v > 0 ? "pos" : ""}">${v > 0 ? "+" : v < 0 ? "−" : "±"}${digits ? nf2.format(Math.abs(v)) : nf.format(Math.abs(v))}${unit}</span>`;
    const statusTxt = { queued: "Đang chờ", running: "Đang chạy", cancelled: "Đã hủy", error: "Lỗi" }[j.status];
    tr.innerHTML = `
      <th scope="row"><button type="button" class="row-btn" data-focus="${escapeHtml(j.id)}">
        <span class="rung-mini">${rungNo(j.mode)}</span><b>${escapeHtml(j.langLabel)}</b> ${escapeHtml(j.modeLabel)}
        ${j.usesTL && j.timeLimit ? `<span class="tl">${j.timeLimit} giây</span>` : ""}${isBest ? '<span class="best">Tốt nhất</span>' : ""}</button></th>
      <td class="num">${done ? `<span class="big">${nf.format(r.sets)}</span>${delta(dSets, "", false)}` : "—"}</td>
      <td class="bar-col">${done
        ? `<div class="ubar" style="--u:${(r.util * 100).toFixed(2)}%"><span></span></div><span class="uval">${nf2.format(r.util * 100)}%</span>${delta(dUtil, " điểm", true)}`
        : `<span class="pending ${j.status}">${statusTxt}${ACTIVE.has(j.status) ? ` ${nf1.format(liveElapsed(j))} giây` : ""}</span>`}</td>
      <td class="num">${done ? `${nf1.format(r.seconds)} giây` : ""}</td>
      <td>${done ? `<span class="chip-verdict ${r.valid ? "ok" : "bad"}">${r.valid ? "Hợp lệ" : "Không hợp lệ"}</span>` : j.status === "error" ? `<span class="err-short" title="${escapeHtml(j.error)}">${escapeHtml(j.error)}</span>` : ""}</td>
      <td class="act">${S.split && done && j.id !== S.focusA ? `<button type="button" class="btn btn-quiet btn-sm" data-b="${escapeHtml(j.id)}" ${j.id === S.focusB ? 'aria-pressed="true"' : ""}>Xem ở khung B</button>` : ""}</td>`;
    body.appendChild(tr);
  }
  if (refocus) body.querySelector(refocus)?.focus();
  // other inputs used in this session
  const others = [...S.inputs.values()].filter((i) => i.key !== key && jobsForInput(i.key).length);
  $("input-switch-wrap").hidden = others.length === 0;
  const sel = $("input-switch");
  sel.innerHTML = `<option value="">Chọn đề</option>` + others.map((i) => `<option value="${escapeHtml(i.key)}">${escapeHtml(i.name)} (${jobsForInput(i.key).length} lần)</option>`).join("");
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
    $("mat-a").scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
});

// keep "running" cells ticking without a full re-render storm
setInterval(() => {
  if ([...S.jobs.values()].some((j) => ACTIVE.has(j.status) && j.inputKey === S.input?.key)) renderCompare();
}, 1000);

$("input-switch").addEventListener("change", (e) => {
  const input = S.inputs.get(e.target.value);
  if (!input) return;
  if (input.kind === "dataset") {
    selectTab(tabs[0]);
    selectDataset(input.id);
    renderDatasetList();
  } else setInput(input);
});

// ---------------------------------------------------------------- theme

$("theme-toggle").addEventListener("click", () => {
  const root = document.documentElement;
  const current = root.dataset.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const next = current === "dark" ? "light" : "dark";
  root.dataset.theme = next;
  store.set("bancat-theme", next);
  $("theme-toggle").setAttribute("aria-label", next === "dark" ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối");
});

$("retry-btn").addEventListener("click", connect);

// first paint: blank fabric at true scale while the server answers
viewA.render(null);
connect();
