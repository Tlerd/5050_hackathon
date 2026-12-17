# Sparrow baseline

This branch evaluates [`sparrow`](https://github.com/JeroenGar/sparrow) (built on `jagua-rs`) on five held-out fabric-cutting instances.

## Source and build

- **Upstream repository**: `https://github.com/JeroenGar/sparrow`
- **Commit hash**: `6186a79ecc33ba74a4b559b74eb68910c830e073`
- **License**: MIT License (`third_party/sparrow/LICENSE`)
- **Toolchain**: `rustup toolchain install nightly --profile minimal` (for the `simd` feature)

Clone `sparrow` into `third_party/sparrow` and build the release binary:

```powershell
git clone --depth 1 https://github.com/JeroenGar/sparrow.git third_party/sparrow
cd third_party/sparrow
$env:RUSTFLAGS = "-C target-cpu=native"
$env:RUSTUP_TOOLCHAIN = "nightly"
cargo build --release --features=simd,only_final_svg --bin sparrow
```

## How to rerun

Run the 5-file benchmark with 90 s per solver run and at most 5 threads in parallel:

```powershell
python scripts\sparrow_adapter.py `
  --batch-5file `
  --time-limit 90 `
  --rotation-modes discrete4 discrete8 discrete16 continuous `
  --parallel-files 5 `
  --sparrow-workers 1 `
  --seed 42 `
  --confirm-seed 123
```

Run a single instance and write a validated layout JSON:

```powershell
python scripts\sparrow_adapter.py `
  --input D:\idea\hackathon2026\ITHackathon\train\set_000493.json `
  --out results\sparrow_layouts\sparrow_set_000493.json `
  --k-start 5 `
  --time-limit 90 `
  --rotation-modes discrete4 discrete8 discrete16 continuous `
  --sparrow-workers 3
```

The adapter saves the summary to `results/sparrow_5file.json` and `results/sparrow_5file.md`.
Every converted layout passes `validate_layout` from `scripts/kiem_tra.py` before it counts as feasible.
