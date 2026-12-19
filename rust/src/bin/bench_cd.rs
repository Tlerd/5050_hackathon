use std::env;
use std::fs::File;
use std::io::BufReader;

use xep_rust::packer::{bench_cd_comparison, InputData};

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() {
        eprintln!("Usage: bench_cd <file1.json> [file2.json ...]");
        std::process::exit(2);
    }

    let mut tot_surr = 0.0;
    let mut tot_rstar = 0.0;
    let mut tot_jn = 0.0;
    let mut tot_jp = 0.0;

    for path in &args {
        let f = File::open(path).expect("open input");
        let data: InputData = serde_json::from_reader(BufReader::new(f)).expect("parse input");
        let st = bench_cd_comparison(&data);
        tot_surr += st.surrogate_init_ms;
        tot_rstar += st.rstar_ms;
        tot_jn += st.jagua_nopole_ms;
        tot_jp += st.jagua_poles_ms;
        let name = std::path::Path::new(path)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(path);
        println!(
            "{name:18} | surr={:6.1}ms | rstar={:7.1}ms ({} sets, {:.2}) | jagua_nopole={:7.1}ms ({} sets, {:.2}) | jagua_poles={:7.1}ms ({} sets, {:.2})",
            st.surrogate_init_ms,
            st.rstar_ms,
            st.rstar_sets,
            st.rstar_len,
            st.jagua_nopole_ms,
            st.jagua_nopole_sets,
            st.jagua_nopole_len,
            st.jagua_poles_ms,
            st.jagua_poles_sets,
            st.jagua_poles_len,
        );
        assert_eq!(st.rstar_sets, st.jagua_nopole_sets);
        assert_eq!(st.rstar_sets, st.jagua_poles_sets);
        assert!((st.rstar_len - st.jagua_poles_len).abs() < 1e-6);
    }

    println!(
        "TOTAL ({} files): surr_init={:.1}ms | rstar={:.1}ms | jagua_nopole={:.1}ms ({:.2}x) | jagua_poles={:.1}ms ({:.2}x)",
        args.len(),
        tot_surr,
        tot_rstar,
        tot_jn,
        tot_rstar / tot_jn,
        tot_jp,
        tot_rstar / tot_jp,
    );
}
