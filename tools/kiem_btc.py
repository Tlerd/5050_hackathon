"""Check a layout on the organizer's page (read-only: never presses "Nop").
Usage: python tools/kiem_btc.py de.json kq.json [url]
Needs network and `pip install playwright` + a browser. Steps:
  1. paste the input JSON into the page, 2. convert the output (adds rotation/x/y, because the page importer
  reads `vertices` only for 0/90/180/270 degrees), 3. load it with "Nap bo tri", 4. print the "Vi pham" counter."""
import json, math, re, sys, tempfile, time
from pathlib import Path
from playwright.sync_api import sync_playwright

URL = "https://it-hackathon-2026.vercel.app/"


def centroid(p):
    t = n = i = 0.0
    for k in range(len(p)):
        r, o = p[k]; a, c = p[(k + 1) % len(p)]; m = r * c - a * o
        t += m; n += (r + a) * m; i += (o + c) * m
    return (n / (3 * t), i / (3 * t)) if t else (0, 0)


def convert(inp, kq):
    pc = {p["id"]: p for p in inp["pieces"] if "vertices" in p}
    out = []
    for m in kq["placements"]:
        q = dict(m)
        if "vertices" in m and m["piece_id"] in pc:
            P, V = pc[m["piece_id"]]["vertices"], m["vertices"]
            g = centroid(P)
            R = max(math.hypot(x - g[0], y - g[1]) for x, y in P)
            ang = lambda A: math.degrees(math.atan2(A[1][1] - A[0][1], A[1][0] - A[0][0]))
            c = centroid(V)
            q.update(rotation=round((ang(V) - ang(P)) % 360.0, 10), x=round(c[0] - R, 10), y=round(c[1] - R, 10))
        out.append(q)
    return {"placements": out}


def main():
    inp_path, kq_path = sys.argv[1], sys.argv[2]
    inp = json.loads(Path(inp_path).read_text(encoding="utf-8"))
    kq = json.loads(Path(kq_path).read_text(encoding="utf-8"))
    tmp = Path(tempfile.mkdtemp()) / "kq_site.json"
    tmp.write_text(json.dumps(convert(inp, kq)), encoding="utf-8")
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": 1400, "height": 900})
        pg.goto((sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else URL))
        time.sleep(2)
        pg.evaluate('document.querySelectorAll(".rules-backdrop").forEach(e=>e.remove())')
        pg.get_by_role("textbox", name="Nội dung JSON đầu vào").fill(json.dumps(inp))
        time.sleep(1)
        with pg.expect_file_chooser() as fc:
            pg.get_by_role("button", name="Nạp bố trí").click()
        fc.value.set_files(str(tmp))
        seq = []
        for _ in range(12):  # the counter is computed after a delay: wait until it is stable
            time.sleep(1.5)
            seq.append(pg.get_by_role("button", name=re.compile("Vi phạm")).inner_text().replace("\n", " "))
            if len(seq) >= 4 and len(set(seq[-4:])) == 1:
                break
        hint = pg.locator("text=/Không tìm thấy|không hợp lệ|Tự cập nhật/").first.inner_text().replace("\n", " ")
        viol = pg.get_by_role("button", name=re.compile("Vi phạm")).inner_text().replace("\n", " ")
        print(f"placements={len(kq['placements'])} | {viol} | {hint} | counter over time: {seq}")
        if len(sys.argv) > 4 and sys.argv[4] == "--detail":
            pg.get_by_role("button", name=re.compile("Vi phạm")).click(); time.sleep(1.5)
            print(pg.evaluate("""() => [...document.querySelectorAll('[class*=error],[class*=violation],[class*=invalid]')].slice(0,8).map(e => e.tagName + '.' + e.getAttribute('class') + ' | ' + (e.textContent||'').trim().slice(0,200)).join('\\n')""").encode("ascii", "replace").decode())
            t = pg.locator("body").inner_text(); i = t.find("Chi tiết vi phạm"); print(t[i:i+600] if i >= 0 else "no detail panel")
        b.close()


if __name__ == "__main__":
    main()
