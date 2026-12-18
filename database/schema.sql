-- Dataset table for the demo. Works on any Postgres (Neon, Supabase, Vercel Marketplace Postgres).
-- Run: psql "$DATABASE_URL" -f database/schema.sql   (load_dataset.py also creates it)
CREATE TABLE IF NOT EXISTS datasets (
    id      text PRIMARY KEY,          -- file stem, e.g. set_000005
    types   integer NOT NULL,          -- number of piece types
    pieces  integer NOT NULL,          -- sum of quantities
    problem jsonb   NOT NULL           -- the input JSON exactly as in ITHackathon/train
);
