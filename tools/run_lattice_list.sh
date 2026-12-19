#!/bin/bash
# usage: run_lattice_list.sh PAR BUDGET FILE... ; one line per file: name sets valid util sec
par=$1; budget=$2; shift 2; mkdir -p .tmpout
run() { f=$1; b=$(basename $f .json); s=$(date +%s.%N)
  PYTHONUTF8=1 python tools/lattice_v2.py $f .tmpout/$b.lat.json --budget $budget >/dev/null 2>&1; e=$(date +%s.%N)
  PYTHONUTF8=1 python -c "
import sys,json;sys.path.insert(0,'python');from kiem_tra import validate_layout
p=json.load(open('$f'));o=json.load(open('.tmpout/$b.lat.json'))
r=validate_layout(p,o);print('lattice','$b',r['sets'],r['valid'],round(r['util'],4),round($e-$s,1),flush=True)"; }
i=0; for f in "$@"; do run $f & i=$((i+1)); if [ $i -ge $par ]; then wait -n; i=$((i-1)); fi; done; wait
