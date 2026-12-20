"""Build dist/BanCat.exe (needs: pip install pyinstaller shapely numpy). Run from the repo root: python exe/build_exe.py"""
import os
import subprocess
import sys

SEP = os.pathsep
datas = [
    ("public", "public"),
    ("ITHackathon/train", "ITHackathon/train"),
    ("backend/config/demo.json", "backend/config"),
    ("backend/vendor/v4/xep_rust.exe", "backend/vendor/v4"),
    ("backend/vendor/ts", "backend/vendor/ts"),
    ("python/kiem_tra.py", "python"),
    ("python/xep_hinh.py", "python"),
    ("tools/giai_v4.py", "tools"),
    ("tools/lattice_v2.py", "tools"),
    ("results/deep_config.json", "results"),
    ("results/deep_sparrow_config.json", "results"),
    ("results/fast_density_config.json", "results"),
    ("results/v4_config.json", "results"),
]
hidden = ["shapely", "shapely.geometry", "shapely.affinity", "shapely.strtree", "numpy", "bisect", "collections",
          "tempfile", "threading", "subprocess", "itertools", "heapq", "random", "functools", "argparse", "statistics",
          "dataclasses", "datastore"]
cmd = [sys.executable, "-m", "PyInstaller", "--noconfirm", "--onefile", "--name", "BanCat", "--console",
       "--paths", "backend/server", "--distpath", "dist", "--workpath", "build_exe", "--specpath", "build_exe"]
for src, dst in datas:
    cmd += ["--add-data", f"{os.path.abspath(src)}{SEP}{dst}"]
for h in hidden:
    cmd += ["--hidden-import", h]
cmd += [os.path.abspath("exe/launcher.py")]
subprocess.run(cmd, check=True)
