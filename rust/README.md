# xep_rust

Standalone Rust fabric-cutting packer ported from `python/xep_hinh.py`.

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

## Hybrid Search (`rust-sparrow-hybrid`)

When `--mode deep` is active (default):
1. **Safe baseline (`0` to `25%` of active budget)**: runs the fast default layout first, then portfolio + tail squeeze using `jagua-rs`-derived `HazardIndex`, `EdgeBoxes`, and inscribed `Surrogate` fail-fast poles (`1.82x` faster than `rstar::RTree` on 20 `rung1` files).
2. **Sparrow-style `n+1` / `n+2` separation (`25%` to `100%` of active budget)**: places `n+1` complete sets inside `[0, L] x [0, W]` allowing overlap (warm-started from the best `n`-set layout or compressed LBF restarts), then runs GLS-weighted overlap-proxy separation with uniform/focussed sampling and coordinate descent with continuous rotation (`Wiggle`) until zero overlap with `gap >= 1.003`. Whenever `n+1` succeeds, it saves the layout and repeats for `n+2`.

### Tuning & Held-Out Results (`split_seed42.json`, `--threads 1`)

- Tuned on `tuning_pool` subsets (`tools/chinh_hybrid.py`: 6 configs on `rung1` -> 4 configs on `rung2` -> 2 configs on 100 stratified `tuning_pool` files at 85 s); frozen config `h09_rust25_a4_std` (`78.10%`, `100/100` valid).
- Collision detection benchmark (`cargo run --release --bin bench_cd` on 20 `rung1` files): `rstar` `6853.8 ms` -> `jagua_nopole` `4240.4 ms` (`1.62x`) -> `jagua_poles` `3765.4 ms` (`1.82x`, `surr_init` `815.0 ms` total).
- Held-out evaluation (`tools/danh_gia_hybrid.py`, 200 unseen files, `--time-limit 85 --safety-margin 3 --threads 1`):
  - **Hybrid (`h09_rust25_a4_std`)**: `200/200` valid, `200/200` under 90 s, mean `77.98%` (median `82.02 s`, p95 `82.03 s`, max `82.05 s`).
  - **Paired gain vs Rust deep (`72.52%`)**: `+5.46 pp` (95% CI `[+5.01, +5.92] pp`), `168` improved (`+1`: 107, `+2`: 52, `+3`: 8, `+5`: 1) / `32` equal / `0` worse.
  - **Paired gain vs Rust default (`70.63%`)**: `+7.35 pp` (95% CI `[+6.92, +7.78] pp`), `188` improved / `12` equal / `0` worse.

## Anytime Deep Search (Prior `rust-core` Baseline)

When `--mode deep` is active:
1. **Safe baseline**: runs the fast default layout first (`8` angles, `area_desc`, `6pt`, `1.003/1.001`) and keeps it as the initial best solution.
2. **Phase 1 (first 50% of active budget)**: runs a curated portfolio of global strategies (`8`/`16` angles plus per-piece minimum-area bounding rectangle and longest-edge alignment angles, multiple piece orderings, `6pt`/`8pt` anchors, `gap = 1.0015 / 1.0005`, `k_cand` 1–2, `right_x` / `global_max_x` / `right_x_plus_y` / `left_x` / `center_x` scoring, 2-set batching, and down-first vs left-first sliding) followed by seeded perturbed/shuffled restarts.
3. **Phase 2 (final 50% of active budget)**: clones the top-3 best states and runs tail squeeze and tail repack (`depths = [0, 1, 2]`, `24` angles + MBR + longest-edge, `k_cand = 3`, `gap = 1.001 / 1.0004`, `slide_min_step = 0.02`, including pooled 2-set/3-set repacks) to fit extra sets or shorten used length.

### Tuning & Held-Out Results (`split_seed42.json`, `--threads 1`)

- Tuned with successive halving (`tools/chinh_rust.py`, 24 configs -> 8 -> 4 -> 2 -> 800 tuning files at 10 s limit); frozen winner: `c06_a8_16_fast_tail50` (`72.32%` on 800 tuning files at 8 s active).
- Held-out evaluation (`tools/danh_gia_rust_sau.py`, 200 unseen files, `--time-limit 85 --safety-margin 3 --threads 1`):
  - **Default**: `200/200` valid, mean `70.63%` (median `0.29 s`, p95 `0.84 s`, max `1.37 s`).
  - **Deep search**: `200/200` valid, mean `72.52%` (median `82.02 s`, p95 `82.03 s`, max `82.04 s`).
  - **Paired gain**: `+1.89 pp` (95% bootstrap CI `[+1.55, +2.24] pp`), `83` improved / `117` equal / `0` worse.

## Compare

Compare Python (`python/xep_hinh.py`) and Rust (`xep_rust`) using `python/kiem_tra.py`:

```powershell
python tools/so_sanh_rust.py --files 20 --extra set_000749.json --workers 7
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
