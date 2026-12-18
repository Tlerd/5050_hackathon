// Thin client for the demo backend (backend/API.md). Base URL comes from frontend/config.js (default: same origin "/api").

export class ApiError extends Error {
  constructor(message, status = 0, unreachable = false) {
    super(message);
    this.status = status;
    this.unreachable = unreachable;
  }
}

const API_BASE = (window.APP_CONFIG && window.APP_CONFIG.apiBase) || "/api";

async function request(path, { method = "GET", body, signal } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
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

export const api = {
  config: (signal) => request("/config", { signal }),
  datasets: () => request("/datasets"),
  dataset: (id) => request(`/datasets/${encodeURIComponent(id)}`),
  startRun: (payload) => request("/runs", { method: "POST", body: payload }),
  tsRun: (payload) => request("/ts-run", { method: "POST", body: payload }),
  validate: (payload) => request("/validate", { method: "POST", body: payload }),
  run: (jobId) => request(`/runs/${encodeURIComponent(jobId)}`),
  cancel: (jobId) => request(`/runs/${encodeURIComponent(jobId)}/cancel`, { method: "POST", body: {} }),
};
