import json,sys,math
sys.path.insert(0,'tools')
import giai_v4
from shapely.geometry import Polygon
P=r"D:\idea\hackathon_5050\hackathon2026-hybrid\results\z2_v4_trace_tune800.jsonl"
rows=[json.loads(l) for l in open(P) if l.strip()]
rows=[r for r in rows if r.get("valid") and r.get("trace")]
out=[]
for r in rows:
    pr=json.load(open(f"ITHackathon/train/{r['name']}.json")); L,W=pr["L"],pr["W"]
    tf=r["trace"][-1][2]; n=r["sets"]
    sa=0;cnt=0;mx=0;conv=[];circ=0
    for pc in pr["pieces"]:
        q=pc["quantity"];cnt+=q
        if pc.get("radius"): a=math.pi*pc["radius"]**2;circ+=1;d=2*pc["radius"];conv.append(1.0);mx=max(mx,d*d/(L*W))
        else:
            pg=Polygon(pc["vertices"]);a=pg.area;conv.append(a/pg.convex_hull.area)
            x0,y0,x1,y1=pg.bounds;mx=max(mx,(x1-x0)*(y1-y0)/(L*W))
        sa+=q*a
    ub=giai_v4.area_ub(pr)
    out.append(dict(name=r["name"],sets=n,tf=tf,types=len(pr["pieces"]),cnt=cnt,setarea=sa/(L*W),util=r["util"],maxbb=mx,minconv=min(conv),circ=circ,gap=ub-n,ub=ub))
json.dump(out,open("results/late_features.json","w"))
import statistics as st
def summ(name,sel):
    g=[o for o in out if sel(o)]
    if not g: return
    f=lambda k:(round(st.median(o[k] for o in g),3))
    print(f"{name:10s} n={len(g):3d} sets={f('sets')} types={f('types')} pcs/set={f('cnt')} setarea/sheet={f('setarea')} util={f('util')} maxbb={f('maxbb')} minconv={f('minconv')} circ%={100*sum(o['circ']>0 for o in g)/len(g):.0f} gap={f('gap')} gap/ub={st.median(o['gap']/o['ub'] for o in g):.2f}")
for T in (30,60):
    print("== T",T)
    summ("early",lambda o:o['tf']<=T); summ("late",lambda o:o['tf']>T)
    # single-feature best thresholds
    late=[o['tf']>T for o in out]; N=len(out); base=max(sum(late),N-sum(late))/N
    print("majority baseline acc",round(base,3),"late",sum(late))
    for k in ("sets","cnt","types","setarea","util","maxbb","minconv","gap"):
        best=(0,)
        vs=sorted(set(o[k] for o in out))
        for v in vs:
            for sgn in (1,-1):
                pred=[(o[k]>v)==(sgn==1) for o in out]
                acc=sum(p==l for p,l in zip(pred,late))/N
                if acc>best[0]: best=(acc,v,sgn)
        print(f"  {k:8s} best acc {best[0]:.3f} thr {best[1]} {'late if >' if best[2]==1 else 'late if <='}")
    try:
        from sklearn.tree import DecisionTreeClassifier,export_text
        from sklearn.model_selection import cross_val_score
        ks=["sets","cnt","types","setarea","util","maxbb","minconv","gap"]
        X=[[o[k] for k in ks] for o in out]
        for d in (2,3):
            c=DecisionTreeClassifier(max_depth=d,min_samples_leaf=15,random_state=0)
            print(" tree depth",d,"cv acc",round(cross_val_score(c,X,late,cv=5).mean(),3))
        c=DecisionTreeClassifier(max_depth=3,min_samples_leaf=15,random_state=0).fit(X,late);print(export_text(c,feature_names=ks))
    except Exception as e: print("no sklearn",e)
