# Đo rủi ro giới hạn giờ: chạy CLI từng file như máy chấm (tiến trình mới), đo wall từ lúc khởi động tiến trình
import os, sys, json, subprocess, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
RES = ROOT / "results"; TMP = RES / "do_gio_tmp"; TMP.mkdir(exist_ok=True)
LOG = RES / "do_han_gio_log.jsonl"
WORKERS = 7
# 30 file chậm nhất theo lần chạy 7 tiến trình + file 0, 8, 100
rs = [json.loads(l) for l in open(RES / "chay_1000_dung_log.jsonl", encoding="utf-8")]
cham = [r["file"] for r in sorted(rs, key=lambda r: -r["wall"])[:30]]
FILES = cham + [f"ITHackathon/train/set_{i:06d}.json" for i in (0, 8, 100) if f"ITHackathon/train/set_{i:06d}.json" not in cham]
# Mức giả lập: giới hạn giờ chia cho 1, 1,5, 2 (máy chậm hơn 1,5 và 2 lần)
MUC = {"x1.0": 110.0, "x1.5": 110.0 / 1.5, "x2.0": 110.0 / 2}
PY = sys.executable


def lenh(ver, f, lim, out):
    vao = str(ROOT / f)
    if ver == "truoc":
        return [PY, str(ROOT / "scripts/chay_cu.py"), vao, out, str(lim)], {}
    env = {"XEP_HAN_GIO": str(lim)}
    if ver == "sau_khong_giam":
        env["XEP_GIAM_CUOI"] = "0"
    return [PY, str(ROOT / "scripts/xep_hinh.py"), vao, out], env


def chay(job):
    ver, muc, f = job
    lim = MUC[muc]
    out = str(TMP / f"{ver}_{muc}_{Path(f).stem}.json")
    cmd, env = lenh(ver, f, lim, out)
    t0 = time.perf_counter()
    p = subprocess.run(cmd, capture_output=True, text=True, env={**os.environ, **env, "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1"})
    wall = time.perf_counter() - t0
    return {"ver": ver, "muc": muc, "file": f, "wall": round(wall, 2), "het_gio": "HET_GIO" in p.stderr, "out": out, "rc": p.returncode}


if __name__ == "__main__":
    xong = set()
    if LOG.exists():
        for l in open(LOG, encoding="utf-8"):
            if l.strip():
                r = json.loads(l); xong.add((r["ver"], r["muc"], r["file"]))
    jobs = [(v, m, f) for m in MUC for v in ("truoc", "sau", "sau_khong_giam") for f in FILES if (v, m, f) not in xong]
    print(len(FILES), "file;", len(jobs), "luot chay con lai", flush=True)
    t0 = time.time()
    with ThreadPoolExecutor(WORKERS) as ex, open(LOG, "a", encoding="utf-8") as lg:
        for i, r in enumerate(ex.map(chay, jobs), 1):
            lg.write(json.dumps(r) + "\n"); lg.flush()
            if i % 10 == 0:
                print(i, "/", len(jobs), f"{time.time()-t0:.0f}s", flush=True)
    # Kiểm hợp lệ tuần tự sau khi xong, để không làm nhiễu số đo giờ
    from kiem_tra import validate_layout
    out = []
    for l in open(LOG, encoding="utf-8"):
        r = json.loads(l)
        de = json.load(open(ROOT / r["file"], encoding="utf-8"))
        kq = json.load(open(r["out"], encoding="utf-8"))
        v = validate_layout(de, kq)
        r.update(valid=bool(v["valid"]), util=float(v["util"]), sets=int(v["sets"]))
        out.append(r)
    json.dump(out, open(RES / "do_han_gio_ket_qua.json", "w", encoding="utf-8"))
    print("XONG", flush=True)
