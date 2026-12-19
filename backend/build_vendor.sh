#!/usr/bin/env bash
# Rebuild backend/vendor/ (Linux binaries + TypeScript dist). Run in WSL/Linux from the repo root.
# Needs the sibling worktrees: hackathon2026-rust (rust-core), hackathon2026-hybrid (rust-sparrow-hybrid),
# hackathon2026-ts-deep (typescript-deep-sparrow, with typescript/dist built).
set -euo pipefail
here="$(pwd)"; base="$(dirname "$here")"
for w in rust hybrid; do
  cargo build --release --manifest-path "$base/hackathon2026-$w/rust/Cargo.toml" --target-dir "$HOME/tgt_$w"
  mkdir -p "backend/vendor/$w"; cp "$HOME/tgt_$w/release/xep_rust" "backend/vendor/$w/xep_rust"
done
rm -rf backend/vendor/ts/dist; mkdir -p backend/vendor/ts
cp -r "$base/hackathon2026-ts-deep/typescript/dist" backend/vendor/ts/dist
