use std::env;
use std::fs::{self, File};
use std::io::{BufReader, BufWriter};
use std::path::{Path, PathBuf};
use std::process;
use std::time::Instant;

use xep_rust::packer::{pack_data, InputData, RunMode, SearchConfig};

fn resolve_input_path(p: &str) -> PathBuf {
    let direct = PathBuf::from(p);
    if direct.exists() {
        return direct;
    }
    if let Ok(exe) = env::current_exe() {
        if let Some(repo_root) = exe
            .parent()
            .and_then(|d| d.parent())
            .and_then(|d| d.parent())
            .and_then(|d| d.parent())
        {
            let candidate = repo_root.join("tests").join(p);
            if candidate.exists() {
                return candidate;
            }
        }
    }
    let cwd_tests = Path::new("tests").join(p);
    if cwd_tests.exists() {
        return cwd_tests;
    }
    direct
}

struct CliOpts {
    in_arg: String,
    out_arg: String,
    config_path: Option<String>,
    mode: Option<RunMode>,
    time_limit: Option<f64>,
    safety_margin: Option<f64>,
    threads: Option<usize>,
    seed: Option<u64>,
    stats: bool,
    gap: Option<f64>,
    angles: Option<Vec<f64>>,
}

fn usage() -> &'static str {
    "Usage: xep_rust <in.json> <out.json> [--mode default|deep] [--time-limit SEC] [--safety-margin SEC] [--threads N] [--seed N] [--config PATH] [--gap MM] [--angles D1,D2,..] [--stats]"
}

fn next_val(args: &[String], i: &mut usize, flag: &str) -> Result<String, String> {
    *i += 1;
    if *i >= args.len() {
        return Err(format!("Missing value after {flag}"));
    }
    Ok(args[*i].clone())
}

fn parse_mode(s: &str) -> Result<RunMode, String> {
    match s {
        "default" | "fast" => Ok(RunMode::Default),
        "deep" => Ok(RunMode::Deep),
        _ => Err(format!("Invalid --mode value: {s} (expected default or deep)")),
    }
}

fn parse_args() -> Result<CliOpts, String> {
    let args: Vec<String> = env::args().skip(1).collect();
    let mut positional = Vec::new();
    let mut opts = CliOpts {
        in_arg: String::new(),
        out_arg: String::new(),
        config_path: None,
        mode: None,
        time_limit: None,
        safety_margin: None,
        threads: None,
        seed: None,
        stats: false,
        gap: None,
        angles: None,
    };

    let mut i = 0usize;
    while i < args.len() {
        let arg = &args[i];
        if arg == "--time-limit" {
            let v = next_val(&args, &mut i, arg)?;
            opts.time_limit = Some(v.parse().map_err(|_| format!("Invalid --time-limit: {v}"))?);
        } else if let Some(v) = arg.strip_prefix("--time-limit=") {
            opts.time_limit = Some(v.parse().map_err(|_| format!("Invalid --time-limit: {v}"))?);
        } else if arg == "--safety-margin" {
            let v = next_val(&args, &mut i, arg)?;
            opts.safety_margin =
                Some(v.parse().map_err(|_| format!("Invalid --safety-margin: {v}"))?);
        } else if let Some(v) = arg.strip_prefix("--safety-margin=") {
            opts.safety_margin =
                Some(v.parse().map_err(|_| format!("Invalid --safety-margin: {v}"))?);
        } else if arg == "--threads" {
            let v = next_val(&args, &mut i, arg)?;
            opts.threads = Some(v.parse().map_err(|_| format!("Invalid --threads: {v}"))?);
        } else if let Some(v) = arg.strip_prefix("--threads=") {
            opts.threads = Some(v.parse().map_err(|_| format!("Invalid --threads: {v}"))?);
        } else if arg == "--seed" {
            let v = next_val(&args, &mut i, arg)?;
            opts.seed = Some(v.parse().map_err(|_| format!("Invalid --seed: {v}"))?);
        } else if let Some(v) = arg.strip_prefix("--seed=") {
            opts.seed = Some(v.parse().map_err(|_| format!("Invalid --seed: {v}"))?);
        } else if arg == "--mode" {
            let v = next_val(&args, &mut i, arg)?;
            opts.mode = Some(parse_mode(&v)?);
        } else if let Some(v) = arg.strip_prefix("--mode=") {
            opts.mode = Some(parse_mode(v)?);
        } else if arg == "--config" {
            opts.config_path = Some(next_val(&args, &mut i, arg)?);
        } else if let Some(v) = arg.strip_prefix("--config=") {
            opts.config_path = Some(v.to_string());
        } else if arg == "--gap" {
            let v = next_val(&args, &mut i, arg)?;
            opts.gap = Some(v.parse().map_err(|_| format!("Invalid --gap: {v}"))?);
        } else if arg == "--angles" {
            let v = next_val(&args, &mut i, arg)?;
            let a: Result<Vec<f64>, _> = v.split(',').map(|x| x.trim().parse::<f64>()).collect();
            opts.angles = Some(a.map_err(|_| format!("Invalid --angles: {v}"))?);
        } else if arg == "--stats" {
            opts.stats = true;
        } else if arg == "-h" || arg == "--help" {
            return Err(usage().to_string());
        } else if arg.starts_with('-') {
            return Err(format!("Unknown option: {arg}"));
        } else {
            positional.push(arg.clone());
        }
        i += 1;
    }

    if positional.len() != 2 {
        return Err(usage().to_string());
    }
    opts.in_arg = positional.remove(0);
    opts.out_arg = positional.remove(0);
    Ok(opts)
}

