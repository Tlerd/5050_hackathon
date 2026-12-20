"""Run a command-line script with the network blocked (rehearsal for the contest machine).
Usage: python tools/chay_offline.py tools/giai_v4.py de.json kq.json
Python sockets raise an error. The Rust solver has no network crate (see rust/Cargo.lock)."""
import socket, sys, runpy


def _no(*a, **k):
    raise OSError("NETWORK BLOCKED (rehearsal)")


socket.socket.connect = _no
socket.getaddrinfo = _no
sys.argv = sys.argv[1:]
runpy.run_path(sys.argv[0], run_name="__main__")
