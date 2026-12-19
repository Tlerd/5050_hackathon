# Build and run the Rust + Sparrow solver on any Linux / Docker host.
#   docker build -t xep .
#   docker run --rm -v "$PWD/data:/data" xep /data/in.json /data/out.json
#   docker run --rm -e XEP_SEP_THREADS=8 -v "$PWD/data:/data" xep /data/in.json /data/out.json
# The network is used only at build time (crates.io, PyPI). Solving needs no network.
FROM rust:1-slim AS build
WORKDIR /src
COPY rust/Cargo.toml rust/Cargo.lock* ./rust/
COPY rust/src ./rust/src
RUN cd rust && cargo build --release

FROM python:3.12-slim
RUN pip install --no-cache-dir numpy "shapely==2.2.0"
WORKDIR /app
COPY --from=build /src/rust/target/release/xep_rust /app/xep_rust
COPY python/kiem_tra.py /app/python/kiem_tra.py
COPY results/v4_config.json /app/config.json
COPY tools/giai.sh tools/giai_v4.py tools/lattice_v2.py /app/
RUN chmod +x /app/giai.sh /app/xep_rust
# XEP_LATTICE: 0 = Rust only, 1 = always also run the lattice solver, unset = by rule.
# XEP_TIME_LIMIT (default 85 s) and XEP_SAFETY (default 3 s) set the time budget.
# XEP_SEP_THREADS: threads for the n+1 search (0 or unset = half the CPUs, 1..4).
ENTRYPOINT ["/app/giai.sh"]
