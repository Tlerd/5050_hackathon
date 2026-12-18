// Thin client for the demo backend (docs/web_demo_api.md). Same origin: the server serves web/ at "/".

export class ApiError extends Error {
  constructor(message, status = 0, unreachable = false) {
    super(message);
    this.status = status;
    this.unreachable = unreachable;
  }
}

async function request(path, { method = "GET", body, signal } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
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
  run: (jobId) => request(`/runs/${encodeURIComponent(jobId)}`),
  cancel: (jobId) => request(`/runs/${encodeURIComponent(jobId)}/cancel`, { method: "POST", body: {} }),
};
