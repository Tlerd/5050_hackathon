# Project Rules for Agents

- Always validate generated layouts with the official judge:
  `python python/kiem_tra.py <input.json> <output.json>`
- Never commit `ITHackathon/` or any dataset files.
- Use training data only to tune global parameters.
- Never store per-file layouts or per-file caches in the repository.
- Run all scripts from the repository root.
