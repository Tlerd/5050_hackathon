# Project Rules for Agents

IT Hackathon 2026 fabric cutting: pack as many complete sets of pieces as possible on a 6000 x 1500 mm sheet.
Gap between pieces >= 1 mm, no gap to the sheet edge, rotation allowed, flipping not allowed.

Read first: `MAP.md` (where things are, how to run them), then `PROGRESS.md` (what was tried and measured).

## Rules

- Always validate generated layouts with the official judge:
  `python python/kiem_tra.py <input.json> <output.json>`
- `ITHackathon/` (public dataset, see README) is tracked in the repository. Do not edit its files.
- Use training data only to tune global parameters.
- Never store per-file layouts or per-file caches in the repository.
- Run all scripts from the repository root.
- Do not recognise test files, ship precomputed layouts, or use the network at solve time (contest rules).
- One file must finish in under 2 minutes. Measure with at most 7 cores.
- Work on a branch. Do not merge into `main` and do not force push.
- Scan for secrets (`gitleaks git`) before every push.
- A new idea goes behind an env switch, off by default. Turn it on only after it beats the current
  results on the 200 held-out files (`tools/so_sanh_v4.py results/v4_holdout200.txt <new log>`).
- After a measurement, add one line per idea to `PROGRESS.md` (what, where, result, decision).

## Check

- Build: `cargo build --release --manifest-path rust/Cargo.toml`
- Rust tests: `cargo test --release --manifest-path rust/Cargo.toml`
- One file end to end: `python tools/giai_v4.py ITHackathon/train/set_000005.json out.json`
  then `python python/kiem_tra.py ITHackathon/train/set_000005.json out.json`

## Agy (Antigravity CLI)

- `agy` (version 1.6.1) is at `C:\Users\nguye\AppData\Local\agy\bin\agy`. Run `agy models` to list model ids.
- Neon is Gemini 4 Neon, a model of agy. Ids: `gemini-4-neon-low|medium|high|xhigh`.
- The user wants UI work done with the Orchestrator: `agy --model gemini-pro-orchestrator-neon` (name "Orchestrator (Neon)"). Planner is Neon. Executor is chosen in `/model` with Tab (Helium, Hydrogen, Neon or Claude Sonnet 5.5).
- `--effort` does not apply to the Orchestrator.
- Known issue (Google forum, agy 1.5.13): Neon may not be selectable as executor. Check which executor ran.
- Split of work for web UI changes: agy writes the code. Claude Code reads the diff, runs the page in Playwright, and reports problems. Claude Code does not rewrite agy code except for small fixes.
