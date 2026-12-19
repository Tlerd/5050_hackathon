import json,os,subprocess,sys,time
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0,'tools');sys.path.insert(0,'python')
import giai_v4
from kiem_tra import validate_layout
EXE=os.path.abspath('rust/target/release/xep_rust.exe'); OUT='results/stall26'; os.makedirs(OUT,exist_ok=True)
FILES="055 069 070 100 120 134 147 243 297 316 404 427 428 429 442 445 479 498 501 543 560 627 637 643 663 687".split()
def run(name,label,cfgp,seed):
    inp=f'ITHackathon/train/{name}.json'; prob=json.load(open(inp))
    c=json.load(open(cfgp)); ub=min(giai_v4.pigeonhole_ub(prob),giai_v4.area_ub(prob))
    c['sparrow_sep']['max_sets']=int(ub); c['sparrow_sep']['sep_threads']=3
    tag=f'{name}_{label}_s{seed}'; cp=f'{OUT}/cfg_{tag}.json'; json.dump(c,open(cp,'w')); o=f'{OUT}/{tag}.json'; t=time.time()
    with open(f'{OUT}/{tag}.log','w') as lg:
        subprocess.run([EXE,inp,o,'--mode','deep','--config',cp,'--seed',str(seed),'--time-limit','85','--safety-margin','3'],env=dict(os.environ,XEP_DEBUG_SEP='1'),stderr=lg,stdout=subprocess.DEVNULL)
    sec=time.time()-t; r=validate_layout(prob,json.load(open(o)))
    n=sum(1 for l in open(f'{OUT}/{tag}.log') if l.startswith('[STALL]'))
    return json.dumps(dict(name=name,label=label,seed=seed,valid=r['valid'],sets=r['sets'],util=round(r['util'],4),sec=round(sec,1),stalls=n))
def job(a): return run(*a)
tasks=[]
for seed in (42,1042):
    for f in FILES:
        for l,c in (('base','results/v4_config.json'),('stall','results/v4_stall25.json')):
            tasks.append((f'set_000{f}',l,c,seed))
with ThreadPoolExecutor(2) as ex:
    for line in ex.map(job,tasks): print(line,flush=True)
print('done',flush=True)
