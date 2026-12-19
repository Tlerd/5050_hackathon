import { performance } from "perf_hooks";
const T_PROC_MS = performance.now();

import fs from "fs";
import path from "path";
import { packData } from "./packer";
import { PackConfig, ProblemData } from "./types";

function resolveInputPath(p: string): string {
  if (fs.existsSync(p)) return p;
  const fromTests = path.resolve(__dirname, "../../tests", p);
  if (fs.existsSync(fromTests)) return fromTests;
  const fromTestTron = path.resolve(__dirname, "../../tests/test_tron", p);
  if (fs.existsSync(fromTestTron)) return fromTestTron;
  return p;
}

export function runCli(inputPath: string, outputPath: string, cfg?: PackConfig): void {
  const resolvedIn = resolveInputPath(inputPath);
  const raw = fs.readFileSync(resolvedIn, "utf-8");
  const problem: ProblemData = JSON.parse(raw);

  const res = packData(problem, { ...(cfg ?? {}), t_start_ms: T_PROC_MS });
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(res.layout), "utf-8");

  const setIds = new Set<number>();
  for (let i = 0; i < res.layout.placements.length; i++) {
    setIds.add(res.layout.placements[i].set_id);
  }
  console.log("So bo xep duoc:", setIds.size);
  if (res.het_gio) {
    console.error("HET_GIO");
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.error("Usage: node dist/cli.js <input.json> <output.json>");
    process.exit(1);
  }
  const cfg: PackConfig = {};
  if (process.env.XEP_HAN_GIO) {
    cfg.time_limit = Number(process.env.XEP_HAN_GIO);
  }
  if (process.env.XEP_GIAM_CUOI === "0") {
    cfg.giam_cuoi = false;
  }
  runCli(args[0], args[1], cfg);
}
