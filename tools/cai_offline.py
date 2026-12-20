"""Install from the offline pack on the target machine (no network needed).
Usage (from the repo root): python tools/cai_offline.py <pack_dir> [--build]
  1. pip install numpy + shapely from <pack_dir>/wheels (no index)
  2. write .cargo/config.toml (repo root; cargo reads it from the working directory upward) so cargo uses <pack_dir>/vendor
  3. with --build: cargo build --release --offline, else copy <pack_dir>/xep_rust[.exe] into rust/target/release/"""
import os, shutil, subprocess, sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
pack = Path(sys.argv[1]).resolve()
subprocess.run([sys.executable, "-m", "pip", "install", "--no-index", "--find-links", str(pack / "wheels"), "numpy", "shapely"], check=True)
cfg = root / ".cargo"
cfg.mkdir(exist_ok=True)
(cfg / "config.toml").write_text(
    '[source.crates-io]\nreplace-with = "vendored-sources"\n\n[source.vendored-sources]\ndirectory = "%s"\n' % (pack / "vendor").as_posix(),
    encoding="utf-8")
exe = "xep_rust.exe" if os.name == "nt" else "xep_rust"
if "--build" in sys.argv:
    subprocess.run(["cargo", "build", "--release", "--offline", "--manifest-path", str(root / "rust" / "Cargo.toml")], check=True)
else:
    dst = root / "rust" / "target" / "release"
    dst.mkdir(parents=True, exist_ok=True)
    shutil.copy2(pack / exe, dst / exe)
print("offline install done")
