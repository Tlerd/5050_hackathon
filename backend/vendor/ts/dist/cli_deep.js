"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const perf_hooks_1 = require("perf_hooks");
const T_PROC_MS = perf_hooks_1.performance.now();
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const pack_1 = require("./deep/pack");
const args = process.argv.slice(2);
const pos = [];
const cfg = (0, pack_1.defaultSearchConfig)();
for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--time-limit")
        cfg.timeLimit = Number(args[++i]);
    else if (a === "--safety-margin")
        cfg.safetyMargin = Number(args[++i]);
    else if (a === "--seed")
        cfg.seed = Number(args[++i]);
    else if (a === "--no-sparrow")
        cfg.enableSparrowSep = false;
    else
        pos.push(a);
}
if (pos.length < 2) {
    console.error("Usage: node dist/cli_deep.js <input.json> <output.json> [--time-limit SEC] [--safety-margin SEC] [--seed N] [--no-sparrow]");
    process.exit(2);
}
const problem = JSON.parse(fs_1.default.readFileSync(pos[0], "utf-8"));
const res = (0, pack_1.packDeep)(problem, cfg, T_PROC_MS);
fs_1.default.mkdirSync(path_1.default.dirname(path_1.default.resolve(pos[1])), { recursive: true });
fs_1.default.writeFileSync(pos[1], JSON.stringify(res.layout), "utf-8");
console.log("So bo xep duoc:", res.sets);
console.error(`STATS=${JSON.stringify({ sets: res.sets, best: res.bestAttempt, attempts: res.attempts, tail: res.tailAttempts, elapsed: (perf_hooks_1.performance.now() - T_PROC_MS) / 1000, timed_out: res.hetGio })}`);
