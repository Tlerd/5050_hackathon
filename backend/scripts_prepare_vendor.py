"""Copy what the Vercel function needs into backend/vendor/ (run before `vercel deploy`, from the repo root).

    python backend/scripts_prepare_vendor.py [--rust-bin PATH_TO_LINUX_xep_rust] [--hybrid-bin PATH]

- vendor/python/kiem_tra.py   judge (needs shapely, listed in requirements.txt)
- vendor/python/xep_hinh.py   Python baseline CLI
- vendor/rust/..., vendor/hybrid/...  Linux x86_64 builds of the Rust CLIs (cargo build --release on Linux or WSL)
The vendor/ folder is git-ignored. TypeScript modes need Node, which the Python runtime does not provide: see backend/VERCEL.md.
"""
import argparse
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VENDOR = ROOT / "backend" / "vendor"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--rust-bin")
    ap.add_argument("--hybrid-bin")
    a = ap.parse_args()
    (VENDOR / "python").mkdir(parents=True, exist_ok=True)
    for f in ("kiem_tra.py", "xep_hinh.py"):
        shutil.copy2(ROOT / "python" / f, VENDOR / "python" / f)
    for name, src in (("rust", a.rust_bin), ("hybrid", a.hybrid_bin)):
        if src:
            (VENDOR / name).mkdir(parents=True, exist_ok=True)
            dst = VENDOR / name / "xep_rust"
            shutil.copy2(src, dst)
            dst.chmod(0o755)
    print("vendor ready:", sorted(str(p.relative_to(VENDOR)) for p in VENDOR.rglob("*") if p.is_file()))


if __name__ == "__main__":
    main()
