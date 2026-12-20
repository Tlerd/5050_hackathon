//! Optional progress file for the web "stream" mode. Off unless the env var XEP_PROGRESS names a file.
//! Whenever the best layout improves, or the solver enters a new phase, the file is rewritten (tmp + rename) as
//! {"t": seconds, "phase": key, "detail": text, "sets": n, "used_len": mm, "output": {"placements": [...]}}.
//! The solver output and result are unchanged.
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread::ThreadId;
use std::time::Instant;

use crate::packer::OutputData;

static START: OnceLock<Instant> = OnceLock::new();
static PATH: OnceLock<Option<String>> = OnceLock::new();
// (sets, used_len, output as JSON text) of the best layout reported so far.
static LAST: Mutex<Option<(usize, f64, String)>> = Mutex::new(None);

// Log lines (seq, t, text), the newest 400. `WORK` is the layout the separator is working on right now
// (pieces may still overlap): (seq, label, loss, JSON of the output).
static LOG: Mutex<Vec<(u64, f64, String)>> = Mutex::new(Vec::new());
static WORK: Mutex<Option<(u64, String, f64, String)>> = Mutex::new(None);
static SEQ: AtomicU64 = AtomicU64::new(0);
static LAST_WORK_MS: AtomicU64 = AtomicU64::new(0);
static LAST_LOG_MS: AtomicU64 = AtomicU64::new(0);
static OWNER: Mutex<Option<ThreadId>> = Mutex::new(None);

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
    let log = {
        let l = LOG.lock().unwrap();
        let items: Vec<String> = l.iter().map(|(n, lt, tx)| format!("[{},{:.2},{:?}]", n, lt, tx)).collect();
        items.join(",")
    };
    let work = match WORK.lock().unwrap().as_ref() {
        Some((n, label, loss, o)) => format!("{{\"seq\":{},\"label\":{:?},\"loss\":{:.3},\"output\":{}}}", n, label, loss, o),
        None => "null".to_string(),
    };
    let body = format!(
        "{{\"t\":{:.3},\"phase\":{:?},\"detail\":{:?},\"sets\":{},\"used_len\":{:.3},\"output\":{},\"log\":[{}],\"work\":{}}}",
        t, phase, detail, sets, used_len, out, log, work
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

fn now_ms() -> u64 {
    START.get().map(|s| s.elapsed().as_millis() as u64).unwrap_or(0)
}

/// Add a line to the run log (shown as a console in the web page).
pub fn log(text: &str) {
    if !enabled() {
        return;
    }
    let t = now_ms() as f64 / 1000.0;
    let n = SEQ.fetch_add(1, Ordering::Relaxed) + 1;
    let mut l = LOG.lock().unwrap();
    l.push((n, t, text.to_string()));
    if l.len() > 400 {
        l.remove(0);
    }
}

/// True for one thread only (the first to ask while no owner is set), at most every `every_ms`.
/// Used so that the parallel separation threads do not all write progress.
pub fn work_due(every_ms: u64) -> bool {
    if !enabled() {
        return false;
    }
    let me = std::thread::current().id();
    {
        let mut o = OWNER.lock().unwrap();
        match *o {
            None => *o = Some(me),
            Some(id) if id != me => return false,
            _ => {}
        }
    }
    let now = now_ms();
    let last = LAST_WORK_MS.load(Ordering::Relaxed);
    if now < last + every_ms {
        return false;
    }
    LAST_WORK_MS.store(now, Ordering::Relaxed);
    true
}

/// A log line at most once per `every_ms` (owner thread only; call after `work_due` returned true).
pub fn log_throttled(every_ms: u64, text: &str) {
    let now = now_ms();
    if now >= LAST_LOG_MS.load(Ordering::Relaxed) + every_ms {
        LAST_LOG_MS.store(now, Ordering::Relaxed);
        log(text);
    }
}

pub fn release_owner() {
    *OWNER.lock().unwrap() = None;
}

/// Publish the layout the separator is working on (pieces may overlap).
pub fn report_work(label: &str, loss: f64, output: &OutputData) {
    if !enabled() {
        return;
    }
    let json = serde_json::to_string(output).unwrap_or_else(|_| "{\"placements\":[]}".to_string());
    let n = SEQ.fetch_add(1, Ordering::Relaxed) + 1;
    *WORK.lock().unwrap() = Some((n, label.to_string(), loss, json));
    let (phase, detail) = ("sparrow", label);
    write_file(phase, detail);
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
    log(&format!("{detail}: {sets} bộ, dùng {used_len:.0} mm vải"));
    write_file(phase, detail);
}

/// The solver starts a new phase (no new layout).
pub fn report_phase(phase: &str, detail: &str) {
    if enabled() {
        let name = match phase {
            "base" => "Xếp nền",
            "search" => "Tìm cách xếp",
            "tail" => "Dồn phần đuôi",
            "sparrow" => "Sparrow (ép thêm bộ)",
            o => o,
        };
        log(&format!("{name}: {detail}"));
        write_file(phase, detail);
    }
}
