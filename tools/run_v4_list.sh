#!/bin/bash
# usage: run_v4_list.sh PAR FILE... ; runs tools/giai_v4.py on each file, prints name, judge result and sources
par=$1; shift; mkdir -p .tmpout
run() { f=$1; b=$(basename $f .json); s=$(date +%s.%N)
  line=$(PYTHONUTF8=1 python tools/giai_v4.py $f .tmpout/$b.v4.json 2>&1 | tail -1); e=$(date +%s.%N)
  PYTHONUTF8=1 python -c "
import sys,json;sys.path.insert(0,'python');from kiem_tra import validate_layout
p=json.load(open('$f'));o=json.load(open('.tmpout/$b.v4.json'))
r=validate_layout(p,o);print('v4','$b',r['sets'],r['valid'],round(r['util'],4),round($e-$s,1),'|','''$line''',flush=True)"; }
i=0; for f in "$@"; do run $f & i=$((i+1)); if [ $i -ge $par ]; then wait -n; i=$((i-1)); fi; done; wait
