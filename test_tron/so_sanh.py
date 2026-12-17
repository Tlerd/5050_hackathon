# So sánh bản trước và sau khi sửa hình tròn: chạy CLI, kiểm bằng kiem_tra.py, đo giờ
import subprocess, sys, time, re
from pathlib import Path
R = Path(__file__).resolve().parent.parent
S = R / "scripts"
tests = sorted((R / "test_tron").glob("tron_*.json")) + [R / "ITHackathon/train/set_000000.json", R / "ITHackathon/train/set_000008.json", R / "ITHackathon/train/set_000100.json"]
for f in tests:
    out = []
    for nhan, script in (("truoc", "xep_hinh_truoc_sua_tron.py"), ("sau", "xep_hinh.py")):
        kq = R / "test_tron" / f"so_sanh_{nhan}.json"
        t0 = time.time()
        subprocess.run([sys.executable, str(S / script), str(f), str(kq)], capture_output=True, text=True)
        giay = time.time() - t0
        ra = subprocess.run([sys.executable, str(S / "kiem_tra.py"), str(f), str(kq)], capture_output=True, text=True).stdout
        m = re.search(r"Hop le: (\w+) \| So bo: (\d+).*dung vai: ([\d.]+)%", ra)
        out.append(f"{nhan}: {m.group(1)} {m.group(2)} bo {m.group(3)}% {giay:.1f}s" if m else f"{nhan}: LOI {ra[:80]}")
    print(f.stem.ljust(22), " | ".join(out), flush=True)
