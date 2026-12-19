import { performance } from "perf_hooks";
const T_PROC_MS = performance.now();

import fs from "fs";
import path from "path";
import { defaultSearchConfig, packDeep } from "./deep/pack";
import { ProblemData } from "./types";

const args = process.argv.slice(2);
const pos: string[] = [];
const cfg = defaultSearchConfig();
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--time-limit") cfg.timeLimit = Number(args[++i]);
  else if (a === "--safety-margin") cfg.safetyMargin = Number(args[++i]);
  else if (a === "--seed") cfg.seed = Number(args[++i]);
  else if (a === "--no-sparrow") cfg.enableSparrowSep = false;
  else pos.push(a);
}
if (pos.length < 2) {
  console.error("Usage: node dist/cli_deep.js <input.json> <output.json> [--time-limit SEC] [--safety-margin SEC] [--seed N] [--no-sparrow]");
  process.exit(2);
}
const problem: ProblemData = JSON.parse(fs.readFileSync(pos[0], "utf-8"));
const res = packDeep(problem, cfg, T_PROC_MS);
fs.mkdirSync(path.dirname(path.resolve(pos[1])), { recursive: true });
fs.writeFileSync(pos[1], JSON.stringify(res.layout), "utf-8");
console.log("So bo xep duoc:", res.sets);
console.error(`STATS=${JSON.stringify({ sets: res.sets, best: res.bestAttempt, attempts: res.attempts, tail: res.tailAttempts, elapsed: (performance.now() - T_PROC_MS) / 1000, timed_out: res.hetGio })}`);
