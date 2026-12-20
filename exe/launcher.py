"""One-click launcher for the web demo (Windows exe built by PyInstaller, see exe/build_exe.py).

Double-click: starts the local backend + UI on 127.0.0.1 and opens the browser. No network needed.
The exe also works as a tiny Python interpreter for its own child processes: `exe script.py args...`
runs the script (the demo server starts `python/xep_hinh.py` and `tools/giai_v4.py` that way).
"""
import json
import os
import runpy
import shutil
import socket
import sys
import tempfile
import threading
import time
import webbrowser
from pathlib import Path

FROZEN = getattr(sys, "frozen", False)
ROOT = Path(getattr(sys, "_MEIPASS", None) or Path(__file__).resolve().parents[1])


def run_as_interpreter() -> bool:
    if len(sys.argv) >= 2 and sys.argv[1].endswith(".py") and os.path.isfile(sys.argv[1]):
        script = os.path.abspath(sys.argv[1])
        sys.argv = sys.argv[1:]
        sys.path.insert(0, os.path.dirname(script))
        runpy.run_path(script, run_name="__main__")
        return True
    return False


def free_port(start: int) -> int:
    for p in range(start, start + 30):
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", p)) != 0:
                return p
    raise SystemExit("Khong tim duoc cong trong.")


def main() -> None:
    if run_as_interpreter():
        return
    os.environ["DEMO_REPO_ROOT"] = str(ROOT)
    os.chdir(ROOT)
    sys.path.insert(0, str(ROOT / "backend" / "server"))
    cfg = json.loads((ROOT / "backend" / "config" / "demo.json").read_text(encoding="utf-8"))
    port = free_port(int(cfg["server"]["port"]))
    cfg["server"].update(host="127.0.0.1", port=port, run_mode="async")
    if not shutil.which("node"):  # the TypeScript solver needs Node, which is not bundled
        cfg["languages"].pop("typescript", None)
    work = Path(tempfile.mkdtemp(prefix="bancat_"))
    cfg["paths"]["work_dir"] = str(work)
    cfg_path = work / "demo.json"
    cfg_path.write_text(json.dumps(cfg), encoding="utf-8")

    import demo_server  # noqa: E402  (after sys.path is set)
    from http.server import ThreadingHTTPServer

    demo_server.DEMO = demo_server.Demo(cfg_path)
    httpd = ThreadingHTTPServer(("127.0.0.1", port), demo_server.Handler)
    url = f"http://127.0.0.1:{port}/"
    print("=" * 60)
    print(" BAN CAT - web demo chay tren may nay (khong can mang)")
    print(f" Dia chi : {url}")
    print(" Tat     : dong cua so nay hoac nhan Ctrl+C")
    print("=" * 60, flush=True)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    time.sleep(0.7)
    if not os.environ.get("BANCAT_NO_BROWSER"):
        webbrowser.open(url)
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        httpd.shutdown()
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
