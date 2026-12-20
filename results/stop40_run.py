import json,os,subprocess,sys,time
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0,'python')
from kiem_tra import validate_layout
BIN=os.path.abspath('rust/target/release/xep_rust.exe'); OUT='results/stop40'; os.makedirs(OUT,exist_ok=True)
held=json.load(open('splits/split_seed42.json'))['held_out']
def run(p):
    name=os.path.basename(p)[:-5]; prob=json.load(open(p)); o=f'{OUT}/{name}.json'; t=time.time()
    subprocess.run([sys.executable,'tools/giai_v4.py',p,o],env=dict(os.environ,XEP_BIN=BIN,XEP_CONFIG='results/v4_stop40.json',XEP_PORTFOLIO='1',XEP_TIME_LIMIT='85'),capture_output=True)
    sec=time.time()-t; r=validate_layout(prob,json.load(open(o)))
    return f"v4stop40 {name} {r['sets']} {r['valid']} {r['util']:.4f} {sec:.1f}"
with ThreadPoolExecutor(3) as ex, open('results/stop40_holdout200.txt','w') as f:
    for line in ex.map(run,held): f.write(line+'\n'); f.flush()
    f.write('done\n')
