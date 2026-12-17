mod geom;
mod packer;

use std::env;
use std::fs::{self, File};
use std::io::{BufReader, BufWriter};
use std::path::{Path, PathBuf};
use std::process;
use std::time::Instant;

use packer::{pack_data, InputData, PackConfig};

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

fn parse_args() -> Result<(String, String, Option<f64>), String> {
    let args: Vec<String> = env::args().skip(1).collect();
    let mut positional = Vec::new();
    let mut time_limit: Option<f64> = None;
    let mut i = 0usize;

    while i < args.len() {
        let arg = &args[i];
        if arg == "--time-limit" {
            i += 1;
            if i >= args.len() {
                return Err("Missing value after --time-limit".to_string());
            }
            let v: f64 = args[i]
                .parse()
                .map_err(|_| format!("Invalid --time-limit value: {}", args[i]))?;
            time_limit = Some(v);
        } else if let Some(val) = arg.strip_prefix("--time-limit=") {
            let v: f64 = val
                .parse()
                .map_err(|_| format!("Invalid --time-limit value: {val}"))?;
            time_limit = Some(v);
        } else if arg == "-h" || arg == "--help" {
            return Err("Usage: xep_rust <in.json> <out.json> [--time-limit SECONDS]".to_string());
        } else if arg.starts_with('-') {
            return Err(format!("Unknown option: {arg}"));
        } else {
            positional.push(arg.clone());
        }
        i += 1;
    }

    if positional.len() != 2 {
        return Err("Usage: xep_rust <in.json> <out.json> [--time-limit SECONDS]".to_string());
    }
    Ok((
        positional.remove(0),
        positional.remove(0),
        time_limit,
    ))
}

fn main() {
    let t_proc = Instant::now();

    let (in_arg, out_arg, cli_time_limit) = match parse_args() {
        Ok(v) => v,
        Err(msg) => {
            eprintln!("{msg}");
            process::exit(2);
        }
    };

    let mut cfg = PackConfig::default();
    if let Some(limit) = cli_time_limit {
        cfg.time_limit = limit;
    } else if let Ok(env_limit) = env::var("XEP_HAN_GIO") {
        if let Ok(v) = env_limit.parse::<f64>() {
            cfg.time_limit = v;
        }
    }
    if env::var("XEP_GIAM_CUOI").as_deref() == Ok("0") {
        cfg.late_reduce = false;
    }

    let in_path = resolve_input_path(&in_arg);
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

    let res = pack_data(&data, &cfg, t_proc);

    let out_path = Path::new(&out_arg);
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
    if res.timed_out {
        eprintln!("HET_GIO");
    }
}