fn main() {
    let t_proc = Instant::now();

    let opts = match parse_args() {
        Ok(v) => v,
        Err(msg) => {
            eprintln!("{msg}");
            process::exit(2);
        }
    };

    let mut cfg = if let Some(ref cfg_path) = opts.config_path {
        let f = match File::open(cfg_path) {
            Ok(f) => f,
            Err(e) => {
                eprintln!("Failed to open config {cfg_path}: {e}");
                process::exit(1);
            }
        };
        match serde_json::from_reader(BufReader::new(f)) {
            Ok(c) => c,
            Err(e) => {
                eprintln!("Failed to parse config {cfg_path}: {e}");
                process::exit(1);
            }
        }
    } else {
        SearchConfig::default()
    };

    if let Some(m) = opts.mode {
        cfg.mode = m;
    }
    if let Some(limit) = opts.time_limit {
        cfg.time_limit = limit;
    } else if opts.config_path.is_none() {
        if let Ok(env_limit) = env::var("XEP_HAN_GIO") {
            if let Ok(v) = env_limit.parse::<f64>() {
                cfg.time_limit = v;
            }
        }
    }
    if let Some(margin) = opts.safety_margin {
        cfg.safety_margin = margin;
    }
    if let Some(t) = opts.threads {
        cfg.threads = t.max(1);
    } else if let Some(t) = env::var("XEP_THREADS").ok().and_then(|v| v.parse::<usize>().ok()) {
        cfg.threads = t.max(1);
    }
    // Threads for the n+1 separation attempts: XEP_SEP_THREADS overrides the config;
    // 0 (in config or env) = auto = half the logical CPUs, between 1 and 4.
    if let Some(t) = env::var("XEP_SEP_THREADS").ok().and_then(|v| v.parse::<usize>().ok()) {
        cfg.sparrow_sep.sep_threads = t;
    }
    if cfg.sparrow_sep.sep_threads == 0 {
        let cpus = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2);
        cfg.sparrow_sep.sep_threads = (cpus / 2).clamp(1, 4);
    }
    if let Some(s) = opts.seed {
        cfg.seed = s;
    }

    let in_path = resolve_input_path(&opts.in_arg);
    let in_file = match File::open(&in_path) {
        Ok(f) => f,
        Err(e) => {
            eprintln!("Failed to open {}: {e}", in_path.display());
            process::exit(1);
        }
    };
    let data: InputData = match serde_json::from_reader(BufReader::new(in_file)) {
        Ok(d) => d,
        Err(e) => {
            eprintln!("Failed to parse {}: {e}", in_path.display());
            process::exit(1);
        }
    };

    // Rules: CLI flag > input JSON field > default (gap 1.0, free rotation).
    let gap = opts.gap.or(data.gap).unwrap_or(1.0);
    cfg.apply_gap(gap);
    if let Some(a) = opts.angles.as_ref().or(data.allowed_angles.as_ref()) {
        if !a.is_empty() {
            xep_rust::packer::set_allowed_angles(a);
        }
    }

    let res = pack_data(&data, &cfg, t_proc);

    let out_path = Path::new(&opts.out_arg);
    if let Some(parent) = out_path.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = fs::create_dir_all(parent);
        }
    }
    let out_file = match File::create(out_path) {
        Ok(f) => f,
        Err(e) => {
            eprintln!("Failed to create {}: {e}", out_path.display());
            process::exit(1);
        }
    };
    if let Err(e) = serde_json::to_writer(BufWriter::new(out_file), &res.output) {
        eprintln!("Failed to write {}: {e}", out_path.display());
        process::exit(1);
    }

    println!("So bo xep duoc: {}", res.sets);
    if opts.stats {
        eprintln!(
            "STATS={{\"sets\":{},\"used_len\":{:.3},\"attempts\":{},\"tail_attempts\":{},\"best_attempt\":{:?},\"elapsed\":{:.4},\"timed_out\":{}}}",
            res.sets,
            res.used_len,
            res.attempts_run,
            res.tail_attempts_run,
            res.best_attempt,
            t_proc.elapsed().as_secs_f64(),
            res.timed_out
        );
    } else if res.timed_out && matches!(cfg.mode, RunMode::Default) {
        eprintln!("HET_GIO");
    }
}
