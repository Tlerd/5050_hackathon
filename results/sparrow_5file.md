# Sparrow Baseline vs Rust Search (5 Held-out Files)

- Sparrow commit: `6186a79ecc33ba74a4b559b74eb68910c830e073` | License: MIT
- Settings: `time_limit=90s/run`, `gap=1.003mm`, `rotation_modes=['discrete4', 'discrete8', 'discrete16', 'continuous']`, `sparrow_workers=1`, `parallel_files=5`

| File | Sparrow sets (util) | Rust default sets (util) | Rust deep sets (util) | Sparrow valid | Best rotation | Wall (s) |
|---|---:|---:|---:|:---:|---|---:|
| `set_000951` | 7 (77.19%) | 6 (66.17%) | 7 (77.19%) | PASS | `discrete4` | 1096.5 |
| `set_000707` | 34 (84.50%) | 32 (79.53%) | 33 (82.02%) | PASS | `discrete4` | 1290.1 |
| `set_000493` | 6 (75.79%) | 5 (63.16%) | 5 (63.16%) | PASS | `continuous` | 1549.6 |
| `set_000957` | 27 (81.79%) | 27 (81.79%) | 27 (81.79%) | PASS | `discrete4` | 1011.7 |
| `set_000095` | 21 (81.36%) | 17 (65.86%) | 19 (73.61%) | PASS | `discrete4` | 1551.4 |

## Mean Utilization (5 files)

- Sparrow: **80.13%**
- Rust deep: **75.55%**
- Rust default: **71.30%**
- Total batch wall time: **1552.6s** (sum of solver CPU-run wall times: **6499.3s**)
