import json,sys
P=r"D:\idea\hackathon_5050\hackathon2026-hybrid\results\z2_v4_trace_tune800.jsonl"
rows=[json.loads(l) for l in open(P) if l.strip()]
rows=[r for r in rows if r.get("valid") and r.get("trace")]
print("files",len(rows),"final sets",sum(r["sets"] for r in rows),"mean sec",round(sum(r["sec"] for r in rows)/len(rows),1))
def at(r,T):
    best=0
    for ph,n,t in r["trace"]:
        if t<=T: best=max(best,n)
    return best
fin=[max(n for _,n,_ in r["trace"]) for r in rows]
for T in (20,30,40,60,85):
    lost=[(r["sets"]-at(r,T)) for r in rows]
    reached=sum(1 for l in lost if l<=0)
    nl=[l for l in lost if l>0]
    print(f"T={T}: reached_final={reached}/{len(rows)} files_losing={len(nl)} sets_lost={sum(nl)} max_loss={max(nl) if nl else 0} pct={100*sum(nl)/sum(r['sets'] for r in rows):.2f}%")
