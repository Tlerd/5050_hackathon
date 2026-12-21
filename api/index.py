"""Vercel Function entry (WSGI). Same routes as backend/server/demo_server.py, but runs are synchronous:
POST /api/runs blocks until the CLI ends and returns {"job_id", "job"} with the result.
Config: backend/config/demo.vercel.json. Env: see backend/.env.example.
Also POST /api/validate (judge a layout produced elsewhere).
Local check of sync mode: DEMO_RUN_MODE=sync python backend/server/demo_server.py
"""
import json
import os
import sys
import threading
import time
from pathlib import Path

os.environ.setdefault("DEMO_RUN_MODE", "sync")
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend" / "server"))
os.environ.setdefault("DEMO_REPO_ROOT", str(ROOT))

from demo_server import ID_RE, Demo  # noqa: E402

_CFG = Path(os.environ.get("DEMO_CONFIG") or (ROOT / "backend" / "config" / "demo.vercel.json"))
_demo = None


def _get_demo() -> Demo:
    global _demo
    if _demo is None:
        _demo = Demo(_CFG)
    return _demo


_HITS: dict[str, list[float]] = {}  # client IP -> start times of its runs in the last hour (per instance)
_HITS_LOCK = threading.Lock()


def _client_ip(environ) -> str:
    """Cloud Run appends the real client address to X-Forwarded-For: the last entry is the one to trust."""
    xff = (environ.get("HTTP_X_FORWARDED_FOR") or "").split(",")
    return (xff[-1].strip() if xff and xff[-1].strip() else environ.get("REMOTE_ADDR", "?"))


def _rate_limited(environ) -> bool:
    """RATE_LIMIT_PER_HOUR runs per client IP (0 or unset = off). Memory is per instance, so this bounds abuse
    together with the max-instances cap of the service; it is not an exact global limit."""
    limit = int(os.environ.get("RATE_LIMIT_PER_HOUR") or 0)
    if limit <= 0:
        return False
    now = time.time()
    ip = _client_ip(environ)
    with _HITS_LOCK:
        for k in [k for k, v in _HITS.items() if not v or now - v[-1] > 3600]:
            _HITS.pop(k, None)
        hits = [t for t in _HITS.get(ip, []) if now - t < 3600]
        if len(hits) >= limit:
            _HITS[ip] = hits
            return True
        hits.append(now)
        _HITS[ip] = hits
    return False


_TLS = threading.local()  # the WSGI environ of the request being served (for the CORS headers)


def _cors(environ) -> list:
    """DEMO_ALLOWED_ORIGIN: one origin, or a comma list (the request origin is echoed when it is in the list)."""
    allowed = [o.strip() for o in os.environ.get("DEMO_ALLOWED_ORIGIN", "").split(",") if o.strip()]
    if not allowed:
        return []
    req = (environ or {}).get("HTTP_ORIGIN", "")
    origin = req if req in allowed else allowed[0]
    return [("Access-Control-Allow-Origin", origin), ("Vary", "Origin"), ("Access-Control-Allow-Headers", "Content-Type"),
            ("Access-Control-Allow-Methods", "GET, POST, OPTIONS")]


def _reply(start_response, obj, status="200 OK"):
    data = json.dumps(obj).encode("utf-8")
    headers = [("Content-Type", "application/json; charset=utf-8"), ("Content-Length", str(len(data))),
               ("Cache-Control", "no-store")]
    headers += _cors(getattr(_TLS, "environ", None))
    start_response(status, headers)
    return [data]


def _ndjson(start_response, frames):
    """Streamed answer: each frame is one line. An error inside the run is sent as a frame, not as a crash."""
    start_response("200 OK", [("Content-Type", "application/x-ndjson; charset=utf-8"), ("Cache-Control", "no-store, no-transform"),
                              ("X-Accel-Buffering", "no")] + _cors(getattr(_TLS, "environ", None)))

    def gen():
        try:
            for f in frames:
                yield (json.dumps(f, separators=(",", ":")) + "\n").encode("utf-8")
        except Exception as e:  # noqa: BLE001
            yield (json.dumps({"status": "error", "error": f"{type(e).__name__}: {e}"}) + "\n").encode("utf-8")
        finally:
            frames.close()
    return gen()


KNOWN = {"config", "datasets", "runs", "validate"}


def _route_parts(environ) -> list[str]:
    """Route segments after /api. Vercel rewrites may leave the original path in a header or in PATH_INFO."""
    from urllib.parse import parse_qs

    q = parse_qs(environ.get("QUERY_STRING") or "").get("route")
    if q:
        parts = [p for p in q[0].split("/") if p]
        if parts and parts[0] in KNOWN:
            return parts
    keys = ("PATH_INFO", "HTTP_X_VERCEL_FORWARDED_PATH", "HTTP_X_MATCHED_PATH", "REQUEST_URI", "RAW_URI", "RAW_PATH")
    for k in keys:
        raw = (environ.get(k) or "").split("?")[0]
        parts = [p for p in raw.split("/") if p]
        if parts[:1] == ["api"]:
            parts = parts[1:]
        if parts and parts[0] in KNOWN:
            return parts
    return []


def app(environ, start_response):
    _TLS.environ = environ
    method = environ["REQUEST_METHOD"]
    parts = _route_parts(environ)
    if method == "OPTIONS":
        return _reply(start_response, {}, "204 No Content")
    try:
        demo = _get_demo()
        if method == "GET" and parts == ["config"]:
            return _reply(start_response, demo.public_config())
        if method == "GET" and parts == ["datasets"]:
            files = demo.store.list()
            return _reply(start_response, {"count": len(files), "files": files})
        if method == "GET" and len(parts) == 2 and parts[0] == "datasets" and ID_RE.match(parts[1]):
            d = demo.store.get(parts[1])
            return _reply(start_response, d) if d is not None else _reply(start_response, {"error": "không có bộ dữ liệu"}, "404 Not Found")
        if method == "POST" and parts == ["validate"]:
            n = int(environ.get("CONTENT_LENGTH") or 0)
            if n > 2 * demo.cfg["server"]["max_upload_bytes"] + 4096:
                return _reply(start_response, {"error": "file quá lớn"}, "413 Payload Too Large")
            body = json.loads(environ["wsgi.input"].read(n) or b"{}")
            return _reply(start_response, {"job": demo.validate_only(body)})
        if method == "POST" and parts == ["runs"]:
            n = int(environ.get("CONTENT_LENGTH") or 0)
            if n > demo.cfg["server"]["max_upload_bytes"] + 4096:
                return _reply(start_response, {"error": "file quá lớn"}, "413 Payload Too Large")
            body = json.loads(environ["wsgi.input"].read(n) or b"{}")
            if _rate_limited(environ):
                return _reply(start_response, {"error": "Bạn đã chạy quá nhiều lần trong 1 giờ. Thử lại sau."}, "429 Too Many Requests")
            if body.get("stream") and body.get("ndjson"):  # live view: one JSON line per poll, the run happens inside this request
                return _ndjson(start_response, demo.stream_frames(body))
            jid = demo.create_job(body)
            return _reply(start_response, {"job_id": jid, "job": demo.view(demo.jobs[jid])}, "200 OK")
    except (ValueError, TypeError, KeyError) as e:
        return _reply(start_response, {"error": str(e)}, "400 Bad Request")
    except Exception as e:  # database or CLI failure: report, do not crash the function
        return _reply(start_response, {"error": f"{type(e).__name__}: {e}"}, "500 Internal Server Error")
    return _reply(start_response, {"error": "không có đường dẫn"}, "404 Not Found")
