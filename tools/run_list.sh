#!/bin/bash
# usage: run_list.sh CONFIG PAR FILE... ; runs each file with CONFIG (deep mode, 85 s), PAR at a time
cfg=$1; par=$2; shift 2; mkdir -p .tmpout
run() { f=$1; b=$(basename $f .json); s=$(date +%s.%N)
  ./rust/target/release/xep_rust.exe $f .tmpout/$b.$(basename $cfg) --mode deep --config $cfg --time-limit 85 --safety-margin 3 --threads 1 >/dev/null 2>&1; e=$(date +%s.%N)
  PYTHONUTF8=1 python -c "
import sys,json;sys.path.insert(0,'python');from kiem_tra import validate_layout
p=json.load(open('$f'));o=json.load(open('.tmpout/$b.$(basename $cfg)'))
r=validate_layout(p,o);print('$(basename $cfg)','$b',r['sets'],r['valid'],round(r['util'],4),round($e-$s,1),flush=True)"; }
i=0; for f in "$@"; do run $f & i=$((i+1)); if [ $i -ge $par ]; then wait -n; i=$((i-1)); fi; done; wait
