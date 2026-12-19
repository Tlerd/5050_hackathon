#!/bin/bash
# usage: run_ratio.sh CONFIG... ; 3 seeds x 2 files, 2 runs at a time; prints one line per run
mkdir -p .tmpout
for cfg in "$@"; do for seed in 1 2 3; do
  for f in 000000 000005; do ( s=$(date +%s.%N); ./rust/target/release/xep_rust.exe ITHackathon/train/set_$f.json .tmpout/o_${f}.json --mode deep --config $cfg --seed $seed --time-limit 85 --safety-margin 3 --threads 1 >/dev/null 2>&1; e=$(date +%s.%N); PYTHONUTF8=1 python -c "
import sys,json;sys.path.insert(0,'python');from kiem_tra import validate_layout
p=json.load(open('ITHackathon/train/set_$f.json'));o=json.load(open('.tmpout/o_$f.json'))
r=validate_layout(p,o);print('$cfg',$seed,'$f',r['sets'],r['valid'],round($e-$s,1),flush=True)" ) & done; wait
done; done
