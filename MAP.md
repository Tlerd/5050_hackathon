# Repository map

## Branches (remote `tlerd` = github.com/Tlerd/5050_hackathon)

| Branch | Content |
|---|---|
| `main`, `python` | Python baseline packer (71.04% on 1000 train files). |
| `rust-core` | Rust greedy packer + deep search (72.52% on 200 held-out). |
| `rust-sparrow-hybrid` | Rust greedy + Sparrow overlap search for the n+1 set (77.98% on 200 held-out). |
| `fast-search`, `fast-search-v2`, `hybrid-early-stop` | Speed work: density stop rule, phase budget, stall budget. |
| `hidden-cases` | 36 extreme test files, soft density cap, thread tests. |
| `tile-lattice` | Lattice experiment (one tile copied on a lattice). |
| `portable-v4` | Current solver v4: Rust + Sparrow + lattice + pigeonhole bound. 78.27% on 200 held-out. Docker, Colab, WSL guide. |
| `pair-swap-circle` | Ideas behind env switches: pair clustering, swap move, exact circles. See `PROGRESS.md`. |
| `typescript`, `typescript-deep-sparrow` | TypeScript ports. |
| `web-demo`, `web-demo-fast`, `web-demo-json` | Demo web page (local server + Vercel), JSON input/output view. |

## Folders (branch `portable-v4` and later)

| Path | Content |
|---|---|
| `ITHackathon/` | Organisers' dataset (`train/set_*.json`). Read only. |
| `python/kiem_tra.py` | Official judge (`validate_layout`). |
| `rust/src/packer.rs` | Phase 1/2: greedy anchors, slide (`truot`), score portfolio. |
| `rust/src/sparrow_sep.rs` | Phase 3: Sparrow overlap search with GLS weights for n+1 sets. |
| `rust/src/jagua_cd.rs`, `geom.rs` | Collision detection and geometry helpers. |
| `rust/src/main.rs` | CLI: `xep_rust IN OUT --mode deep --config CFG --time-limit S`. |
| `tools/giai_v4.py` | Main entry: Rust + lattice, keeps the better valid layout. |
| `tools/lattice_v2.py` | Lattice solver for many small pieces (>= 150 estimated sets). |
| `tools/ghep_cap.py` | Pair clustering (`XEP_PAIR=1`). |
| `tools/run_v4_list.sh` | Run `giai_v4.py` on a file list, N in parallel, one log line per file. |
| `tools/so_sanh_v4.py`, `tools/so_sanh_holdout.py` | Compare a log with v4 or with the hybrid baseline. |
| `tools/sinh_file_cuc_doan.py` | Writes `tests/cuc_doan/*.json` (extreme cases). |
| `splits/` | Train / held-out split of the 1000 files. |
| `results/` | Configs (`v4_config.json`), run logs, reports. |
| `docs/chay_may_khac.md` | How to run on Windows, Linux/WSL, Colab, Docker. |
| `docs/giai_thich_thuat_toan.md` | Full explanation of the solver for people (Vietnamese), with citations. |

## Environment switches of `tools/giai_v4.py`

`XEP_BIN`, `XEP_CONFIG`, `XEP_TIME_LIMIT` (85), `XEP_SAFETY` (3), `XEP_LATTICE` (0/1/rule),
`XEP_SEP_THREADS` (0 = auto), `XEP_THREADS`, `XEP_TWO_TIER` (circle files: on), `XEP_UPPER_BOUND` (on),
`XEP_PAIR`, `XEP_SWAP` (off), `XEP_EXACT_CIRCLE` (on for circle files).

## Measure

- 200 held-out files, 2 in parallel: `XEP_SEP_THREADS=3 bash tools/run_v4_list.sh 2 <files> > results/<name>.txt`
  (about 110 minutes).
- Compare: `python tools/so_sanh_v4.py results/v4_holdout200.txt results/<name>.txt`.
