import json, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
from ve_bo_cuc import render


def test_exact_size_and_ratio():
    problem = json.loads((ROOT / "ITHackathon/train/set_000000.json").read_text(encoding="utf-8"))
    layout = {"placements": []}
    for s in (0.25, 0.5, 1.0):
        im = render(problem, layout, s)
        assert im.size == (round(6000 * s), round(1500 * s))
        assert im.size[0] * 1500 == im.size[1] * 6000  # exactly 4:1
