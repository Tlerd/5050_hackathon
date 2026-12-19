import json,sys
from shapely.geometry import Polygon,box
from shapely.ops import unary_union
from PIL import Image,ImageDraw
rows=[]
for f in "000134 000243 000429 000442 000560 000637 000055 000498".split():
    pr=json.load(open(f'ITHackathon/train/set_{f}.json')); L,W=pr['L'],pr['W']
    o=json.load(open(f'results/late26/{f}_85.json'));n=len({p['set_id'] for p in o['placements']})
    polys=[Polygon(p['vertices']) for p in o['placements']]
    setarea=sum(Polygon(pc['vertices']).area*pc['quantity'] for pc in pr['pieces'] if not pc.get('radius'))
    free=box(0,0,L,W).difference(unary_union(polys))
    d=15  # free pockets that fit a 30 mm wide disc
    core=free.buffer(-d).buffer(d)
    comps=sorted((g.area for g in (core.geoms if hasattr(core,'geoms') else [core])),reverse=True)
    tail=free.intersection(box(0.85*L,0,L,W)).area
    # x extent of the layout
    xmax=max(p.bounds[2] for p in polys)
    big=[c for c in comps if c>=0.1*setarea]
    rows.append((f,n,free.area/setarea,core.area/setarea,len(comps),sum(big)/setarea,comps[0]/setarea,tail/free.area,xmax/L))
    print(f"{f} sets={n} free={free.area/setarea:.2f} sets-worth; pockets(>=30mm wide)={core.area/setarea:.2f}; n_pockets={len(comps)}; pockets>=0.1set total={sum(big)/setarea:.2f} ({len(big)}); biggest pocket={comps[0]/setarea:.2f} set; free in last 15% of sheet={100*tail/free.area:.0f}%; layout x-extent={xmax/L:.2f}")
    if f in("000134","000560"):
        sc=0.4;im=Image.new("RGB",(round(L*sc),round(W*sc)),"white");d=ImageDraw.Draw(im)
        for p in polys: d.polygon([(x*sc,y*sc) for x,y in p.exterior.coords],fill="#9ec5e8",outline="#222")
        for g in (core.geoms if hasattr(core,'geoms') else [core]):
            if g.area>=0.1*setarea: d.polygon([(x*sc,y*sc) for x,y in g.exterior.coords],fill="#f4a6a6",outline="#c00")
        d.rectangle([0,0,im.width-1,im.height-1],outline="black",width=2)
        im.save(f"results/late26/img_{f}.png")
