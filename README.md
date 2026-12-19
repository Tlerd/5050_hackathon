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

## Web demo (real runs)

`python backend/server/demo_server.py` then open http://127.0.0.1:8765/. Pick a language (Python, Rust, TypeScript), a mode (normal, deep, deep + Sparrow; only modes the language has), and a dataset file or an upload. The back-end runs the real CLI of the matching branch, validates with `python/kiem_tra.py`, and the page draws the layout at exact 4:1 scale and compares runs. Paths, commands and time limits live in `backend/config/demo.json`; the API is in `backend/API.md`. Layout: `frontend/` (UI), `backend/` (algorithms API), `database/` (Postgres schema + loader for the 1000 files). Vercel plan and limits: `backend/VERCEL.md`. The CLIs must be built in the sibling worktrees named in the config (`hackathon2026-rust`, `-hybrid`, `-ts`, `-ts-deep`).

### Run the web demo locally

Build the Rust solver first (set `CARGO_BUILD_JOBS=2` to limit CPU use):

```powershell
cd rust
$env:CARGO_BUILD_JOBS = "2"
cargo build --release
cd ..
```

Start the server from the repository root:

```powershell
python backend/server/demo_server.py
```

Open http://127.0.0.1:8765/ in your browser.

- **Mode `v4` (`v4 + tròn chính xác`)**: runs `tools/giai_v4.py` from this repository (`cwd: "@root"`). It passes `XEP_TIME_LIMIT`, `XEP_SAFETY`, and `XEP_SEP_THREADS=2` by default.
- **`XEP_SEP_THREADS`**: controls how many threads the Rust `n+1` search uses. Any value already set in the environment overrides the default `2`.
- **Mixed styles**: open the "Tải tệp lên" tab and expand "Trộn nhiều mã đề (2–5 bộ)". Enter 2 to 5 dataset IDs and optional integer ratios (default `1`), then load them as one merged problem (`A:<id>`, `B:<id>`, …; `L` and `W` from the first dataset).

## Web viewer and images

- `frontend/index.html` draws a layout in SVG at one uniform scale (1 mm = 0.5 px by default). Run `python -m http.server 8000` at the repository root and open `/frontend/`.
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

- **Rust + Sparrow hybrid (`rust-sparrow-hybrid`)**: 77.98% mean utilization on 200 held-out files (`200/200` valid, `+5.46 pp` over Rust deep, `82.02 s` median, `results/hybrid_eval_summary.json`).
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
| `rust-sparrow-hybrid` | Rust + Sparrow hybrid | `rust/` crate with `jagua-rs` CD and Sparrow separation. 77.98% on 200 held-out files. |

## Credits and licenses

The `rust-sparrow-hybrid` solver adapts algorithms from two open-source projects:

- **Sparrow** (`https://github.com/JeroenGar/sparrow`, commit `6186a79ecc33ba74a4b559b74eb68910c830e073`, MIT License, Copyright (c) 2025 Jeroen Gardeyn, KU Leuven): overlap-proxy separation, GLS collision weights, uniform/focussed sampling, coordinate descent with continuous rotation, and solution disruption in `rust/src/sparrow_sep.rs`.
- **jagua-rs** (`https://github.com/JeroenGar/jagua-rs`, v2.0.0, commit `783a1f27171c3ee64c0ac7282d961ff210bb97ee`, MPL-2.0 License): `HazardIndex`, `EdgeBoxes`, and inscribed surrogate poles in `rust/src/jagua_cd.rs`, which remains licensed under MPL-2.0.

See `NOTICE` and `THIRD_PARTY.md` for complete notices and full license texts.
