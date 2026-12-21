"""Back-end for the web demo. Runs the real CLIs configured in backend/config/demo.json.

Usage (from the repository root): python backend/server/demo_server.py [--config backend/config/demo.json]
Standard library plus the judge (python/kiem_tra.py). Optional: psycopg when DATABASE_URL is set.
Environment (see backend/.env.example): DATABASE_URL, DEMO_RUN_MODE (async|sync), DEMO_REPO_ROOT,
DEMO_MAX_TIME_LIMIT, DEMO_JUDGE_DIR, DEMO_ALLOWED_ORIGIN.
"""
import argparse
import json
import mimetypes
import os
import re
import subprocess
import sys
import threading
import time
import uuid
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
from datastore import ID_RE, database_url, make_store  # noqa: E402

ROOT = Path(os.environ.get("DEMO_REPO_ROOT") or Path(__file__).resolve().parents[2]).resolve()


def pigeonhole_bound(problem: dict) -> int | None:
    """Proven upper bound on the set count (tools/giai_v4.py). None when shapely or the tool is missing."""
    try:
        sys.path.insert(0, str(ROOT / "tools"))
        import giai_v4  # noqa: PLC0415

        ub = giai_v4.pigeonhole_ub(problem)
        return int(ub) if ub else None
    except Exception:  # noqa: BLE001 - the bound is an optional speed-up
        return None
    finally:
        if sys.path and sys.path[0] == str(ROOT / "tools"):
            sys.path.pop(0)


def kill_tree(proc) -> None:
    """Kill a CLI and the processes it started (the v4 wrapper starts the Rust solver)."""
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True)
        else:
            proc.kill()
    except OSError:
        pass
    try:
        proc.kill()
    except OSError:
        pass


def piece_area(p: dict) -> float:
    if "radius" in p:
        return 3.141592653589793 * float(p["radius"]) ** 2
    v = p["vertices"]
    return abs(sum(v[i][0] * v[(i + 1) % len(v)][1] - v[(i + 1) % len(v)][0] * v[i][1] for i in range(len(v)))) / 2


def area_upper_bound(problem: dict) -> int:
    """Most sets the sheet could hold if the pieces packed with no waste at all."""
    set_area = sum(piece_area(p) * int(p.get("quantity", 1)) for p in problem["pieces"])
    sheet = float(problem.get("L", 6000)) * float(problem.get("W", 1500))
    return int(sheet / set_area + 1e-9) if set_area > 0 else 0


