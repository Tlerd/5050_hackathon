"""Small back-end for the web demo. Runs the real CLIs configured in config/demo.json.

Usage (from the repository root): python server/demo_server.py [--config config/demo.json]
No third-party web framework: only the standard library plus the judge (python/kiem_tra.py).
"""
import argparse
import json
import mimetypes
import re
import subprocess
import sys
import threading
import time
import uuid
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent.parent
ID_RE = re.compile(r"^[A-Za-z0-9_\-]+$")


class Demo:
    def __init__(self, config_path: Path):
        self.config_path = config_path
        self.cfg = json.loads(config_path.read_text(encoding="utf-8"))
        paths = self.cfg["paths"]
        self.workspace = (ROOT / paths["workspace_root"]).resolve()
        self.dataset_dir = ROOT / paths["dataset"]
        self.work_dir = ROOT / paths["work_dir"]
        self.work_dir.mkdir(parents=True, exist_ok=True)
        judge_dir = str(ROOT / paths["judge_dir"])
        if judge_dir not in sys.path:
            sys.path.insert(0, judge_dir)
        from kiem_tra import validate_layout  # noqa: E402

        self.validate = validate_layout
        self.jobs: dict[str, dict] = {}
        self.procs: dict[str, subprocess.Popen] = {}
        self.lock = threading.Lock()
        self.slots = threading.BoundedSemaphore(int(self.cfg["server"]["max_parallel_runs"]))
        self.datasets = self._scan_datasets()

    # ---- configuration views ----
    def _mode_available(self, mode: dict) -> bool:
        cwd = self.workspace / mode["cwd"]
        if not cwd.is_dir():
            return False
        exe = mode["command"][0]
        target = cwd / exe
        if exe in ("python", "node"):
            script = next((a for a in mode["command"][1:] if not a.startswith("{")), None)
            return script is not None and (cwd / script).is_file()
        return target.is_file()

    def public_config(self) -> dict:
        langs = []
        for lid, lang in self.cfg["languages"].items():
            modes = [
                {"id": mid, "label": m["label"], "description": m.get("description", ""),
                 "uses_time_limit": bool(m.get("uses_time_limit"))}
                for mid, m in lang["modes"].items() if self._mode_available(m)
            ]
            if modes:
                langs.append({"id": lid, "label": lang["label"], "modes": modes})
        tl = self.cfg["time_limits"]
        return {
            "languages": langs,
            "time_limits": {k: tl[k] for k in ("default", "min", "max", "presets")},
            "limits": {"max_upload_bytes": self.cfg["server"]["max_upload_bytes"],
                       "max_parallel_runs": self.cfg["server"]["max_parallel_runs"]},
            "fabric": {"L": 6000, "W": 1500},
        }

    def _scan_datasets(self) -> list[dict]:
        out = []
        for p in sorted(self.dataset_dir.glob("*.json")):
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
                out.append({"id": p.stem, "types": len(d["pieces"]),
                            "pieces": sum(int(x["quantity"]) for x in d["pieces"])})
            except (OSError, ValueError, KeyError):
                continue
        return out

    # ---- jobs ----
    def create_job(self, body: dict) -> str:
        lang_id, mode_id = body.get("lang"), body.get("mode")
        lang = self.cfg["languages"].get(lang_id)
        mode = lang["modes"].get(mode_id) if lang else None
        if not mode or not self._mode_available(mode):
            raise ValueError("ngôn ngữ hoặc chế độ không có")
        if body.get("dataset_id"):
            ds = str(body["dataset_id"])
            if not ID_RE.match(ds) or not (self.dataset_dir / f"{ds}.json").is_file():
                raise ValueError("không có bộ dữ liệu này")
            problem_path = self.dataset_dir / f"{ds}.json"
            problem = json.loads(problem_path.read_text(encoding="utf-8"))
            name = ds
        else:
            problem = body.get("problem")
            self._check_problem(problem)
            name = re.sub(r"[^A-Za-z0-9_.\-]", "_", str(body.get("name") or "upload"))[:60]
            problem_path = None
        tl_cfg = self.cfg["time_limits"]
        time_limit = None
        if mode.get("uses_time_limit"):
            time_limit = float(body.get("time_limit") or tl_cfg["default"])
            time_limit = min(max(time_limit, tl_cfg["min"]), tl_cfg["max"])
        job_id = uuid.uuid4().hex[:12]
        run_dir = self.work_dir / job_id
        run_dir.mkdir(parents=True, exist_ok=True)
        if problem_path is None:
            problem_path = run_dir / "input.json"
            problem_path.write_text(json.dumps(problem), encoding="utf-8")
        job = {
            "job_id": job_id, "status": "queued", "lang": lang_id, "mode": mode_id,
            "label": f"{lang['label']} · {mode['label']}", "dataset": name, "time_limit": time_limit,
            "elapsed": 0.0, "result": None, "error": None, "_t0": time.time(), "_problem": problem,
            "_input": str(problem_path), "_output": str(run_dir / "output.json"), "_mode": mode,
        }
        with self.lock:
            self._gc()
            self.jobs[job_id] = job
        threading.Thread(target=self._run, args=(job_id,), daemon=True).start()
        return job_id

    @staticmethod
    def _check_problem(p) -> None:
        if not isinstance(p, dict) or not isinstance(p.get("pieces"), list) or not p["pieces"]:
            raise ValueError("file đề không đúng dạng (cần mảng pieces)")
        for x in p["pieces"]:
            if not isinstance(x, dict) or "id" not in x or int(x.get("quantity", 0)) < 1:
                raise ValueError("mảnh thiếu id hoặc quantity")
            if "vertices" not in x and "radius" not in x:
                raise ValueError("mảnh cần vertices hoặc radius")

    def _gc(self) -> None:
        ttl = self.cfg["server"]["job_ttl_seconds"]
        now = time.time()
        for jid in [j for j, v in self.jobs.items() if v["status"] in ("done", "error", "cancelled") and now - v["_t0"] > ttl]:
            self.jobs.pop(jid, None)

    def _build_cmd(self, job: dict) -> list[str]:
        mode = job["_mode"]
        subs = {"input": str(Path(job["_input"]).resolve()), "output": str(Path(job["_output"]).resolve()),
                "time_limit": f"{job['time_limit']:g}" if job["time_limit"] else "",
                "safety_margin": f"{self.cfg['time_limits']['safety_margin_arg']:g}"}
        cmd = list(mode["command"])
        if mode.get("uses_time_limit"):
            cmd += mode.get("time_limit_args", [])
        cmd = [re.sub(r"\{(\w+)\}", lambda m: subs.get(m.group(1), m.group(0)), a) for a in cmd]
        exe = self.workspace / mode["cwd"] / cmd[0]
        if cmd[0] not in ("python", "node") and exe.is_file():
            cmd[0] = str(exe)  # Windows resolves a relative exe against the server cwd, not the job cwd
        return cmd

    def _run(self, job_id: str) -> None:
        job = self.jobs[job_id]
        with self.slots:
            if job["status"] == "cancelled":
                return
            job["status"] = "running"
            job["_t0"] = time.time()
            cwd = self.workspace / job["_mode"]["cwd"]
            try:
                proc = subprocess.Popen(self._build_cmd(job), cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
                self.procs[job_id] = proc
                limit = (job["time_limit"] or 0) + 60 if job["time_limit"] else 300
                try:
                    out, err = proc.communicate(timeout=limit)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.communicate()
                    job.update(status="error", error="quá thời gian chờ của máy chủ")
                    return
                seconds = time.time() - job["_t0"]
                if job["status"] == "cancelled":
                    return
                if proc.returncode != 0 or not Path(job["_output"]).is_file():
                    job.update(status="error", error=f"CLI lỗi (mã {proc.returncode}): {(err or out).strip()[-300:]}")
                    return
                layout = json.loads(Path(job["_output"]).read_text(encoding="utf-8"))
                res = self.validate(job["_problem"], layout)
                job["result"] = {
                    "valid": bool(res["valid"]), "sets": int(res["sets"]), "util": float(res["util"]),
                    "waste_mm2": res["waste_mm2"], "seconds": round(seconds, 3), "errors": list(res["errors"][:20]),
                    "stdout_tail": out.strip()[-300:], "layout": layout,
                }
                job["status"] = "done"
            except Exception as e:  # report any failure to the client instead of crashing the thread
                job.update(status="error", error=f"{type(e).__name__}: {e}")
            finally:
                self.procs.pop(job_id, None)

    def cancel(self, job_id: str) -> bool:
        job = self.jobs.get(job_id)
        if not job:
            return False
        if job["status"] in ("queued", "running"):
            job["status"] = "cancelled"
            proc = self.procs.get(job_id)
            if proc:
                proc.kill()
        return True

    def view(self, job: dict, with_layout: bool = True) -> dict:
        v = {k: val for k, val in job.items() if not k.startswith("_")}
        if job["status"] == "running":
            v["elapsed"] = round(time.time() - job["_t0"], 2)
        elif job["result"]:
            v["elapsed"] = job["result"]["seconds"]
        if v["result"] and not with_layout:
            v["result"] = {k: x for k, x in v["result"].items() if k != "layout"}
        return v


DEMO: Demo


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT / "web"), **kw)

    def log_message(self, fmt, *args):  # quiet
        pass

    def _json(self, obj, status=200):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _err(self, msg, status=400):
        self._json({"error": msg}, status)

    def do_GET(self):
        path = unquote(urlparse(self.path).path)
        if not path.startswith("/api/"):
            return super().do_GET()
        parts = path.strip("/").split("/")[1:]
        if parts == ["config"]:
            return self._json(DEMO.public_config())
        if parts == ["datasets"]:
            return self._json({"count": len(DEMO.datasets), "files": DEMO.datasets})
        if len(parts) == 2 and parts[0] == "datasets" and ID_RE.match(parts[1]):
            p = DEMO.dataset_dir / f"{parts[1]}.json"
            if p.is_file():
                data = p.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                return self.wfile.write(data)
            return self._err("không có bộ dữ liệu", 404)
        if parts == ["runs"]:
            jobs = sorted(DEMO.jobs.values(), key=lambda j: -j["_t0"])[:50]
            return self._json({"runs": [DEMO.view(j, False) for j in jobs]})
        if len(parts) == 2 and parts[0] == "runs":
            job = DEMO.jobs.get(parts[1])
            return self._json(DEMO.view(job)) if job else self._err("không có lượt chạy", 404)
        self._err("không có đường dẫn", 404)

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        parts = path.strip("/").split("/")[1:]
        if parts == ["runs"]:
            n = int(self.headers.get("Content-Length") or 0)
            if n > DEMO.cfg["server"]["max_upload_bytes"] + 4096:
                return self._err("file quá lớn", 413)
            try:
                body = json.loads(self.rfile.read(n) or b"{}")
                return self._json({"job_id": DEMO.create_job(body)}, HTTPStatus.ACCEPTED)
            except (ValueError, TypeError, KeyError) as e:
                return self._err(str(e))
        if len(parts) == 3 and parts[0] == "runs" and parts[2] == "cancel":
            return self._json({"status": "cancelled"}) if DEMO.cancel(parts[1]) else self._err("không có lượt chạy", 404)
        self._err("không có đường dẫn", 404)


def main() -> None:
    global DEMO
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(ROOT / "config" / "demo.json"))
    args = ap.parse_args()
    mimetypes.add_type("text/javascript", ".js")
    DEMO = Demo(Path(args.config))
    s = DEMO.cfg["server"]
    httpd = ThreadingHTTPServer((s["host"], int(s["port"])), Handler)
    print(f"Demo at http://{s['host']}:{s['port']}/  ({len(DEMO.datasets)} datasets)", flush=True)
    httpd.serve_forever()


if __name__ == "__main__":
    main()
