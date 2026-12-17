# TypeScript Packer (`typescript/`)

This module ports the baseline packer from `python/xep_hinh.py` to TypeScript.

## Build and Test

Install dependencies and compile TypeScript to `dist/`:

```powershell
cd typescript
npm install
npm run build
npm test
```

## Run the CLI

Run the packer from `typescript/`:

```powershell
node dist/cli.js ../ITHackathon/train/set_000000.json ../results/kq_ts_000.json
```

Validate the output with the Python judge from the repository root:

```powershell
python python/kiem_tra.py ITHackathon/train/set_000000.json results/kq_ts_000.json
```

## Algorithm

- Uses `8` rotation angles (`45` degrees apart), `area_desc` piece order, `6pt` anchors, `gap = 1.003`, and `check_gap = 1.001`.
- Approximates circles as circumscribed 128-sided polygons.
- Uses a uniform 2D grid index (`SpatialGrid`) with bounding-box pre-filters and exact segment-to-segment distance checks.
- Packs tiny piece sets (`max(w, h) <= 50` mm) with a fast column grid.
- Enforces full sets only with rollback and a `110.0` s deadline (`5.0` s safety margin) measured from process start.

## Measured Results (`splits/split_seed42.json`)

- **20 held-out files (`results/ts_eval_heldout_20.json`)**: `20/20` valid, mean `70.63%` (Python `69.55%`), max `1.52 s`, total wall `4.17 s` (6 workers).
- **200 held-out files (`results/ts_eval_heldout.json`)**: `200/200` valid, mean `70.63%` (Python `70.05%`), median `0.51 s`, max `2.16 s`, total wall `37.71 s` (6 workers).
