#!/bin/bash
cd /d/idea/hackathon_5050/hackathon2026-web
T=/d/idea/hackathon_5050/hackathon2026-hybrid/results/z2_v4_trace_tune800.jsonl
while [ "$(wc -l < $T)" -lt 800 ]; do sleep 60; done
sleep 30
echo "800-run done $(date)"
cargo build --release --manifest-path rust/Cargo.toml 2>&1 | tail -3
echo "build done $(date)"
python results/stall_exp.py
echo "all done $(date)"
