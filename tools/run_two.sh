#!/bin/bash
# usage: run_two.sh CONFIG  -> runs set_000000 and set_000005 in parallel, prints sets/valid/time
cfg=$1; mkdir -p .tmpout
for f in 000000 000005; do ( s=$(date +%s.%N); ./rust/target/release/xep_rust.exe ITHackathon/train/set_$f.json .tmpout/o_$f.json --mode deep --config $cfg --time-limit 85 --safety-margin 3 --threads 1 >/dev/null 2>&1; e=$(date +%s.%N); PYTHONUTF8=1 python -c "
import sys,json;sys.path.insert(0,'python');from kiem_tra import validate_layout
p=json.load(open('ITHackathon/train/set_$f.json'));o=json.load(open('.tmpout/o_$f.json'))
r=validate_layout(p,o);print('$f',r['sets'],r['valid'],round(r['util'],4),round($e-$s,1),'s')" ) & done; wait
