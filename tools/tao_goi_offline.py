"""Build the offline pack for a machine without network (run once, with network, from the repo root).
Output folder (argument, default ../offline_pack):
  vendor/           Rust crates (cargo vendor)
  wheels/           Python wheels (numpy, shapely) for `pip install --no-index --find-links wheels`
  xep_rust.exe      prebuilt solver
Usage: python tools/tao_goi_offline.py [out_dir]"""
import subprocess, sys, shutil, os
from pathlib import Path

root = Path(__file__).resolve().parent.parent
out = Path(sys.argv[1] if len(sys.argv) > 1 else root.parent / "offline_pack").resolve()
out.mkdir(parents=True, exist_ok=True)
run = lambda *a, **k: subprocess.run(a, check=True, **k)

run("cargo", "vendor", "--manifest-path", str(root / "rust" / "Cargo.toml"), str(out / "vendor"))
run("cargo", "build", "--release", "--manifest-path", str(root / "rust" / "Cargo.toml"))
exe = "xep_rust.exe" if os.name == "nt" else "xep_rust"
shutil.copy2(root / "rust" / "target" / "release" / exe, out / exe)
run(sys.executable, "-m", "pip", "download", "-d", str(out / "wheels"), "numpy", "shapely==2.2.0")
print("On the target machine: python tools/cai_offline.py", out, "\npack ready:", out)
