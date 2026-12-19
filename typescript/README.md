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


## Deep search + sparrow (`src/deep/`, `dist/cli_deep.js`)

Port of the rust-core deep search (config `c06_a8_16_fast_tail50`) and the sparrow separation phase of `rust-sparrow-hybrid` (jagua-rs style collision detection). Single thread per process, 85 s limit minus 3 s margin (about 82 s per file).

```powershell
node dist/cli_deep.js ../ITHackathon/train/set_000005.json ../results/kq_deep.json
python tools/danh_gia_ts.py --count 200 --workers 7 --cli typescript/dist/cli_deep.js --out results/ts_deep_eval_heldout.json
```

Held-out 200 files (`results/ts_deep_eval_heldout.json`, 7 processes): `200/200` valid, mean `77.64%`, min `69.41%`, max `84.50%`, time median `82.10 s`, p95 `82.11 s`, max `82.11 s`. Compare: TS fast `70.63%`, Rust deep `72.52%`, hybrid `77.98%`.

Licenses: `src/deep/sparrow.ts` is MIT (Sparrow), `src/deep/jagua.ts` is MPL-2.0 (jagua-rs). See `THIRD_PARTY.md` and `NOTICE`.
