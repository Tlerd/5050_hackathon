"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.runCli = runCli;
const perf_hooks_1 = require("perf_hooks");
const T_PROC_MS = perf_hooks_1.performance.now();
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const packer_1 = require("./packer");
function resolveInputPath(p) {
    if (fs_1.default.existsSync(p))
        return p;
    const fromTests = path_1.default.resolve(__dirname, "../../tests", p);
    if (fs_1.default.existsSync(fromTests))
        return fromTests;
    const fromTestTron = path_1.default.resolve(__dirname, "../../tests/test_tron", p);
    if (fs_1.default.existsSync(fromTestTron))
        return fromTestTron;
    return p;
}
function runCli(inputPath, outputPath, cfg) {
    const resolvedIn = resolveInputPath(inputPath);
    const raw = fs_1.default.readFileSync(resolvedIn, "utf-8");
    const problem = JSON.parse(raw);
    const res = (0, packer_1.packData)(problem, { ...(cfg ?? {}), t_start_ms: T_PROC_MS });
    fs_1.default.mkdirSync(path_1.default.dirname(path_1.default.resolve(outputPath)), { recursive: true });
    fs_1.default.writeFileSync(outputPath, JSON.stringify(res.layout), "utf-8");
    const setIds = new Set();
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
    const cfg = {};
    if (process.env.XEP_HAN_GIO) {
        cfg.time_limit = Number(process.env.XEP_HAN_GIO);
    }
    if (process.env.XEP_GIAM_CUOI === "0") {
        cfg.giam_cuoi = false;
    }
    runCli(args[0], args[1], cfg);
}
