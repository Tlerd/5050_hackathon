# Parameter Tuning and Evaluation Plan

Context files reviewed: [xep_hinh.py](file:///D:/idea/hackathon2026/scripts/xep_hinh.py), [chay_20.py](file:///D:/idea/hackathon2026/scripts/chay_20.py), [kiem_tra.py](file:///D:/idea/hackathon2026/scripts/kiem_tra.py), [README.md](file:///D:/idea/hackathon2026/ITHackathon/README.md).

## 1. Dataset Split (1,000 Training Files)
- **Stratification**: Compute `(piece_count, total_set_area)` for all 1,000 files (`ITHackathon/train/set_000000.json`..`set_000999.json`). Bin each feature into 3 quantile tertiles (3x3 = 9 strata).
- **Seed**: Fixed `seed = 42` (`random.Random(42)`).
- **Disjoint split**:
  - **Held-out evaluation set**: 200 files (stratified across all 9 strata). Lock and do not touch during tuning.
  - **Tuning pool**: Remaining 800 files, with nested stratified samples: Rung 1 = 20, Rung 2 = 60, Rung 3 = 180 (`R1 ⊂ R2 ⊂ R3`).
- **Persistence**: Save split paths and stratum metadata to `splits/split_seed42.json`.

## 2. Parameter Grid and Search Method
- **General parameter grid (54 configs; includes the current baseline)**:
  - **Rotation angle set**: 8 (`45°` step), 12 (`30°`, baseline), 16 (`22.5°`).
  - **Piece ordering**: `area_desc` (baseline), `max_dim_desc` (longest bounding-box side), `bbox_area_desc`.
  - **Anchor set**: `2pt` (`(c+gap,b), (a,d+gap)`), `4pt` (baseline), `6pt` (`4pt` + `(c+gap,d+gap)` + bbox midpoints).
  - **Gap pair `(gap, check_gap)`**: `(1.003, 1.001)` and `(1.01, 1.005)` (baseline).
  - **Time limit**: Fixed at `100.0 s` during halving; sweep `{90, 100, 110} s` on top-2 finalists.
- **Search method (Successive Halving, reduction factor 3)**:
  - **Rung 1**: Run 54 configs on 20 files; keep top 18 by mean fabric use.
  - **Rung 2**: Run top 18 on 40 new files (60 total); keep top 6.
  - **Rung 3**: Run top 6 on 120 new files (180 total); pick winner, then sweep time limit on top 2 (re-running only files that took >85 s).
  - Disqualify any config with `>= 1` validation failure or Rung-1 p95 runtime > `105 s`.

## 3. Parallel Runner and Wall-Clock Estimates
- **Runner**: Python `multiprocessing.Pool(processes=14)` with `imap_unordered` (reserving 2 of 16 cores for OS/I/O).
- **Windows configuration**: Guard entry with `if __name__ == "__main__":`, set `OMP_NUM_THREADS=1` and `OPENBLAS_NUM_THREADS=1`, run packing in-process (no subprocess per file), and sort each rung's file queue by `piece_count` descending.
- **Wall-clock estimates (`N * 22 s / 14`, using the 22 s mean)**:
  - One config on 20 / 60 / 180 / 200 files: **~0.5 / 1.6 / 4.7 / 5.2 min**.
  - Rung 1 (54 x 20 = 1,080 runs): **~28.3 min**.
  - Rung 2 (18 x 40 new = 720 runs): **~18.9 min**.
  - Rung 3 (6 x 120 new = 720 runs): **~18.9 min** (+ **<3 min** time-limit sweep on slow files).
  - **Total tuning**: **~69 min** (vs ~4.2 h full grid). **Held-out evaluation** (baseline + winner, 400 runs): **~10.5 min**.

## 4. Acceptance Criteria on the Held-Out Set (200 Files)
- **Validity**: 200/200 files pass [kiem_tra.py](file:///D:/idea/hackathon2026/scripts/kiem_tra.py) with zero gap, overlap, boundary, flip, or incomplete-set errors.
- **Fabric use**: Mean fabric use >= baseline + `1.5 pp` (target >= `70.0%`), paired bootstrap 95% CI strictly > `0`, and no stratum regresses by > `0.5 pp`.
- **Runtime**: 100% of files finish under `115 s` (safe margin under the 120 s cap), median <= `30 s`, p95 <= `90 s`.
- **Generalization**: One fixed global parameter config; zero per-file caches, contour fingerprints, or pre-built layout lookups.

## 5. Tasks for the EXECUTOR
1. Refactor [xep_hinh.py](file:///D:/idea/hackathon2026/scripts/xep_hinh.py) to expose `pack_data(data, cfg)` and [kiem_tra.py](file:///D:/idea/hackathon2026/scripts/kiem_tra.py) to expose `validate_layout(data, result)`, keeping both CLI interfaces backward-compatible.
2. Create `scripts/chia_mau.py`: read `ITHackathon/train/set_*.json`, compute `(piece_count, total_set_area)` with Shapely, assign 3x3 quantile strata, sample disjoint `held_out` (200) and nested `rung1` (20) / `rung2` (60) / `rung3` (180) with `seed=42`, and write `splits/split_seed42.json`.
3. Create `scripts/chinh_tham_so.py`: run 3-rung successive halving across the 54-config grid with `multiprocessing.Pool(14)`, append `(config_id, file, valid, util, sets, sec)` to `results/tuning_log.jsonl` for resume support, run the top-2 time-limit sweep, and write `results/tuning_summary.json` and `results/best_config.json`.
4. Create `scripts/danh_gia.py`: evaluate baseline and `results/best_config.json` on the 200 held-out files via `multiprocessing.Pool(14)`, validate every layout with `validate_layout`, compute mean/median/p95 fabric use, per-stratum deltas, paired bootstrap 95% CI, and runtime percentiles, and write the pass/fail report to `results/eval_heldout.json`.
5. Only after `scripts/danh_gia.py` meets all acceptance criteria, update the default constants in [xep_hinh.py](file:///D:/idea/hackathon2026/scripts/xep_hinh.py) and smoke-test via [chay_20.py](file:///D:/idea/hackathon2026/scripts/chay_20.py).

## 6. Risks and Mitigations
- **Overfitting to tuning files**: Mitigate via 3x3 stratification, small general parameter space, and an untouched 200-file held-out set.
- **Runtime spikes on dense configs** (16 angles or `6pt` anchors): Mitigate with per-file `time_limit <= 110 s` and pruning configs whose Rung-1 p95 exceeds `105 s`.
- **Floating-point gap violations** when lowering `gap` to `1.003`: Mitigate by validating every tuning output with exact [kiem_tra.py](file:///D:/idea/hackathon2026/scripts/kiem_tra.py) checks (`EPS=1e-6`) and disqualifying any failing config.
- **Windows `spawn` and BLAS thread contention**: Mitigate by importing `pack_data` in-process and setting `OMP_NUM_THREADS=1` and `OPENBLAS_NUM_THREADS=1`.
- **Tail stragglers idling workers**: Mitigate by dispatching files in descending `piece_count` order so heavy inputs start first.
