"""Offline stop-rule simulation from run traces. Usage: python tools/phan_tich_dung.py TRACE.jsonl FEATURES.jsonl
Rule: after the last gain, stop Y seconds later (+3 s overhead). A file "loses" when some gain came after a gap > Y."""
import json, sys, statistics as st
R = [json.loads(l) for l in open(sys.argv[1])]
F = {json.loads(l)["name"]: json.loads(l) for l in open(sys.argv[2])}
rows = [(r, F[r["name"]]) for r in R if r["trace"]]


def sim(Yf, ov=3.0):
    lost = T = 0
    for r, f in rows:
        ev, sa = r["trace"], f["set_area"]
        t_last, kept, br = ev[0][2], ev[0][1], False
        for a, b in zip(ev, ev[1:]):
            if b[2] - a[2] > Yf(a[1] * sa / 9e6):
                br = True
                break
            kept, t_last = b[1], b[2]
        T += min(r["sec"], t_last + Yf(kept * sa / 9e6) + ov)
        lost += br
    return lost, round(T / len(rows), 1)


print("files", len(rows), "mean sec", round(st.mean(r["sec"] for r, _ in rows), 1),
      "mean last-gain time", round(st.mean(r["trace"][-1][2] for r, _ in rows), 1))
for Y in (10, 20, 30, 40, 50, 60, 70):
    print("flat Y", Y, "lost files, mean sec:", sim(lambda d: Y))
for a, b in ((10, 100), (10, 200), (5, 250), (20, 100)):
    print(f"Y = {a} + {b}*10*max(0, density-0.70):", sim(lambda d: a + b * 10 * max(0, d - 0.70)))
print("oracle (Y = largest gap of that file, not knowable):",
      round(st.mean(min(r["sec"], r["trace"][-1][2] + max([b[2] - a[2] for a, b in zip(r["trace"], r["trace"][1:])] or [0]) + 3) for r, _ in rows), 1))
