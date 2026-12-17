import json, glob
from shapely.geometry import Polygon
from math import pi

files = sorted(glob.glob("ITHackathon/**/set_*.json", recursive=True))
print("So file:", len(files))

if not files:
    raise FileNotFoundError("No set_*.json files found in the directory.")

with open(files[0], encoding="utf-8") as f:
    data = json.load(f)

L, W = data.get("L", 6000), data.get("W", 1500)
area_set = 0

for p in data["pieces"]:
    if p.get("radius") is not None:
        a  = pi * p["radius"] ** 2
    else:
        a = Polygon(p["vertices"]).area

    qty = p["quantity"]
    area_set += a * qty
    print(p["id"], "SL:", qty, "dien_tich:", round(a))

max_sets = int(L*W // area_set) if area_set > 0 else 0
print("Dien tich 1 bo:", round(area_set), "| Toi da ly thuyet:", max_sets, "bo")
