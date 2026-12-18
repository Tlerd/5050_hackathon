"""Vercel Function entry (WSGI). Same routes as backend/server/demo_server.py, but runs are synchronous:
POST /api/runs blocks until the CLI ends and returns {"job_id", "job"} with the result.
Config: backend/config/demo.vercel.json. Env: see backend/.env.example.
Also POST /api/validate (judge a layout made by api/ts-run.mjs).
Local check of sync mode: DEMO_RUN_MODE=sync python backend/server/demo_server.py
"""
import json
import os
import sys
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


def _reply(start_response, obj, status="200 OK"):
    data = json.dumps(obj).encode("utf-8")
    headers = [("Content-Type", "application/json; charset=utf-8"), ("Content-Length", str(len(data))),
               ("Cache-Control", "no-store")]
    origin = os.environ.get("DEMO_ALLOWED_ORIGIN", "")
    if origin:
        headers += [("Access-Control-Allow-Origin", origin), ("Access-Control-Allow-Headers", "Content-Type"),
                    ("Access-Control-Allow-Methods", "GET, POST, OPTIONS")]
    start_response(status, headers)
    return [data]


def app(environ, start_response):
    method = environ["REQUEST_METHOD"]
    parts = [p for p in environ.get("PATH_INFO", "").split("/") if p]
    if parts[:1] == ["api"]:
        parts = parts[1:]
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
            jid = demo.create_job(body)
            return _reply(start_response, {"job_id": jid, "job": demo.view(demo.jobs[jid])}, "200 OK")
    except (ValueError, TypeError, KeyError) as e:
        return _reply(start_response, {"error": str(e)}, "400 Bad Request")
    except Exception as e:  # database or CLI failure: report, do not crash the function
        return _reply(start_response, {"error": f"{type(e).__name__}: {e}"}, "500 Internal Server Error")
    return _reply(start_response, {"error": "không có đường dẫn"}, "404 Not Found")
