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
rust/target/release/xep_rust.exe <in.json> <out.json> [--time-limit SECONDS]
```

- Default `--time-limit` is `110` seconds from process start.
- A `5` second safety margin stops packing at `time_limit - 5` seconds.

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

- Alternative config options from Python (`max_dim_desc`, `bbox_area_desc`, `2pt` and `4pt` anchors, custom angle lists).
- Python batch runners (`chay_1000.py`, `chinh_tham_so.py`, `danh_gia.py`).
- Multi-threaded candidate evaluation (`xep_rust` runs single-threaded for determinism).
