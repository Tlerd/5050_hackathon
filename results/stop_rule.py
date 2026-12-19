import json,sys
sys.path.insert(0,'tools')
import giai_v4
P=r"D:\idea\hackathon_5050\hackathon2026-hybrid\results\z2_v4_trace_tune800.jsonl"
rows=[json.loads(l) for l in open(P) if l.strip()]
rows=[r for r in rows if r.get("valid") and r.get("trace")]
feat={}
for r in rows:
    pr=json.load(open(f"ITHackathon/train/{r['name']}.json")); feat[r['name']]=giai_v4.area_ub(pr)
N=len(rows); full=sum(r['sec'] for r in rows)/N
print("files",N,"mean actual sec",round(full,1),"total sets",sum(r['sets'] for r in rows))
def replay(r,S,tmin,gapmin=None):
    """stop at first tau>=tmin with no new count in the last S s. gapmin: do not stop while ub-n <= gapmin... (keep running when close to bound)"""
    tr=r['trace']; times=[t for _,_,t in tr]; ns=[n for _,n,_ in tr]
    end=r['sec']
    cand=[tmin]+[t+S for t in times]
    tau=end
    for c in sorted(cand):
        c=max(c,tmin)
        if c>=end: break
        last=max([t for t in times if t<=c]) if any(t<=c for t in times) else 0
        if c-last>=S:
            if gapmin is not None and feat[r['name']]-max([n for n,t in zip(ns,times) if t<=c],default=0)<=gapmin: continue
            tau=c;break
    n_at=max([n for n,t in zip(ns,times) if t<=tau],default=0)
    return tau,n_at
print("S  tmin  files_losing  sets_lost  pct_lost  mean_sec  saved%")
res=[]
for S in (8,10,12,15,20,25,30,40):
    for tmin in (15,20,30):
        lose=0;lost=0;tot=0
        for r in rows:
            tau,n=replay(r,S,tmin); tot+=tau
            if n<r['sets']: lose+=1; lost+=r['sets']-n
        res.append((S,tmin,lose,lost,tot/N))
        print(f"{S:2d} {tmin:3d}  {lose:4d} ({100*lose/N:.1f}%)  {lost:4d}  {100*lost/sum(r['sets'] for r in rows):.2f}%  {tot/N:5.1f}  {100*(1-tot/N/full):.0f}%")

print("\n--- with density signal: stop only if density_now < D (density_now = util_final * n_now / n_final)")
best=[]
for S in (10,15,20,25,30):
    for D in (0.70,0.74,0.76,0.78,0.80,0.82):
        lose=0;lost=0;tot=0
        for r in rows:
            tr=r['trace'];times=[t for _,_,t in tr];ns=[n for _,n,_ in tr]
            tau=r['sec']
            for c in sorted([15]+[t+S for t in times]):
                if c>=r['sec']: break
                have=[(n,t) for n,t in zip(ns,times) if t<=c]
                if not have: continue
                n_now=max(n for n,_ in have); last=max(t for _,t in have)
                if c-last<S: continue
                dens=r['util']*n_now/r['sets']
                if dens<D: tau=c;break
            n_at=max([n for n,t in zip(ns,times) if t<=tau],default=0)
            tot+=tau
            if n_at<r['sets']: lose+=1;lost+=r['sets']-n_at
        best.append((lose,S,D,lost,tot/N))
for lose,S,D,lost,m in sorted(best)[:12]:
    print(f"S={S} D<{D}: files_losing={lose} ({100*lose/N:.1f}%) sets_lost={lost} mean_sec={m:.1f} saved={100*(1-m/full):.0f}%")
