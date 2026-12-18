# Fabric Cutting Layout (2D Nesting) — Sparrow Baseline

This branch evaluates [`sparrow`](https://github.com/JeroenGar/sparrow) (built on `jagua-rs`) on five held-out fabric-cutting instances alongside the reorganized repository layout.

## Folder Map

- `python/` contains the core Python packer (`xep_hinh.py`), the judge (`kiem_tra.py`), and the problem reader (`doc_de.py`).
- `tools/` contains `sparrow_adapter.py` plus batch evaluation, tuning, and timing scripts.
- `tests/` contains unit fixtures and circle test cases (`tests/test_tron/`).
- `splits/` contains the stratified train and held-out split (`split_seed42.json`).
- `results/` contains benchmark logs, summaries, and `sparrow_5file.json`, `sparrow_5file.md`, and `sparrow_layouts/`.
- `docs/` contains design notes, reports, and logs.
- `archive/` contains older Python prototypes.

## Dataset

`ITHackathon/` holds the 1000 public training inputs. Source: https://github.com/miqua2308/ITHackathon (commit `74dc598`). It is the data for the back-end and the web viewer.

## Web viewer and images

- `web/index.html` draws a layout in SVG at one uniform scale (1 mm = 0.5 px by default). Run `python -m http.server 8000` at the repository root and open `/web/`.
- `python tools/ve_bo_cuc.py <input.json> <layout.json> <out.png> [px_per_mm]` writes a PNG with exact size `L*scale x W*scale` (4:1, no crop, no stretch). Test: `tests/test_ve_bo_cuc.py`.

## Source and Build (`sparrow`)

- **Upstream repository**: `https://github.com/JeroenGar/sparrow`
- **Commit hash**: `6186a79ecc33ba74a4b559b74eb68910c830e073`
- **License**: MIT License (`third_party/sparrow/LICENSE`)
- **Toolchain**: `rustup toolchain install nightly --profile minimal` (for the `simd` feature)

Clone `sparrow` into `third_party/sparrow` (git-ignored) and build the release binary:

```powershell
git clone --depth 1 https://github.com/JeroenGar/sparrow.git third_party/sparrow
cd third_party/sparrow
$env:RUSTFLAGS = "-C target-cpu=native"
$env:RUSTUP_TOOLCHAIN = "nightly"
cargo build --release --features=simd,only_final_svg --bin sparrow
```

## How to Rerun

Run the 5-file benchmark with 90 s per solver run:

```powershell
python tools/sparrow_adapter.py `
  --batch-5file `
  --time-limit 90 `
  --rotation-modes discrete4 discrete8 discrete16 continuous `
  --parallel-files 5 `
  --sparrow-workers 1 `
  --seed 42 `
  --confirm-seed 123
```

Every converted layout passes `validate_layout` from `python/kiem_tra.py`.

## Headline Results

- **Sparrow (`sparrow-baseline`, 5 held-out files)**: 80.13% mean utilization (`results/sparrow_5file.md`, vs Rust deep 75.55% and Rust default 71.30%).
- **Python (`main`, `python`)**: 71.04% mean fabric utilization across all 1000 training files (`1000/1000` valid).

## Branches

| Branch | Implementation | Status and Headline Result |
|---|---|---|
| `main` | Python | Active default branch. 71.04% on 1000 train files. |
| `python` | Python | Same commit as reorganized `main`. |
| `rust-core` | Rust + Deep Search | `rust/` crate. 72.52% mean utilization on 200 held-out files. |
| `typescript` | TypeScript | `typescript/` port of the baseline packer. |
| `sparrow-baseline` | Sparrow (`jagua-rs`) | `tools/sparrow_adapter.py` and 5-file held-out comparison (80.13%). |
