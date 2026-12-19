"""Run tools/giai_v4.py on a file list and log, per file, when the last set was reached.

Usage: python tools/chay_ghi_vet.py PAR OUT.jsonl FILE...   (skips files already in OUT.jsonl)
Rust writes trace lines ("phase12 sets=N t=S", "sparrow sets=N t=S") to XEP_TRACE_FILE. Measurement only.
One JSON line per file: name, sets, valid, util, sec, source, trace.
"""
import json, os, re, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))
from kiem_tra import validate_layout  # noqa: E402


def run(f):
    name = Path(f).stem
    with tempfile.TemporaryDirectory() as td:
        tr, out = Path(td) / "trace.txt", Path(td) / "out.json"
        env = dict(os.environ, XEP_TRACE_FILE=str(tr), PYTHONUTF8="1")
        t0 = time.time()
        r = subprocess.run([sys.executable, str(ROOT / "tools" / "giai_v4.py"), f, str(out)],
                           env=env, capture_output=True, text=True, cwd=ROOT)
        sec = time.time() - t0
        prob = json.loads(Path(f).read_text(encoding="utf-8"))
        res = validate_layout(prob, json.loads(out.read_text(encoding="utf-8"))) if out.exists() else {"sets": 0, "valid": False, "util": 0}
        m = re.search(r"nguon: (\w+)", r.stdout)
        events = []
        if tr.exists():
            for ln in tr.read_text().splitlines():
                mm = re.match(r"(\w+) sets=(\d+) t=([\d.]+)", ln)
                if mm:
                    events.append([mm.group(1), int(mm.group(2)), float(mm.group(3))])
    return {"name": name, "sets": res["sets"], "valid": res["valid"], "util": round(res["util"], 4),
            "sec": round(sec, 1), "source": m.group(1) if m else "none", "trace": events}


def main():
    par, outp, files = int(sys.argv[1]), Path(sys.argv[2]), sys.argv[3:]
    done = set()
    if outp.exists():
        done = {json.loads(l)["name"] for l in outp.read_text(encoding="utf-8").splitlines() if l.strip()}
    todo = [f for f in files if Path(f).stem not in done]
    with ThreadPoolExecutor(par) as ex, open(outp, "a", encoding="utf-8") as fo:
        for rec in ex.map(run, todo):
            fo.write(json.dumps(rec) + "\n"); fo.flush()


if __name__ == "__main__":
    main()
