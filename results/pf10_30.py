import json,os,subprocess,sys,time
sys.path.insert(0,'tools');sys.path.insert(0,'python')
from kiem_tra import validate_layout
for f in json.load(open('results/pf10.json')):
    inp=f'ITHackathon/train/{f}.json'; prob=json.load(open(inp)); out=f'results/pf10_{f}_30.json'; t=time.time()
    subprocess.run([sys.executable,'tools/giai_v4.py',inp,out],env=dict(os.environ,XEP_PORTFOLIO='2',XEP_SEP_THREADS='1',XEP_TIME_LIMIT='30'),capture_output=True)
    r=validate_layout(prob,json.load(open(out)))
    print(f,'valid',r['valid'],'sets',r['sets'],'util',round(r['util'],4),'sec',round(time.time()-t,1),flush=True)
