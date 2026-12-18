"""Density stats of hybrid results: d = n*A'_set/(L*W), A'_i = A_i + P_i*g/2 + pi*g^2/16."""
import json, math, sys
from pathlib import Path
def aset(p, g=1.0):
    t = 0.0
    for pc in p["pieces"]:
        if pc.get("radius"):
            r = pc["radius"]; a, per = math.pi*r*r, 2*math.pi*r
        else:
            v = pc["vertices"]; k = len(v)
            a = abs(sum(v[i][0]*v[(i+1)%k][1]-v[(i+1)%k][0]*v[i][1] for i in range(k)))/2
            per = sum(math.dist(v[i], v[(i+1)%k]) for i in range(k))
        t += pc["quantity"]*(a+per*g/2+math.pi*g*g/16)
    return t
rows = []
for line in open(sys.argv[1], encoding="utf-8"):
    r = json.loads(line)
    p = json.load(open(r["file"], encoding="utf-8"))
    A = aset(p); LW = p.get("L", 6000)*p.get("W", 1500)
    rows.append((r["sets"]*A/LW, r["sets"], math.floor(LW/A), (r["sets"]+1)*A/LW))
d = sorted(x[0] for x in rows); n = len(d)
q = lambda f: d[min(n-1, int(f*n))]
print("n", n, "density p50/p90/p99/max", round(q(.5),4), round(q(.9),4), round(q(.99),4), round(d[-1],4))
gap = [x[2]-x[1] for x in rows]
print("n_max-n: mean", sum(gap)/n, "min", min(gap), "files at n_max", sum(g==0 for g in gap))
d1 = sorted(x[3] for x in rows)
print("d(n+1) p50/p90/p99", round(d1[n//2],4), round(d1[int(.9*n)],4), round(d1[int(.99*n)],4))
