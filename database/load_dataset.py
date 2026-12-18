"""Load ITHackathon/train/*.json into the Postgres `datasets` table.

Usage (repository root):
    pip install "psycopg[binary]"
    DATABASE_URL=postgresql://... python database/load_dataset.py [--dir ITHackathon/train] [--dry-run]
The script reads the connection string only from DATABASE_URL (or POSTGRES_URL) in the environment.
It is safe to run again: existing ids are updated (upsert).
"""
import argparse
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend" / "server"))
from datastore import database_url  # noqa: E402


def read_rows(directory: Path) -> list[tuple]:
    rows = []
    for p in sorted(directory.glob("*.json")):
        d = json.loads(p.read_text(encoding="utf-8"))
        rows.append((p.stem, len(d["pieces"]), sum(int(x["quantity"]) for x in d["pieces"]), json.dumps(d)))
    return rows


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=str(ROOT / "ITHackathon" / "train"))
    ap.add_argument("--dry-run", action="store_true", help="read files and print counts, no database access")
    args = ap.parse_args()
    rows = read_rows(Path(args.dir))
    print(f"{len(rows)} files read from {args.dir}")
    if args.dry_run:
        return 0
    url = database_url()
    if not url:
        print("DATABASE_URL (or POSTGRES_URL) is not set (see database/.env.example)", file=sys.stderr)
        return 2
    import psycopg

    with psycopg.connect(url) as conn, conn.cursor() as cur:
        cur.execute((ROOT / "database" / "schema.sql").read_text(encoding="utf-8"))
        cur.executemany(
            "INSERT INTO datasets (id, types, pieces, problem) VALUES (%s, %s, %s, %s::jsonb) "
            "ON CONFLICT (id) DO UPDATE SET types = EXCLUDED.types, pieces = EXCLUDED.pieces, problem = EXCLUDED.problem",
            rows,
        )
        cur.execute("SELECT count(*) FROM datasets")
        print(f"table datasets now holds {cur.fetchone()[0]} rows")
    return 0


if __name__ == "__main__":
    sys.exit(main())
