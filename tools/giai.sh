#!/bin/sh
# Solve one file (Rust + Sparrow and lattice side by side, see giai_v4.py) and print the judge result. Works in Docker, on Colab and in WSL / Linux.
# Usage: giai.sh IN.json OUT.json
# Env: XEP_BIN (solver path), XEP_CONFIG (config path), XEP_TIME_LIMIT (85), XEP_SAFETY (3),
#      XEP_SEP_THREADS (0 = auto), XEP_JUDGE_DIR (folder with kiem_tra.py; empty = skip judging).
set -e
here=$(cd "$(dirname "$0")" && pwd)
in=$1; out=$2
if [ -z "$in" ] || [ -z "$out" ]; then echo "usage: giai.sh IN.json OUT.json" >&2; exit 2; fi
bin=${XEP_BIN:-$here/xep_rust}
[ -x "$bin" ] || bin=$here/../rust/target/release/xep_rust
cfg=${XEP_CONFIG:-$here/config.json}
[ -f "$cfg" ] || cfg=$here/../results/v4_config.json
judge=${XEP_JUDGE_DIR-$here/python}
[ -f "$judge/kiem_tra.py" ] || judge=$here/../python
XEP_BIN=$bin XEP_CONFIG=$cfg python3 "$here/giai_v4.py" "$in" "$out"
if [ -n "$judge" ] && [ -f "$judge/kiem_tra.py" ]; then
  python3 "$judge/kiem_tra.py" "$in" "$out"
fi
