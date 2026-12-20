# Which files reach their last set late?

Data: v4 trace on 800 train files (`results/z2_v4_trace_tune800.jsonl`), seed 42, 85 s limit.
Slow = last gain after 45 s (83 files, 10%). Fast = last gain by 15 s (451 files, 56%).
Run: `python tools/phan_tich_cham.py results/z2_v4_trace_tune800.jsonl` (output `results/z3_slow_vs_fast.txt`).

## Luck check (seeds 7 and 99 on the 6 slowest files, `results/late_seed*.jsonl`)

| File | Seed 42 | Seed 7 | Seed 99 | Verdict |
|---|---|---|---|---|
| set_000442 | 35 sets, last gain 81 s | 35, 28 s | 35, 45 s | slow in all seeds |
| set_000429 | 26, 79 s | 26, 66 s | 26, 64 s | slow in all seeds |
| set_000918 | 13, 79 s | 13, 47 s | 12 | late in 2 of 3 seeds |
| set_000663 | 19, 78 s | 19, 41 s | 18 | late in 2 of 3 seeds |
| set_000815 | 21, 80 s | 20 | 20 | luck: the last set was a lucky hit |
| set_000791 | 7, 77 s | 6 | 6 | luck |

So 4 of 6 are real (the last set needs 40-80 s), 2 of 6 are luck (one seed found a set the others never did).

## Slow vs fast (medians)

| Feature | Slow | Fast | Ratio |
|---|---|---|---|
| Sets reached | 23 | 15 | 1.5x |
| Pieces per set | 22 | 26 | 0.85x |
| Set area / sheet | 3.6% | 5.3% | 0.7x |
| Largest piece share of set area | 15.4% | 11.5% | 1.3x |
| Final density | 0.810 | 0.774 | |
| Free area in units of one set | 5.1 | 4.3 | 1.2x |
| Aspect ratio of pieces (area weighted) | 2.99 | 2.75 | 1.09x |
| Convexity (area weighted) | 0.890 | 0.893 | 1.0x |
| Types of pieces | 11 | 12 | 0.9x |

Shape does not separate them: convexity, thinness, aspect ratio, number of types and small-piece share are within 10%.
What separates them: a small set (many sets per sheet), a dominant big piece, and a high final density.

## Share of slow files by group

| Group | Files | Slow |
|---|---|---|
| sets < 10 | 82 | 2% |
| sets 10-20 | 416 | 8% |
| sets 20-30 | 223 | 14% |
| sets >= 30 | 79 | 23% |
| density 0.72-0.76 | 122 | 0% |
| density 0.76-0.80 | 428 | 6% |
| density 0.80-0.84 | 243 | 23% |
| set area / sheet < 3% | 134 | 19% |
| set area / sheet >= 8% | 89 | 2% |
| largest piece >= 20% of the set | 86 | 28% |

Density is an outcome, not an input. Slow files are those where the last set pushes density above 0.80, near the cap of 0.8478.
There each extra set needs a rare good arrangement. The time to find it has a long tail.

## Examples (layouts in `results/z3_img/`)

- `set_000442` (35 sets, slow): 19 pieces per set, set area 2.3% of the sheet, largest piece 21.5% of the set, aspect 3.0, convexity 0.88.
- `set_000429` (26 sets, slow): 20 pieces per set, 3.1% of the sheet, largest piece 13.8%, aspect 3.0, convexity 0.91.
- `set_000097` (30 sets, fast, done in 23 s): 31 pieces per set, 2.7%, aspect 4.4 (long thin pieces), convexity 0.93.
- `set_000295` (30 sets, fast, done in 23 s): 33 pieces per set, 2.8%, aspect 2.0, convexity 0.90.

The fast examples have the same set area share as the slow ones. They stop early because the density bound is reached,
not because they are easy. Length or thinness of pieces does not make a file slow.
