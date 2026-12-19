import json,os,subprocess,sys,time
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0,'tools');sys.path.insert(0,'python')
import giai_v4
from kiem_tra import validate_layout
EXE=os.path.abspath('rust/target/release/xep_rust.exe'); OUT='results/stall2'; os.makedirs(OUT,exist_ok=True)
def run(name,label,cfgp,threads):
    inp=f'ITHackathon/train/{name}.json'; prob=json.load(open(inp))
    c=json.load(open(cfgp)); ub=min(giai_v4.pigeonhole_ub(prob),giai_v4.area_ub(prob))
    c['sparrow_sep']['max_sets']=int(ub); c['sparrow_sep']['sep_threads']=threads
    cp=f'{OUT}/cfg_{name}_{label}.json'; json.dump(c,open(cp,'w')); o=f'{OUT}/{name}_{label}.json'; t=time.time()
    with open(f'{OUT}/{name}_{label}.log','w') as lg:
        subprocess.run([EXE,inp,o,'--mode','deep','--config',cp,'--seed','42','--time-limit','85','--safety-margin','3'],env=dict(os.environ,XEP_DEBUG_SEP='1'),stderr=lg,stdout=subprocess.DEVNULL)
    sec=time.time()-t; r=validate_layout(prob,json.load(open(o)))
    n=sum(1 for l in open(f'{OUT}/{name}_{label}.log') if l.startswith('[STALL]'))
    return f"{name} {label} valid {r['valid']} sets {r['sets']} util {r['util']:.4f} sec {sec:.1f} stalls {n}"
files=json.load(open('results/pf10.json'))
def job(a): return run(*a)
tasks=[(f,l,c,2) for f in files for l,c in (('base','results/v4_config.json'),('stall','results/v4_stall25.json'))]
tasks+= [('set_000134',l+'_full',c,0) for l,c in (('base','results/v4_config.json'),('stall','results/v4_stall25.json'))]
# 134 full-thread runs must not share the machine with others: run them last, one at a time
with ThreadPoolExecutor(2) as ex:
    for line in ex.map(job,tasks[:-2]): print(line,flush=True)
for t in tasks[-2:]: print(job(t),flush=True)
print('done')
