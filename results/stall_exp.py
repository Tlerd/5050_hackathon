import json,os,subprocess,sys,time
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0,'python')
from kiem_tra import validate_layout
BIN=os.path.abspath('rust/target/release/xep_rust.exe')
def run(name,label,cfg,threads,tl='85'):
    inp=f'ITHackathon/train/{name}.json'; prob=json.load(open(inp)); out=f'results/stall_{name}_{label}.json'; t=time.time()
    subprocess.run([sys.executable,'tools/giai_v4.py',inp,out],env=dict(os.environ,XEP_BIN=BIN,XEP_CONFIG=cfg,XEP_PORTFOLIO='1',XEP_SEP_THREADS=str(threads),XEP_TIME_LIMIT=tl),capture_output=True)
    r=validate_layout(prob,json.load(open(out)))
    return f"{name} {label} valid {r['valid']} sets {r['sets']} util {r['util']:.4f} sec {time.time()-t:.1f}"
files=json.load(open('results/pf10.json'))
def job(a):
    return run(*a)
tasks=[(f,l,c,2) for f in files for l,c in (('base','results/v4_config.json'),('stall25','results/v4_stall25.json'))]
with ThreadPoolExecutor(2) as ex:
    for line in ex.map(job,tasks): print(line,flush=True)
print('--- 134 full threads',flush=True)
for l,c in (('base','results/v4_config.json'),('stall25','results/v4_stall25.json')):
    print(run('set_000134',l+'_full',c,0),flush=True)