class Demo:
    def __init__(self, config_path: Path):
        self.config_path = config_path
        self.cfg = json.loads(config_path.read_text(encoding="utf-8"))
        paths = self.cfg["paths"]
        self.workspace = (ROOT / paths["workspace_root"]).resolve()
        self.store = make_store(ROOT / paths["dataset"], database_url())
        self.run_mode = os.environ.get("DEMO_RUN_MODE", self.cfg["server"].get("run_mode", "async"))
        if os.environ.get("DEMO_MAX_TIME_LIMIT"):
            self.cfg["time_limits"]["max"] = float(os.environ["DEMO_MAX_TIME_LIMIT"])
        self.work_dir = ROOT / paths["work_dir"]
        self.work_dir.mkdir(parents=True, exist_ok=True)
        judge_dir = os.environ.get("DEMO_JUDGE_DIR") or str(ROOT / paths["judge_dir"])
        if judge_dir not in sys.path:
            sys.path.insert(0, judge_dir)
        from kiem_tra import validate_layout  # noqa: E402

        self.validate = validate_layout
        self.jobs: dict[str, dict] = {}
        self.procs: dict[str, subprocess.Popen] = {}
        self.lock = threading.Lock()
        self.slots = threading.BoundedSemaphore(int(self.cfg["server"]["max_parallel_runs"]))

    # ---- configuration views ----
    def _mode_cwd(self, mode: dict) -> Path:
        return ROOT if mode["cwd"] == "@root" else self.workspace / mode["cwd"]

    @staticmethod
    def _native(rel: str) -> str:
        """Bundled binaries are listed by their Linux name (backend/vendor/.../xep_rust); Windows uses the .exe next to it."""
        if os.name == "nt" and rel.startswith("backend/vendor/") and not rel.endswith((".exe", ".js")):
            return rel + ".exe"
        return rel

    def _mode_available(self, mode: dict) -> bool:
        cwd = self._mode_cwd(mode)
        if not cwd.is_dir():
            return False
        exe = self._native(mode["command"][0])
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
                 "uses_time_limit": bool(m.get("uses_time_limit")) and not m.get("fixed_time_limit"),
                 "stream": self.run_mode != "sync" or bool(m.get("ndjson"))}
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
            "run_mode": self.run_mode,
            "dataset_source": self.store.kind,
        }

    # ---- jobs ----
    def create_job(self, body: dict, defer: bool = False) -> str:
        lang_id, mode_id = body.get("lang"), body.get("mode")
        lang = self.cfg["languages"].get(lang_id)
        mode = lang["modes"].get(mode_id) if lang else None
        if not mode or not self._mode_available(mode):
            raise ValueError("ngôn ngữ hoặc chế độ không có")
        if body.get("dataset_id"):
            ds = str(body["dataset_id"])
            problem = self.store.get(ds) if ID_RE.match(ds) else None
            if problem is None:
                raise ValueError("không có bộ dữ liệu này")
            problem_path = None
            name = ds
        else:
            problem = body.get("problem")
            self._check_problem(problem)
            name = re.sub(r"[^A-Za-z0-9_.\-]", "_", str(body.get("name") or "upload"))[:60]
            problem_path = None
        tl_cfg = self.cfg["time_limits"]
        time_limit = None
        if mode.get("uses_time_limit"):
            if mode.get("fixed_time_limit"):  # one fixed run: the page has no time control, the solver stops by its own rules
                time_limit = float(mode["fixed_time_limit"])
            else:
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
        if self.run_mode != "sync" or (defer and body.get("stream")):  # optional live view: Rust writes its best layout to a progress file; other modes get a plain log
            job["stream"] = bool(body.get("stream"))
            job["v4_stop"] = body.get("v4_stop", True) is not False
            job["auto_stop"] = bool(body.get("stream")) and bool(body.get("auto_stop"))
            job["_progress"] = str(run_dir / "progress.json")
        with self.lock:
            self._gc()
            self.jobs[job_id] = job
        if defer:
            return job_id  # the caller runs the job while it streams the progress (stream_frames)
        if self.run_mode == "sync":
            self._run(job_id)  # serverless: no background thread survives the response
        else:
            threading.Thread(target=self._run, args=(job_id,), daemon=True).start()
        return job_id

    def stream_frames(self, body: dict, every: float = 0.5):
        """Serverless live view: run the job in this request and yield one JSON dict per poll (NDJSON on the wire).
        A frame has the shape of GET /api/runs/{id}: the client applies it like a poll answer."""
        body = dict(body, stream=True)
        jid = self.create_job(body, defer=True)
        job = self.jobs[jid]
        th = threading.Thread(target=self._run, args=(jid,), daemon=True)
        th.start()
        rev = log_seq = work_seq = None
        gen = 0
        log_seq = 0
        try:
            while True:
                done = job["status"] in ("done", "error", "cancelled")
                g = 1 if job.get("_progress_seen") else 0
                if g != gen:
                    gen, log_seq = g, 0  # the log source changed: send the whole solver log
                v = self.view(job, with_layout=False, rev=rev, log_seq=log_seq, work_seq=work_seq)
                pr = job.get("progress")
                if pr and job.get("_progress_layout") and rev != pr["rev"]:
                    v["progress_layout"] = job["_progress_layout"]
                    rev = pr["rev"]
                if v.get("log"):
                    log_seq = v["log"][-1][0]
                if v.get("work"):
                    work_seq = v["work"]["seq"]
                if done:
                    v["result"] = self.view(job)["result"]  # the finished layout is sent once, at the end
                v["job_id"] = jid
                if body.get("diag"):
                    v["diag"] = _diag(self.procs.get(jid))
                yield v
                if done:
                    return
                time.sleep(every)
        finally:  # the client left: stop the solver
            if job["status"] in ("queued", "running"):
                job["status"] = "cancelled"
                proc = self.procs.get(jid)
                if proc:
                    kill_tree(proc)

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

    def _subs(self, job: dict) -> dict[str, str]:
        return {
            "input": str(Path(job["_input"]).resolve()),
            "output": str(Path(job["_output"]).resolve()),
            "time_limit": f"{job['time_limit']:g}" if job["time_limit"] else "",
            "safety_margin": f"{self.cfg['time_limits']['safety_margin_arg']:g}",
        }

    @staticmethod
    def _apply_subs(value: str, subs: dict[str, str]) -> str:
        return re.sub(r"\{(\w+)\}", lambda m: subs.get(m.group(1), m.group(0)), str(value))

    def _build_cmd(self, job: dict) -> list[str]:
        mode = job["_mode"]
        subs = self._subs(job)
        cmd = list(mode["command"])
        if mode.get("uses_time_limit"):
            cmd += mode.get("time_limit_args", [])
        cmd = [self._apply_subs(a, subs) for a in cmd]
        over = dict(mode.get("sparrow_override") or {}) if job.get("v4_stop", True) else {}
        ub = pigeonhole_bound(job["_problem"]) if mode.get("upper_bound") and job.get("v4_stop", True) else None
        if (over or ub) and "--config" in cmd:
            # The stop rules of v4: the pigeonhole upper bound (max_sets), a density cap and a short budget for targets above it.
            i = cmd.index("--config") + 1
            cfg_path = Path(cmd[i]) if Path(cmd[i]).is_absolute() else self._mode_cwd(mode) / cmd[i]
            try:
                c = json.loads(cfg_path.read_text(encoding="utf-8"))
                sp = c.setdefault("sparrow_sep", {})
                sp.update(over)
                if ub:
                    sp["max_sets"] = int(ub)
                    job["upper_bound_sets"] = int(ub)
                out = Path(job["_output"]).with_name("config_run.json")
                out.write_text(json.dumps(c), encoding="utf-8")
                cmd[i] = str(out)
            except (OSError, ValueError):
                pass
        cmd[0] = self._native(cmd[0])
        exe = self._mode_cwd(mode) / cmd[0]
        if cmd[0] == "python":
            cmd[0] = sys.executable  # serverless images may have no "python" on PATH
        elif cmd[0] == "node":
            cmd[0] = self._node_exe()
        elif cmd[0] not in ("node",) and exe.is_file():
            cmd[0] = str(self._executable(exe))  # Windows resolves a relative exe against the server cwd, not the job cwd
        return cmd

    @staticmethod
    def _node_exe() -> str:
        """Node binary: the PyPI package nodejs-wheel-binaries when installed (Vercel Python runtime has no node)."""
        try:
            from nodejs_wheel import executable as nw

            for rel in ("bin/node", "node.exe", "node"):
                cand = Path(nw.ROOT_DIR) / rel
                if cand.is_file():
                    return str(Demo._executable(cand))
        except ImportError:
            pass
        return "node"

    @staticmethod
    def _executable(exe: Path) -> Path:
        """A git checkout or function bundle may drop the execute bit: use an executable copy in /tmp."""
        if os.name == "nt" or os.access(exe, os.X_OK):
            return exe
        import shutil

        dst = Path("/tmp/demo_bin") / exe.parent.name / exe.name
        dst.parent.mkdir(parents=True, exist_ok=True)
        if not dst.exists():
            shutil.copy2(exe, dst)
        dst.chmod(0o755)
        return dst

    def _run(self, job_id: str) -> None:
        job = self.jobs[job_id]
        with self.slots:
            if job["status"] == "cancelled":
                return
            job["status"] = "running"
            job["_t0"] = time.time()
            cwd = self._mode_cwd(job["_mode"])
            try:
                env = dict(os.environ)
                subs = self._subs(job)
                for k, v in (job["_mode"].get("env") or {}).items():
                    if k not in os.environ:
                        env[k] = self._apply_subs(v, subs)
                for k, rel in (job["_mode"].get("bin_env") or {}).items():  # bundled binary: executable copy (Vercel drops the x bit)
                    if k not in os.environ and (ROOT / self._native(rel)).is_file():
                        env[k] = str(self._executable(ROOT / self._native(rel)))
                # serverless runtimes add site-packages through sys.path: pass it on so Python CLIs can import numpy/shapely
                env["PYTHONPATH"] = os.pathsep.join(p for p in sys.path if p)
                if job.get("stream"):
                    env["XEP_PROGRESS"] = job["_progress"]
                proc = subprocess.Popen(self._build_cmd(job), cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
                self.procs[job_id] = proc
                limit = (job["time_limit"] or 0) + 60 if job["time_limit"] else 300
                if job.get("stream"):
                    out, err = self._wait_streaming(job, proc, limit)
                    if out is None:
                        job.update(status="error", error="quá thời gian chờ của máy chủ")
                        return
                else:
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
                if job.get("stopped_early") and job.get("_progress_layout"):
                    Path(job["_output"]).write_text(json.dumps(job["_progress_layout"]), encoding="utf-8")
                elif job.get("stream"):
                    self._read_progress(job)  # the solver may have finished between two polls
                if (proc.returncode != 0 and not job.get("stopped_early")) or not Path(job["_output"]).is_file():
                    job.update(status="error", error=f"CLI lỗi (mã {proc.returncode}): {(err or out).strip()[-300:]}")
                    return
                layout = json.loads(Path(job["_output"]).read_text(encoding="utf-8"))
                res = self.validate(job["_problem"], layout)
                job["result"] = {
                    "valid": bool(res["valid"]), "sets": int(res["sets"]), "util": float(res["util"]),
                    "waste_mm2": res["waste_mm2"], "seconds": round(seconds, 3), "errors": list(res["errors"][:20]),
                    "stdout_tail": out.strip()[-300:], "layout": layout,
                }
                if job.get("stream") and not job.get("_progress_seen"):
                    log = job.setdefault("_log", [])
                    log.append([(log[-1][0] + 1) if log else 1, round(seconds, 1), f"Xong: {job['result']['sets']} bộ, {job['result']['util'] * 100:.2f}% vải"])
                job["status"] = "done"
            except Exception as e:  # report any failure to the client instead of crashing the thread
                job.update(status="error", error=f"{type(e).__name__}: {e}")
            finally:
                self.procs.pop(job_id, None)

    # ---- stream mode: live progress and an optional simple stop rule ----
    def _read_progress(self, job: dict) -> bool:
        """Load the solver's progress file into the job. True when a newer best layout was read."""
        try:
            d = json.loads(Path(job["_progress"]).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return False
        if not job.get("_progress_seen"):
            job["_log"] = []
        job["_progress_seen"] = True
        job["_log"] = d.get("log") or job.get("_log") or []
        w = d.get("work")
        if w:
            job["_work"] = w
        prev = job.get("progress") or {}
        new_layout = d["sets"] != prev.get("sets") or abs(d["used_len"] - prev.get("used_len", -1)) > 1e-6
        if new_layout:
            job["_progress_layout"] = d["output"]
        grew = d["sets"] > prev.get("sets", -1)
        job["progress"] = {"rev": prev.get("rev", 0) + (1 if new_layout else 0), "t": d["t"], "phase": d["phase"],
                           "detail": d["detail"], "sets": d["sets"], "used_len": d["used_len"],
                           "pieces": len(d["output"].get("placements", [])),
                           "improved_at": d["t"] if grew else prev.get("improved_at", d["t"])}
        return new_layout

    def _synth_log(self, job: dict) -> None:
        """Modes without a progress file (Python, TypeScript, plain Rust) still get a short log: start and a tick every 5 s."""
        if job.get("_progress_seen"):
            return
        t = time.time() - job["_t0"]
        log = job.setdefault("_log", [])
        if not log:
            log.append([1, 0.0, f"Bắt đầu: {job['label']} (chế độ này không báo bước trung gian)"])
        if t - log[-1][1] >= 5:
            log.append([log[-1][0] + 1, round(t, 1), f"Đang chạy… {t:.0f} giây"])

    def _stop_reason(self, job: dict) -> str | None:
        """Simple rule: stop when the number of sets has not grown for `stall_seconds`, or the area bound is reached."""
        pr = job.get("progress")
        if not pr or pr["sets"] == 0:
            return None
        cfg = self.cfg.get("stream", {})
        ub = area_upper_bound(job["_problem"])
        if ub and pr["sets"] >= ub:
            return f"đạt cận trên diện tích ({ub} bộ)"
        stall = float(cfg.get("stall_seconds", 10))
        if pr["t"] >= float(cfg.get("min_seconds", 5)) and (time.time() - job["_t0"]) - pr["improved_at"] >= stall:
            return f"{stall:g} giây không thêm bộ"
        return None

    def _wait_streaming(self, job: dict, proc, limit: float):
        """Poll the progress file while the CLI runs; kill it when the stop rule fires. Returns (stdout, stderr) or (None, None)."""
        t_end = time.time() + limit
        while True:
            try:
                return proc.communicate(timeout=0.4)
            except subprocess.TimeoutExpired:
                pass
            self._read_progress(job)
            self._synth_log(job)
            if job["status"] == "cancelled":
                kill_tree(proc)
                return proc.communicate()
            if job.get("auto_stop") and not job.get("stopped_early"):
                why = self._stop_reason(job)
                if why and job.get("_progress_layout"):
                    job["stopped_early"] = why
                    kill_tree(proc)
                    return proc.communicate()
            if time.time() > t_end:
                kill_tree(proc)
                proc.communicate()
                return None, None

    def validate_only(self, body: dict) -> dict:
        """Judge a layout produced elsewhere (the Node function for TypeScript). Returns a finished job view."""
        problem, layout = body.get("problem"), body.get("layout")
        self._check_problem(problem)
        if not isinstance(layout, dict):
            raise ValueError("thiếu layout")
        res = self.validate(problem, layout)
        seconds = round(float(body.get("seconds") or 0), 3)
        return {"status": "done", "elapsed": seconds, "time_limit": body.get("time_limit"), "result": {
            "valid": bool(res["valid"]), "sets": int(res["sets"]), "util": float(res["util"]),
            "waste_mm2": res["waste_mm2"], "seconds": seconds, "errors": list(res["errors"][:20]),
            "stdout_tail": str(body.get("stdout_tail") or "")[-300:], "layout": layout}}

    def cancel(self, job_id: str) -> bool:
        job = self.jobs.get(job_id)
        if not job:
            return False
        if job["status"] in ("queued", "running"):
            job["status"] = "cancelled"
            proc = self.procs.get(job_id)
            if proc:
                kill_tree(proc)
        return True

    def view(self, job: dict, with_layout: bool = True, rev: int | None = None,
             log_seq: int = 0, work_seq: int | None = None) -> dict:
        v = {k: val for k, val in job.items() if not k.startswith("_")}
        v["log_gen"] = 1 if job.get("_progress_seen") else 0
        if job.get("_log"):
            v["log"] = [e for e in job["_log"] if e[0] > log_seq][-200:]  # only lines the client has not seen
        w = job.get("_work")
        if w and w["seq"] != work_seq:
            v["work"] = w  # the layout the separator is working on (pieces may overlap)
        pr = job.get("progress")
        if pr and with_layout and job.get("_progress_layout") and rev != pr["rev"]:
            v["progress_layout"] = job["_progress_layout"]  # sent only when the client has not seen this revision
        if job["status"] == "running":
            v["elapsed"] = round(time.time() - job["_t0"], 2)
        elif job["result"]:
            v["elapsed"] = job["result"]["seconds"]
        if v["result"] and not with_layout:
            v["result"] = {k: x for k, x in v["result"].items() if k != "layout"}
        return v


def _diag(proc) -> dict:
    """Linux only: memory, CPU throttling and child states, to see why a serverless run stalls (opt-in: body.diag)."""
    d: dict = {"t": round(time.time(), 2), "threads": threading.active_count()}
    def rd(path):
        try:
            return Path(path).read_text().strip()
        except OSError:
            return None
    d["load"] = rd("/proc/loadavg")
    d["rss_kb"] = next((int(l.split()[1]) for l in (rd("/proc/self/status") or "").splitlines() if l.startswith("VmRSS")), None)
    for k, f in (("mem_cur", "/sys/fs/cgroup/memory.current"), ("mem_max", "/sys/fs/cgroup/memory.max"), ("cpu_max", "/sys/fs/cgroup/cpu.max")):
        d[k] = rd(f)
    d["cpu_stat"] = (rd("/sys/fs/cgroup/cpu.stat") or "").replace("\n", " ")[:200]
    d["ncpu"] = os.cpu_count()
    kids = []
    try:
        me = os.getpid()
        for pid in os.listdir("/proc"):
            if pid.isdigit():
                st = (rd(f"/proc/{pid}/stat") or "").split(") ")
                if len(st) > 1 and st[1].split()[1] == str(me):
                    kids.append({"pid": int(pid), "cmd": (rd(f"/proc/{pid}/comm") or "")[:20], "state": st[1].split()[0],
                                 "threads": (rd(f"/proc/{pid}/status") or "").split("Threads:")[-1].split()[:1]})
    except OSError:
        pass
    d["children"] = kids
    return d


DEMO: Demo


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT / "public"), **kw)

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
            files = DEMO.store.list()
            return self._json({"count": len(files), "files": files})
        if len(parts) == 2 and parts[0] == "datasets" and ID_RE.match(parts[1]):
            d = DEMO.store.get(parts[1])
            return self._json(d) if d is not None else self._err("không có bộ dữ liệu", 404)
        if parts == ["runs"]:
            jobs = sorted(DEMO.jobs.values(), key=lambda j: -j["_t0"])[:50]
            return self._json({"runs": [DEMO.view(j, False) for j in jobs]})
        if len(parts) == 2 and parts[0] == "runs":
            job = DEMO.jobs.get(parts[1])
            q = parse_qs(urlparse(self.path).query)
            rev = int(q["rev"][0]) if q.get("rev", [""])[0].lstrip("-").isdigit() else None
            def num(k):
                x = q.get(k, [""])[0]
                return int(x) if x.lstrip("-").isdigit() else None
            return self._json(DEMO.view(job, True, rev, num("log") or 0, num("work"))) if job else self._err("không có lượt chạy", 404)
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
                jid = DEMO.create_job(body)
                out = {"job_id": jid}
                if DEMO.run_mode == "sync":
                    out["job"] = DEMO.view(DEMO.jobs[jid])
                return self._json(out, HTTPStatus.ACCEPTED)
            except (ValueError, TypeError, KeyError) as e:
                return self._err(str(e))
        if parts == ["validate"]:
            try:
                n = int(self.headers.get("Content-Length") or 0)
                return self._json({"job": DEMO.validate_only(json.loads(self.rfile.read(n) or b"{}"))})
            except (ValueError, TypeError, KeyError) as e:
                return self._err(str(e))
        if len(parts) == 3 and parts[0] == "runs" and parts[2] == "cancel":
            return self._json({"status": "cancelled"}) if DEMO.cancel(parts[1]) else self._err("không có lượt chạy", 404)
        self._err("không có đường dẫn", 404)


def main() -> None:
    global DEMO
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(ROOT / "backend" / "config" / "demo.json"))
    args = ap.parse_args()
    mimetypes.add_type("text/javascript", ".js")
    DEMO = Demo(Path(args.config))
    s = DEMO.cfg["server"]
    httpd = ThreadingHTTPServer((s["host"], int(s["port"])), Handler)
    print(f"Demo at http://{s['host']}:{s['port']}/  ({len(DEMO.store.list())} datasets, {DEMO.store.kind})", flush=True)
    httpd.serve_forever()


if __name__ == "__main__":
    main()
