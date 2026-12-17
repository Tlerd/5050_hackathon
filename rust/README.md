# xep_rust

Standalone Rust fabric-cutting packer ported from `scripts/xep_hinh.py`.

## Build

```powershell
cargo build --release --manifest-path rust/Cargo.toml
```

Run unit tests:

```powershell
cargo test --manifest-path rust/Cargo.toml
```

## Run

```powershell
rust/target/release/xep_rust.exe <in.json> <out.json> [--mode default|deep] [--time-limit SECONDS] [--safety-margin SECONDS] [--threads N] [--seed N] [--config PATH] [--stats]
```

- Default mode is `deep`, `--time-limit` is `85` seconds from process start, `--safety-margin` is `3` seconds, and `--threads` is `1`.
- Use `--mode default` to run only the fast single-pass baseline (~0.3 s).

## Anytime Deep Search

When `--mode deep` is active:
1. **Safe baseline**: runs the fast default layout first (`8` angles, `area_desc`, `6pt`, `1.003/1.001`) and keeps it as the initial best solution.
2. **Phase 1 (first 50% of active budget)**: runs a curated portfolio of global strategies (`8`/`16` angles plus per-piece minimum-area bounding rectangle and longest-edge alignment angles, multiple piece orderings, `6pt`/`8pt` anchors, `gap = 1.0015 / 1.0005`, `k_cand` 1–2, `right_x` / `global_max_x` / `right_x_plus_y` / `left_x` / `center_x` scoring, 2-set batching, and down-first vs left-first sliding) followed by seeded perturbed/shuffled restarts.
3. **Phase 2 (final 50% of active budget)**: clones the top-3 best states and runs tail squeeze and tail repack (`depths = [0, 1, 2]`, `24` angles + MBR + longest-edge, `k_cand = 3`, `gap = 1.001 / 1.0004`, `slide_min_step = 0.02`, including pooled 2-set/3-set repacks) to fit extra sets or shorten used length.

### Tuning & Held-Out Results (`split_seed42.json`, `--threads 1`)

- Tuned with successive halving (`scripts/chinh_rust.py`, 24 configs -> 8 -> 4 -> 2 -> 800 tuning files at 10 s limit); frozen winner: `c06_a8_16_fast_tail50` (`72.32%` on 800 tuning files at 8 s active).
- Held-out evaluation (`scripts/danh_gia_rust_sau.py`, 200 unseen files, `--time-limit 85 --safety-margin 3 --threads 1`):
  - **Default**: `200/200` valid, mean `70.63%` (median `0.29 s`, p95 `0.84 s`, max `1.37 s`).
  - **Deep search**: `200/200` valid, mean `72.52%` (median `82.02 s`, p95 `82.03 s`, max `82.04 s`).
  - **Paired gain**: `+1.89 pp` (95% bootstrap CI `[+1.55, +2.24] pp`), `83` improved / `117` equal / `0` worse.

## Compare

Compare Python (`scripts/xep_hinh.py`) and Rust (`xep_rust`) using `scripts/kiem_tra.py`:

```powershell
python scripts/so_sanh_rust.py --files 20 --extra set_000749.json --workers 7
```

## What Is Ported

- Input and output JSON schema (`L`, `W`, `pieces`, `placements`, `vertices`, `center`).
- `DEFAULT_CFG` settings: 8 angles at 45 degrees, `area_desc` ordering, `6pt` anchors, `gap = 1.003`, `check_gap = 1.001`, `time_limit = 110.0`, `5.0` s safety margin, and late angle reduction (`0.25`).
- 128-sided circumscribed polygon approximation for circles.
- Grid packing (`_xep_luoi`) when every piece has max bounding-box side `<= 50` mm.
- Full-set-only placement with rollback of any unfinished set.
- Per-`(piece_id, angle)` failed-anchor pruning and bottom-left sliding (`truot`).
- Spatial indexing with `rstar::RTree` and exact polygon-to-polygon distance checks.

## What Is Not Ported

- Python batch runners (`chay_1000.py`, `chinh_tham_so.py`, `danh_gia.py`) remain in Python and now have Rust-specific tuning/evaluation scripts (`chinh_rust.py`, `danh_gia_rust_sau.py`).
