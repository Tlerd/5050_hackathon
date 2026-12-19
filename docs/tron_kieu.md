# Mixed styles on one sheet (prototype)

Outside the contest. The contest solver is unchanged. `tools/tron_kieu.py` merges several input files into one
problem and calls `tools/giai_v4.py` on it.

## Run

    python tools/tron_kieu.py results/tron/c01 ITHackathon/train/set_000000.json ITHackathon/train/set_000001.json --time 40
    python tools/tron_kieu.py OUT FILE1 FILE2 FILE3 --ratio 2,1,1 --time 40

Output in `OUT`: `mix.json` (layout, each placement also has `style_set_id` such as `A-3`), `mix_problem.json`,
`mix.svg` (one colour per style) and `summary.json`. Check `mix.json` with `python python/kiem_tra.py OUT/mix_problem.json OUT/mix.json`.

## Method

- Style k is a letter A, B, C. Piece ids become `A:piece0`.
- One mixed set = `ratio[k]` full sets of every style. N mixed sets give N x `ratio[k]` full sets of style k.
- Separate = each style alone on its own sheet (same time limit). Sheets for the same demand = sum of demand / alone sets.
- Utilisation mixed = piece area of the demand / one sheet. Utilisation separate = same area / (sheets x sheet area).

## Result (train files 0, 1, 2, 40 s per run, ratio 1:1:1, one seed)

| Mix | Mixed sets (each style) | Alone sets | Util mixed | Util separate |
|---|---|---|---|---|
| 0+1 | 12 | 29, 22 | 76.08% | 79.31% |
| 0+2 | 14 | 29, 26 | 82.65% | 80.94% |
| 1+2 | 12 | 22, 26 | 80.01% | 79.45% |
| 0+1+2 | 8 | 29, 22, 26 | 75.64% | 79.86% |

Mixing wins on 2 of 4 combinations and loses on 2. A mixed set is bigger, so the search is harder and the
last gaps are wasted. One seed only: treat the sign as unproven. Layouts: `results/tron/c*/mix.svg`.
