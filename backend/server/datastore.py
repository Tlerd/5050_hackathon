"""Dataset stores for the demo back-end.

FileStore reads ITHackathon/train/*.json (local development, no database).
PgStore reads the `datasets` table in Postgres (Vercel). Schema: database/schema.sql.
Pick with the DATABASE_URL environment variable: set -> PgStore, empty -> FileStore.
"""
import json
import re
from pathlib import Path

ID_RE = re.compile(r"^[A-Za-z0-9_\-]+$")


class FileStore:
    kind = "files"

    def __init__(self, directory: Path):
        self.dir = directory
        self._list = None

    def list(self) -> list[dict]:
        if self._list is None:
            out = []
            for p in sorted(self.dir.glob("*.json")):
                try:
                    d = json.loads(p.read_text(encoding="utf-8"))
                    out.append({"id": p.stem, "types": len(d["pieces"]),
                                "pieces": sum(int(x["quantity"]) for x in d["pieces"])})
                except (OSError, ValueError, KeyError):
                    continue
            self._list = out
        return self._list

    def get(self, ds_id: str) -> dict | None:
        if not ID_RE.match(ds_id):
            return None
        p = self.dir / f"{ds_id}.json"
        return json.loads(p.read_text(encoding="utf-8")) if p.is_file() else None


class PgStore:
    kind = "postgres"

    SCHEMA = ("CREATE TABLE IF NOT EXISTS datasets (id text PRIMARY KEY, types integer NOT NULL, "
              "pieces integer NOT NULL, problem jsonb NOT NULL)")

    def __init__(self, url: str, seed_dir: Path | None = None):
        self.seed_dir = seed_dir
        try:
            import psycopg  # noqa: F401
        except ImportError as e:  # pragma: no cover
            raise RuntimeError("DATABASE_URL is set but 'psycopg' is not installed (pip install 'psycopg[binary]')") from e
        self.url = url
        self._list = None

    def _connect(self):
        import psycopg

        return psycopg.connect(self.url, connect_timeout=10)

    def _seed_if_empty(self, conn) -> None:
        """First request on an empty database: create the table and load the bundled original files.
        Same result as database/load_dataset.py. Safe to repeat (ON CONFLICT DO NOTHING)."""
        with conn.cursor() as cur:
            cur.execute(self.SCHEMA)
            cur.execute("SELECT count(*) FROM datasets")
            if cur.fetchone()[0] > 0 or not self.seed_dir or not self.seed_dir.is_dir():
                return
            rows = []
            for p in sorted(self.seed_dir.glob("*.json")):
                d = json.loads(p.read_text(encoding="utf-8"))
                rows.append((p.stem, len(d["pieces"]), sum(int(x["quantity"]) for x in d["pieces"]), json.dumps(d)))
            cur.executemany("INSERT INTO datasets (id, types, pieces, problem) VALUES (%s, %s, %s, %s::jsonb) "
                            "ON CONFLICT (id) DO NOTHING", rows)
        conn.commit()

    def list(self) -> list[dict]:
        if self._list is None:
            with self._connect() as conn:
                self._seed_if_empty(conn)
            with self._connect() as conn, conn.cursor() as cur:
                cur.execute("SELECT id, types, pieces FROM datasets ORDER BY id")
                self._list = [{"id": r[0], "types": r[1], "pieces": r[2]} for r in cur.fetchall()]
        return self._list

    def get(self, ds_id: str) -> dict | None:
        if not ID_RE.match(ds_id):
            return None
        with self._connect() as conn, conn.cursor() as cur:
            cur.execute("SELECT problem FROM datasets WHERE id = %s", (ds_id,))
            row = cur.fetchone()
        if not row:
            return None
        return row[0] if isinstance(row[0], dict) else json.loads(row[0])


def database_url() -> str:
    """Connection string from the environment. Vercel's Neon integration adds DATABASE_URL and POSTGRES_URL."""
    import os

    for name in ("DATABASE_URL", "POSTGRES_URL", "DATABASE_URL_UNPOOLED", "POSTGRES_URL_NON_POOLING"):
        v = os.environ.get(name, "").strip()
        if v:
            return v
    return ""


def make_store(dataset_dir: Path, database_url: str):
    return PgStore(database_url, dataset_dir) if database_url else FileStore(dataset_dir)
