# Stop rule from run traces (800 train files)

Question: can a rule on geometry features stop the search early with under 1% of files losing a set?

## Method

- `XEP_TRACE_FILE` (off by default) logs the time of each gain: end of phase 1/2, then every Sparrow success.
- `tools/chay_ghi_vet.py` runs v4 on the 800 tuning files (2 parallel x 3 threads, 6 cores): `results/z2_v4_trace_tune800.jsonl`.
- `tools/dac_trung.py` computes features without file names, hashes or sizes: `results/z2_features_all.jsonl`.
- `tools/phan_tich_dung.py` simulates "stop Y seconds after the last gain": `results/z2_stop_rule_sim.txt`.

Run: `XEP_SEP_THREADS=3 python tools/chay_ghi_vet.py 2 OUT.jsonl <files>`, then `python tools/phan_tich_dung.py OUT.jsonl results/z2_features_all.jsonl`.

## Result

- v4: 800/800 valid, mean 61.4 s. The last gain comes at 20.5 s on average (median 13 s, 90th percentile 45 s, 99th percentile 77 s).
- So about 40 s per file follows the last gain, but the gaps between gains have a long tail at every density (95th percentile 30-60 s).
- A stall rule loses many files: Y = 30 s loses 102/800 files (mean 40.6 s); Y = 60 s loses 19 (57.7 s); Y = 70 s loses 1 (61.2 s).
- Density-dependent Y (longer when density is high, correlation 0.5 with the gap) does no better: 11 files lost for 60.4 s, 25 lost for 58.2 s.
- Other features correlate below 0.3 with the gap or with the time of the last gain.
- An oracle that knows each file's largest gap would give 30 s. No feature available before the run gives it.

## Decision

No rule keeps losses under 1% (8 files) and saves clearly more than 1 s. Nothing is switched on. The 200 held-out check was not run, because the best rule saves under 2% of time.
v4 defaults are unchanged. Open idea: use the time after the last gain for restarts with new seeds instead of stopping.
