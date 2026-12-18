// Vercel Node Function: runs the TypeScript CLI (backend/vendor/ts/dist) and returns the layout.
// The Python function (api/index.py, POST /api/validate) judges the layout afterwards.
// Modes and time limits come from backend/config/demo.vercel.json (same file as the Python back-end).
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(process.cwd());
const CFG_PATH = process.env.DEMO_CONFIG || join(ROOT, "backend", "config", "demo.vercel.json");

function substitute(arg, subs) {
  return arg.replace(/\{(\w+)\}/g, (m, k) => (k in subs ? subs[k] : m));
}

function runProcess(cmd, args, cwd, timeoutMs) {
  return new Promise((resolveP) => {
    const p = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.on("close", (code) => { clearTimeout(timer); resolveP({ code, out, err }); });
    p.on("error", (e) => { clearTimeout(timer); resolveP({ code: -1, out, err: String(e) }); });
  });
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const send = (status, obj) => res.status(status).json(obj);
  if (req.method !== "POST") return send(405, { error: "dùng POST" });
  let dir;
  try {
    const cfg = JSON.parse(await readFile(CFG_PATH, "utf8"));
    const body = req.body && typeof req.body === "object" ? req.body : JSON.parse(req.body || "{}");
    const mode = cfg.languages?.[body.lang]?.modes?.[body.mode];
    if (!mode || mode.runner !== "node") return send(400, { error: "chế độ không chạy qua Node" });
    const problem = body.problem;
    if (!problem || !Array.isArray(problem.pieces) || !problem.pieces.length) return send(400, { error: "thiếu đề (pieces)" });
    const tl = cfg.time_limits;
    let timeLimit = null;
    if (mode.uses_time_limit) timeLimit = Math.min(Math.max(Number(body.time_limit) || tl.default, tl.min), tl.max);
    dir = await mkdtemp(join(tmpdir(), "tsrun-"));
    const input = join(dir, "input.json"), output = join(dir, "output.json");
    await writeFile(input, JSON.stringify(problem));
    const subs = { input, output, time_limit: timeLimit == null ? "" : String(timeLimit), safety_margin: String(tl.safety_margin_arg) };
    let cmd = [...mode.command];
    if (mode.uses_time_limit) cmd = cmd.concat(mode.time_limit_args || []);
    cmd = cmd.map((a) => substitute(a, subs));
    const cwd = resolve(ROOT, cfg.paths.workspace_root, mode.cwd);
    const t0 = Date.now();
    const r = await runProcess(process.execPath, cmd.slice(1), cwd, ((timeLimit || 0) + 60) * 1000);
    const seconds = (Date.now() - t0) / 1000;
    let layout;
    try { layout = JSON.parse(await readFile(output, "utf8")); } catch { layout = null; }
    if (r.code !== 0 || !layout) return send(500, { error: `CLI lỗi (mã ${r.code}): ${(r.err || r.out).trim().slice(-300)}` });
    return send(200, { layout, seconds: Math.round(seconds * 1000) / 1000, time_limit: timeLimit, stdout_tail: r.out.trim().slice(-300) });
  } catch (e) {
    return send(500, { error: `${e.name}: ${e.message}` });
  } finally {
    if (dir) rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
