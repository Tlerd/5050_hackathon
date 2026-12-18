# Web demo API (backend: `backend/server/demo_server.py`, config: `backend/config/demo.json`)

Start: `python backend/server/demo_server.py` (reads `backend/config/demo.json`). It serves `frontend/` at `/` and the API under `/api`.
All responses are JSON. Errors: `{"error": "message"}` with a 4xx/5xx status.

## GET /api/config
```json
{
  "languages": [
    {"id": "python", "label": "Python", "modes": [
      {"id": "normal", "label": "Chạy thường", "description": "...", "uses_time_limit": false}
    ]},
    {"id": "rust", "label": "Rust", "modes": [{"id":"normal",...},{"id":"deep",...},{"id":"deep_sparrow",...}]},
    {"id": "typescript", "label": "TypeScript", "modes": ["..."]}
  ],
  "time_limits": {"default": 85, "min": 5, "max": 110, "presets": [10, 30, 85]},
  "limits": {"max_upload_bytes": 2000000, "max_parallel_runs": 4},
  "fabric": {"L": 6000, "W": 1500}
}
```
Only languages/modes that the config lists, and whose CLI exists on disk, appear. Mode ids: `normal`, `deep`, `deep_sparrow`.

## GET /api/datasets
`{"count": 1000, "files": [{"id": "set_000000", "types": 9, "pieces": 17}, ...]}` (sorted by id).

## GET /api/datasets/<id>
The raw problem JSON (`{"L":6000,"W":1500,"pieces":[{"id","quantity","vertices"|"radius"}]}`).

## POST /api/runs
Body: `{"lang": "rust", "mode": "deep", "dataset_id": "set_000005", "time_limit": 30}`
or `{"lang":..., "mode":..., "problem": {<problem json>}, "name": "upload.json"}`.
`time_limit` is optional (seconds, clamped to config min/max, ignored when the mode has `uses_time_limit: false`).
Returns `202 {"job_id": "..."}`. Jobs run the real CLI. They wait in a queue when `max_parallel_runs` is reached.

## GET /api/runs/<job_id>
```json
{
  "job_id": "...", "status": "queued|running|done|error|cancelled",
  "lang": "rust", "mode": "deep", "label": "Rust · Deep", "dataset": "set_000005",
  "time_limit": 30, "elapsed": 12.3,
  "result": {
    "valid": true, "sets": 21, "util": 0.8006, "waste_mm2": 1794270, "seconds": 82.1,
    "errors": [], "stdout_tail": "So bo xep duoc: 21",
    "layout": {"placements": [{"set_id":1,"piece_id":"piece0","vertices":[[x,y],...]}, {"set_id":1,"piece_id":"c","center":[x,y]}]}
  },
  "error": null
}
```
`result` exists only when `status` is `done`. `util` is a fraction (0..1). `valid`, `sets`, `util`, `waste_mm2`, `errors` come from `python/kiem_tra.py` (the judge), not from the CLI.
For `status: "error"`, `error` holds a short message (CLI crash, timeout, bad input).

## POST /api/runs/<job_id>/cancel
Kills the process. Returns `{"status": "cancelled"}`.

## GET /api/runs
List of the most recent jobs (same shape as one job, without `result.layout`).


## Sync mode (Vercel)

With `DEMO_RUN_MODE=sync`, `POST /api/runs` runs the CLI before it answers and returns `{"job_id": "...", "job": {...finished job...}}`. `GET /api/runs/<id>` and cancel do not exist there. `GET /api/config` returns `run_mode` and `dataset_source` (`files` or `postgres`).
