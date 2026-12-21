// Thin client for the demo backend (backend/API.md). Base URL comes from public/config.js (default: same origin "/api").

export class ApiError extends Error {
  constructor(message, status = 0, unreachable = false) {
    super(message);
    this.status = status;
    this.unreachable = unreachable;
  }
}

const PRIMARY = (window.APP_CONFIG && window.APP_CONFIG.apiBase) || "/api";
const FALLBACK = window.APP_CONFIG && window.APP_CONFIG.fallbackApiBase;
let apiBase = PRIMARY;

// Primary back-end gone (network error, 404, 5xx): switch once to the fallback. 429 (rate limit) is reported, never switched.
function canFallback(err) {
  return !!FALLBACK && FALLBACK !== apiBase && apiBase === PRIMARY && err.name !== "AbortError"
    && (err.unreachable || err.status === 404 || err.status >= 500);
}
async function withFallback(fn) {
  try {
    return await fn();
  } catch (err) {
    if (!canFallback(err)) throw err;
    apiBase = FALLBACK;
    return fn();
  }
}

async function request(path, opts = {}) {
  return withFallback(() => requestOnce(path, opts));
}

async function requestOnce(path, { method = "GET", body, signal } = {}) {
  let res;
  try {
    res = await fetch(`${apiBase}${path}`, {
      method,
      signal,
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError("Không kết nối được máy chủ demo.", 0, true);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) {
    throw new ApiError(data?.error || `Máy chủ trả lỗi HTTP ${res.status}.`, res.status);
  }
  return data;
}

// Serverless live view: one POST that answers with NDJSON, one frame per line. onFrame gets each parsed frame.
async function streamRun(payload, onFrame, signal) {
  return withFallback(() => streamRunOnce(payload, onFrame, signal));
}

async function streamRunOnce(payload, onFrame, signal) {
  let res;
  try {
    res = await fetch(`${apiBase}/runs`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, stream: true, ndjson: true }),
      cache: "no-store",
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError("Không kết nối được máy chủ demo.", 0, true);
  }
  if (!res.ok || !res.body) {
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON body */ }
    throw new ApiError(data?.error || `Máy chủ trả lỗi HTTP ${res.status}.`, res.status);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let last = null;
  const flush = (line) => {
    if (!line.trim()) return;
    last = JSON.parse(line);
    onFrame(last);
  };
  for (;;) {
    let r;
    try { r = await reader.read(); } catch (err) {
      if (err.name === "AbortError") throw err;
      throw new ApiError("Mất kết nối máy chủ.", 0, true);
    }
    if (r.done) break;
    buf += dec.decode(r.value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      flush(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
  }
  flush(buf);
  return last;
}

export const api = {
  usingFallback: () => apiBase !== PRIMARY,
  streamRun,
  config: (signal) => request("/config", { signal }),
  datasets: () => request("/datasets"),
  dataset: (id) => request(`/datasets/${encodeURIComponent(id)}`),
  startRun: (payload) => request("/runs", { method: "POST", body: payload }),
  validate: (payload) => request("/validate", { method: "POST", body: payload }),
  run: (jobId, q) => request(`/runs/${encodeURIComponent(jobId)}${q ? `?${new URLSearchParams(q)}` : ""}`),
  cancel: (jobId) => request(`/runs/${encodeURIComponent(jobId)}/cancel`, { method: "POST", body: {} }),
};
