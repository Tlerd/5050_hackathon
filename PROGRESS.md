# Progress

Utilisation = piece area of the packed sets / sheet area. "200 held-out" = files in `splits/`, judged by
`python/kiem_tra.py`. All layouts below were valid unless a line says otherwise.

## Solver versions on the 200 held-out files

| Version | Branch | Mean utilisation | Mean / max time |
|---|---|---|---|
| Python baseline | `main` | 70.05% | - |
| Rust deep | `rust-core` | 72.52% | - |
| Rust + Sparrow hybrid | `rust-sparrow-hybrid` | 77.98% | - |
| v4 (soft density cap, two-tier for circles, pigeonhole bound) | `portable-v4` | 78.27% (19 better, 175 same, 6 worse vs hybrid) | 59.8 s / 82.7 s |

## Ideas tried (decision: on / off)

| Idea | Where | Result | Decision |
|---|---|---|---|
| Lattice of 1-2 set tiles + Rust fill | `tools/lattice_v2.py` | Wins on tiny pieces (3920 vs 2588 sets) and small equal circles; loses below ~150 sets | on when estimated sets >= 150 |
| Soft density cap 0.8478, 15 s over cap | `sparrow_sep.rs` | faster, no loss | on |
| Phase 1/2 budget ratio 0.25 / 0.15 / 0.10 / 0.05 | config | 0.10 best | on (0.10) |
| Two-tier start (large items first) | `sparrow_sep.rs` | circles 309 -> 315 sets over 3 seeds; noise elsewhere | on for circle files |
| Ruin and recreate start | `sparrow_sep.rs` | neutral | off |
| Additive GLS weights (Gemini Helium) | `sparrow_sep.rs` | neutral over 3 seeds | off |
| Pigeonhole upper bound on sets (Gemini Helium) | `tools/giai_v4.py` | no violation on 244 files; 82 s -> 8 s on easy circle files | on |
| Lower lattice gate to 6 sets, strip-fitted rows, shape-aware caps (agy models) | - | worse or no gain | off |
| Swap move on stuck strikes (Imamichi et al. 2009), `XEP_SWAP=1` | `sparrow_sep.rs` | 200/200 valid, 78.26% vs 78.27%, 4 better / 193 same / 3 worse, sets 3563 vs 3562, mean 59.8 s, max 82.7 s (`results/y2_swap_holdout200.txt`) | off (noise level) |
| Pair clustering, 180-degree self pairs (Elkeran 2013), `XEP_PAIR=1` | `tools/ghep_cap.py` | stopped after 58 files: 58/58 valid, 77.78% vs 78.49%, 0 better / 48 same / 10 worse (`results/y1_pair_holdout200.txt`). A rigid pair takes away freedom from Sparrow | off |
| Exact circles in phase 1/2, `XEP_EXACT_CIRCLE=1` | `packer.rs` | 21 circle files, 1 seed: 21/21 valid, 3 better / 18 same / 0 worse, sets 5492 vs 5467 (`results/y3_circle_*.txt`). Held-out has no circles: no change there | on for circle files |
| Jump to density-predicted n, 10 s (fast-search-v2 step) then Sparrow squeeze, `jump_seconds=10` in `results/v4_jump_config.json` | `sparrow_sep.rs` | 200/200 valid, 78.25% vs 78.27%, 3 better / 193 same / 4 worse, sets 3561 vs 3562, mean 60.4 s, max 82.9 s (`results/z1_jump_holdout200.txt`) | off (noise level) |
| Mixed styles on one sheet, `tools/tron_kieu.py` (demo, not for the contest) | `docs/tron_kieu.md` | 4 mixes of train files 0/1/2, 1 seed, 40 s: all valid; util mixed vs separate 76.08/79.31, 82.65/80.94, 80.01/79.45, 75.64/79.86 | demo only, solver unchanged |

## Open ideas

- Pair a piece with a different piece type (only self pairs are tried).
- Hidden test files may differ from train: keep `tests/cuc_doan/` extreme cases in every check.

## Còn làm

- **Vercel stream thật (nhánh `vercel-real-stream`, chưa gộp vào `main`).** Đã làm bằng Docker:
  - `backend/vendor/v4/xep_rust` dựng lại trong container `rust:1-slim`, đích `x86_64-unknown-linux-musl` (file tĩnh, không phụ thuộc glibc), có hook `XEP_PROGRESS`.
  - `api/index.py`: `POST /api/runs` với `{"stream":true,"ndjson":true}` trả NDJSON, mỗi dòng một khung giống `GET /api/runs/{id}`. Cuộc chạy diễn ra trong chính lời gọi đó (`Demo.stream_frames`). Đóng kết nối thì dừng solver.
  - `demo.vercel.json`: cờ `ndjson` cho chế độ Python và Rust, luật dừng v4 (`upper_bound`, `sparrow_override`), khối `stream`.
  - Client: `api.streamRun`, `applyUpdate` dùng chung với bản local. Nút Hủy đóng luồng.
  - Đã thử qua WSGI cục bộ: 54 khung, kết quả hợp lệ. Còn phải thử trên bản xem trước Vercel (có chạy từng đoạn hay bị gộp lại không).
  - Giới hạn hàm: `maxDuration` 120 s. v4 chạy tối đa 85 s, đủ chỗ.
