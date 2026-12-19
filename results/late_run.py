import json,os,subprocess,sys,time
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0,'tools');sys.path.insert(0,'python')
import giai_v4
from kiem_tra import validate_layout
EXE=os.path.abspath('backend/vendor/v4/xep_rust.exe'); OUT='results/late26'
def run(f,tl):
    inp=f'ITHackathon/train/set_{f}.json'; prob=json.load(open(inp))
    c=json.load(open('results/v4_config.json')); ub=min(giai_v4.pigeonhole_ub(prob),giai_v4.area_ub(prob))
    c['sparrow_sep']['max_sets']=int(ub); c['sparrow_sep']['sep_threads']=2
    cp=f'{OUT}/cfg_{f}_{tl}.json'; json.dump(c,open(cp,'w'))
    o=f'{OUT}/{f}_{tl}.json'; t=time.time()
    with open(f'{OUT}/{f}_{tl}.log','w') as lg:
        subprocess.run([EXE,inp,o,'--mode','deep','--config',cp,'--seed','42','--time-limit',str(tl),'--safety-margin','3'],env=dict(os.environ,XEP_DEBUG_SEP='1'),stderr=lg,stdout=subprocess.DEVNULL)
    r=validate_layout(prob,json.load(open(o)))
    print(f,tl,'valid',r['valid'],'sets',r['sets'],'util',round(r['util'],4),'sec',round(time.time()-t,1),'ub',ub,flush=True)
def job(f):
    run(f,30); run(f,85)
with ThreadPoolExecutor(2) as ex: list(ex.map(job,sys.argv[1:]))
