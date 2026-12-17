# So sánh bản trước và sau khi sửa hình tròn: chạy CLI, kiểm bằng kiem_tra.py, đo giờ
import subprocess, sys, time, re
from pathlib import Path
R = Path(__file__).resolve().parent.parent.parent
T = R / "tests" / "test_tron"
tests = sorted(T.glob("tron_*.json")) + [R / "ITHackathon/train/set_000000.json", R / "ITHackathon/train/set_000008.json", R / "ITHackathon/train/set_000100.json"]
for f in tests:
    out = []
    for nhan, script_path in (("truoc", R / "archive" / "xep_hinh_truoc_sua_tron.py"), ("sau", R / "python" / "xep_hinh.py")):
        kq = T / f"so_sanh_{nhan}.json"
        t0 = time.time()
        subprocess.run([sys.executable, str(script_path), str(f), str(kq)], capture_output=True, text=True)
        giay = time.time() - t0
        ra = subprocess.run([sys.executable, str(R / "python" / "kiem_tra.py"), str(f), str(kq)], capture_output=True, text=True).stdout
        m = re.search(r"Hop le: (\w+) \| So bo: (\d+).*dung vai: ([\d.]+)%", ra)
        out.append(f"{nhan}: {m.group(1)} {m.group(2)} bo {m.group(3)}% {giay:.1f}s" if m else f"{nhan}: LOI {ra[:80]}")
    print(f.stem.ljust(22), " | ".join(out), flush=True)
