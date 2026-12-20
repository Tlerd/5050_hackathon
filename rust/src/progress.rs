//! Optional progress file for the web "stream" mode. Off unless the env var XEP_PROGRESS names a file.
//! Whenever the best layout improves, or the solver enters a new phase, the file is rewritten (tmp + rename) as
//! {"t": seconds, "phase": key, "detail": text, "sets": n, "used_len": mm, "output": {"placements": [...]}}.
//! The solver output and result are unchanged.
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use crate::packer::OutputData;

static START: OnceLock<Instant> = OnceLock::new();
static PATH: OnceLock<Option<String>> = OnceLock::new();
// (sets, used_len, output as JSON text) of the best layout reported so far.
static LAST: Mutex<Option<(usize, f64, String)>> = Mutex::new(None);

pub fn init(t_start: Instant) {
    let _ = START.set(t_start);
    let _ = PATH.set(std::env::var("XEP_PROGRESS").ok().filter(|p| !p.is_empty()));
}

fn path() -> Option<&'static str> {
    PATH.get().and_then(|p| p.as_deref())
}

pub fn enabled() -> bool {
    path().is_some()
}

fn write_file(phase: &str, detail: &str) {
    let Some(p) = path() else { return };
    let t = START.get().map(|s| s.elapsed().as_secs_f64()).unwrap_or(0.0);
    let (sets, used_len, out) = match LAST.lock().unwrap().as_ref() {
        Some((s, u, o)) => (*s, *u, o.clone()),
        None => (0, 0.0, "{\"placements\":[]}".to_string()),
    };
    let body = format!(
        "{{\"t\":{:.3},\"phase\":{:?},\"detail\":{:?},\"sets\":{},\"used_len\":{:.3},\"output\":{}}}",
        t, phase, detail, sets, used_len, out
    );
    let tmp = format!("{p}.tmp");
    if std::fs::write(&tmp, body).is_err() {
        return;
    }
    for _ in 0..20 {
        if std::fs::rename(&tmp, p).is_ok() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

/// A better layout is known: remember it and publish it.
pub fn report_layout(phase: &str, detail: &str, sets: usize, used_len: f64, output: &OutputData) {
    if !enabled() {
        return;
    }
    {
        let mut last = LAST.lock().unwrap();
        let better = match last.as_ref() {
            None => true,
            Some((s, u, _)) => sets > *s || (sets == *s && used_len < *u),
        };
        if !better {
            return;
        }
        let json = serde_json::to_string(output).unwrap_or_else(|_| "{\"placements\":[]}".to_string());
        *last = Some((sets, used_len, json));
    }
    write_file(phase, detail);
}

/// The solver starts a new phase (no new layout).
pub fn report_phase(phase: &str, detail: &str) {
    if enabled() {
        write_file(phase, detail);
    }
}
