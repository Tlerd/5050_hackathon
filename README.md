# Fabric Cutting Layout (2D Nesting)

This project solves a 2D irregular fabric cutting problem. It packs full sets of polygons and circles onto a fabric sheet with a 1.0 mm minimum gap.

## Folder Map

- `rust/` contains the standalone Rust packer crate (`xep_rust`) and its build guide (`rust/README.md`).
- `python/` contains the core Python packer (`xep_hinh.py`), the judge (`kiem_tra.py`), and the problem reader (`doc_de.py`).
- `tools/` contains batch evaluation, tuning, and timing scripts.
- `tests/` contains unit fixtures and circle test cases (`tests/test_tron/`).
- `splits/` contains the stratified train and held-out split (`split_seed42.json`).
- `results/` contains benchmark logs, summaries, and global configurations.
- `docs/` contains design notes, reports, and logs.
- `archive/` contains older Python prototypes.

## Dataset

`ITHackathon/` holds the 1000 public training inputs. Source: https://github.com/miqua2308/ITHackathon (commit `74dc598`). It is the data for the back-end and the web viewer.

## Web viewer and images

- `web/index.html` draws a layout in SVG at one uniform scale (1 mm = 0.5 px by default). Run `python -m http.server 8000` at the repository root and open `/web/`.
- `python tools/ve_bo_cuc.py <input.json> <layout.json> <out.png> [px_per_mm]` writes a PNG with exact size `L*scale x W*scale` (4:1, no crop, no stretch). Test: `tests/test_ve_bo_cuc.py`.

## Run the Packer and Judge

Run the Python packer from the repository root:

```powershell
python python/xep_hinh.py ITHackathon/train/set_000000.json results/kq_000.json
```

Validate the output layout with the judge:

```powershell
python python/kiem_tra.py ITHackathon/train/set_000000.json results/kq_000.json
```

## Headline Results

- **Rust (`rust-core`, deep search)**: 72.52% mean utilization on 200 held-out files (`200/200` valid, `results/rust_sau_eval_summary.json`).
- **Rust (`rust-core`, default)**: 70.63% mean utilization on 200 held-out files (`0.29 s` median).
- **Python (`main`, `python`)**: 71.04% mean fabric utilization across all 1000 training files (`1000/1000` valid, median wall time `23.78 s`).
- **Python on 200 held-out files**: 70.05% mean utilization (`200/200` valid, `results/eval_heldout.json`).

## Branches

| Branch | Implementation | Status and Headline Result |
|---|---|---|
| `main` | Python | Active default branch. 71.04% on 1000 train files. |
| `python` | Python | Same commit as reorganized `main`. |
| `rust-core` | Rust + Deep Search | `rust/` crate. 72.52% mean utilization on 200 held-out files. |
| `typescript` | TypeScript | `typescript/` port of the baseline packer. |
| `sparrow-baseline` | Sparrow (`jagua-rs`) | `sparrow_adapter.py` and 5-file held-out comparison. |
