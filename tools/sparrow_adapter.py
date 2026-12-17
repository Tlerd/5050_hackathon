import argparse
import concurrent.futures
import json
import math
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from shapely.geometry import Polygon

# Thêm thư mục python vào sys.path để nhập trực tiếp hàm kiểm tra chuẩn từ main
ROOT_DIR = Path(__file__).resolve().parent.parent
PYTHON_DIR = ROOT_DIR / "python"
if str(PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(PYTHON_DIR))

from kiem_tra import validate_layout

# Định nghĩa các cấu hình xoay được sparrow hỗ trợ (không lật mảnh)
ROTATION_PRESETS = {
    "discrete4": {"mode": "discrete", "angles": [0, 90, 180, 270]},
    "discrete8": {"mode": "stepped", "step": 45},
    "discrete16": {"mode": "stepped", "step": 22.5},
    "discrete24": {"mode": "stepped", "step": 15},
    "continuous": {"mode": "continuous"},
}

# Danh sách 5 file kiểm thử held-out và đường dẫn mặc định tới file đối chiếu Rust
DEFAULT_FIVE_FILES = [
    "set_000951",
    "set_000707",
    "set_000493",
    "set_000957",
    "set_000095",
]
DEFAULT_SPARROW_EXE = ROOT_DIR / "third_party" / "sparrow" / "target" / "release" / (
    "sparrow.exe" if os.name == "nt" else "sparrow"
)
DEFAULT_TRAIN_DIR = Path(r"D:\idea\hackathon2026\ITHackathon\train")
DEFAULT_RUST_LOG = Path(r"D:\idea\hackathon2026-rust\results\rust_sau_eval_log.jsonl")


# Dùng đa giác ngoại tiếp để xấp xỉ hình tròn cho sparrow vì jagua-rs chỉ nhận đa giác
def _circle_to_polygon(radius: float, n_sides: int = 32) -> list[list[float]]:
    r_outer = radius / math.cos(math.pi / n_sides)
    return [
        [r_outer * math.cos(2.0 * math.pi * i / n_sides), r_outer * math.sin(2.0 * math.pi * i / n_sides)]
        for i in range(n_sides)
    ]


# Tính diện tích một bộ mảnh chuẩn để xác định trần lý thuyết số bộ xếp được trên tấm vải
def compute_set_area(data: dict) -> float:
    total = 0.0
    for p in data["pieces"]:
        if "radius" in p:
            area = math.pi * (float(p["radius"]) ** 2)
        else:
            area = Polygon(p["vertices"]).area
        total += area * int(p["quantity"])
    return total


# Chuyển đề bài cắt vải sang định dạng strip-packing của sparrow với k bộ và khoảng hở an toàn
def build_sparrow_instance(
    data: dict,
    k: int,
    gap: float = 1.003,
    rotation_mode: str = "discrete4",
    instance_name: str = "sparrow_case",
) -> dict:
    if rotation_mode not in ROTATION_PRESETS:
        raise ValueError(f"Che do xoay khong hop le: {rotation_mode}")
    rot_cfg = ROTATION_PRESETS[rotation_mode]
    width_fabric = float(data.get("W", 1500.0))

    items = []
    for idx, piece in enumerate(data["pieces"]):
        if "radius" in piece:
            poly_pts = _circle_to_polygon(float(piece["radius"]))
        else:
            # Giữ nguyên thứ tự đỉnh CCW của đề bài; chỉ đảm bảo không bị lặp điểm đóng vòng
            verts = piece["vertices"]
            if len(verts) > 1 and verts[0] == verts[-1]:
                poly_pts = [[float(x), float(y)] for x, y in verts[:-1]]
            else:
                poly_pts = [[float(x), float(y)] for x, y in verts]
        items.append({
            "id": idx,
            "demand": int(piece["quantity"]) * k,
            "orientation": {"rotation": rot_cfg},
            "shape": {"type": "simple_polygon", "data": poly_pts},
        })

    # Cộng thêm 2*gap vào chiều cao dải vì jagua-rs vừa phồng mảnh gap/2 vừa thu hẹp biên dải gap/2
    return {
        "name": instance_name,
        "min_item_separation": gap,
        "items": items,
        "strip_height": width_fabric + 2.0 * gap,
    }


# Chạy file thực thi sparrow trong thư mục tạm riêng để tránh xung đột log và file output khi chạy song song
def run_sparrow_once(
    sparrow_exe: Path,
    instance: dict,
    time_limit: int,
    seed: int = 42,
    sparrow_workers: int = 1,
) -> dict:
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_path = Path(tmp_dir)
        in_path = tmp_path / "instance.json"
        in_path.write_text(json.dumps(instance), encoding="utf-8")

        cmd = [
            str(sparrow_exe),
            "-i",
            str(in_path),
            "-t",
            str(int(time_limit)),
            "--workers",
            str(int(sparrow_workers)),
            "-s",
            str(int(seed)),
        ]
        # Giới hạn thread của rayon bằng đúng sparrow_workers để giữ tổng luồng toàn hệ thống <= 7
        env = os.environ.copy()
        env["RAYON_NUM_THREADS"] = str(int(sparrow_workers))
        env["OMP_NUM_THREADS"] = "1"

        t0 = time.perf_counter()
        proc = subprocess.run(cmd, cwd=tmp_dir, env=env, capture_output=True, text=True)
        wall_sec = time.perf_counter() - t0

        out_json = tmp_path / "output" / f"final_{instance['name']}.json"
        if proc.returncode != 0 or not out_json.is_file():
            return {
                "ok": False,
                "wall_sec": wall_sec,
                "error": f"sparrow exit {proc.returncode}: {proc.stderr[-300:] or proc.stdout[-300:]}",
                "solution": None,
            }

        sol_data = json.loads(out_json.read_text(encoding="utf-8"))
        return {
            "ok": True,
            "wall_sec": wall_sec,
            "error": None,
            "solution": sol_data,
        }


# Biến đổi ngược nghiệm sparrow về tọa độ mảnh gốc trên tấm vải [0, L] x [0, W] và kiểm tra bằng kiem_tra.py
def convert_and_validate(data: dict, k: int, sparrow_output: dict) -> dict:
    length_fabric = float(data.get("L", 6000.0))
    width_fabric = float(data.get("W", 1500.0))
    pieces = data["pieces"]
    placed_items = sparrow_output["solution"]["layout"]["placed_items"]
    strip_width = float(sparrow_output["solution"]["strip_width"])

    expected_total = sum(int(p["quantity"]) * k for p in pieces)
    if len(placed_items) != expected_total:
        return {
            "valid": False,
            "sets": 0,
            "util": 0.0,
            "strip_width": strip_width,
            "span_x": None,
            "span_y": None,
            "errors": [f"So manh dat ({len(placed_items)}) khac du kien ({expected_total})"],
            "result": None,
        }

    placed_by_idx: dict[int, list] = {i: [] for i in range(len(pieces))}
    min_x, max_x = float("inf"), float("-inf")
    min_y, max_y = float("inf"), float("-inf")

    for pl in placed_items:
        idx = int(pl["item_id"])
        tr = pl["transformation"]
        # Đảm bảo không có phép lật nào được áp dụng
        if tr.get("reflected", False):
            return {
                "valid": False,
                "sets": 0,
                "util": 0.0,
                "strip_width": strip_width,
                "span_x": None,
                "span_y": None,
                "errors": ["Phat hien phep lat manh bi cam"],
                "result": None,
            }
        ang = math.radians(float(tr["rotation"]))
        tx, ty = float(tr["translation"][0]), float(tr["translation"][1])
        c, s = math.cos(ang), math.sin(ang)
        piece = pieces[idx]

        if "radius" in piece:
            r = float(piece["radius"])
            min_x = min(min_x, tx - r)
            max_x = max(max_x, tx + r)
            min_y = min(min_y, ty - r)
            max_y = max(max_y, ty + r)
            placed_by_idx[idx].append([tx, ty])
        else:
            verts = [[x * c - y * s + tx, x * s + y * c + ty] for x, y in piece["vertices"]]
            for vx, vy in verts:
                if vx < min_x:
                    min_x = vx
                if vx > max_x:
                    max_x = vx
                if vy < min_y:
                    min_y = vy
                if vy > max_y:
                    max_y = vy
            placed_by_idx[idx].append(verts)

    span_x = max_x - min_x
    span_y = max_y - min_y

    # Tịnh tiến toàn bộ bố cục về góc (0, 0) để tận dụng tối đa mép vải hợp lệ
    dx = -min_x
    dy = -min_y
    placements = []
    for set_id in range(k):
        for idx, piece in enumerate(pieces):
            qty = int(piece["quantity"])
            if len(placed_by_idx[idx]) < qty:
                return {
                    "valid": False,
                    "sets": 0,
                    "util": 0.0,
                    "strip_width": strip_width,
                    "span_x": span_x,
                    "span_y": span_y,
                    "errors": [f"Thieu manh loai {piece['id']} cho bo {set_id}"],
                    "result": None,
                }
            for _ in range(qty):
                geom = placed_by_idx[idx].pop()
                if "radius" in piece:
                    placements.append({
                        "set_id": set_id,
                        "piece_id": piece["id"],
                        "center": [geom[0] + dx, geom[1] + dy],
                    })
                else:
                    placements.append({
                        "set_id": set_id,
                        "piece_id": piece["id"],
                        "vertices": [[vx + dx, vy + dy] for vx, vy in geom],
                    })

    result = {"placements": placements}
    # Gọi trực tiếp bộ kiểm tra chuẩn để xác thực không vượt mép, không va chạm, không biến dạng, đủ bộ
    val = validate_layout(data, result)
    fits_fabric = (span_x <= length_fabric + 1e-6) and (span_y <= width_fabric + 1e-6)
    return {
        "valid": bool(val["valid"]) and fits_fabric and (val["sets"] == k),
        "sets": int(val["sets"]) if val["valid"] else 0,
        "util": float(val["util"]) if val["valid"] else 0.0,
        "strip_width": strip_width,
        "span_x": span_x,
        "span_y": span_y,
        "errors": list(val["errors"]),
        "result": result,
    }


# Thử chạy một lần đầy đủ (chuyển đề -> chạy sparrow -> dịch ngược -> kiểm tra) cho một giá trị k
def evaluate_k(
    data: dict,
    k: int,
    sparrow_exe: Path,
    time_limit: int,
    gap: float,
    rotation_mode: str,
    seed: int,
    sparrow_workers: int,
    case_label: str,
) -> dict:
    if k <= 0:
        return {
            "k": k,
            "valid": False,
            "sets": 0,
            "util": 0.0,
            "wall_sec": 0.0,
            "strip_width": None,
            "span_x": None,
            "span_y": None,
            "errors": ["k <= 0"],
            "result": None,
        }
    inst = build_sparrow_instance(
        data=data,
        k=k,
        gap=gap,
        rotation_mode=rotation_mode,
        instance_name=f"{case_label}_k{k}_{rotation_mode}_s{seed}",
    )
    run_info = run_sparrow_once(
        sparrow_exe=sparrow_exe,
        instance=inst,
        time_limit=time_limit,
        seed=seed,
        sparrow_workers=sparrow_workers,
    )
    if not run_info["ok"]:
        return {
            "k": k,
            "valid": False,
            "sets": 0,
            "util": 0.0,
            "wall_sec": run_info["wall_sec"],
            "strip_width": None,
            "span_x": None,
            "span_y": None,
            "errors": [run_info["error"]],
            "result": None,
        }
    conv = convert_and_validate(data, k, run_info["solution"])
    return {
        "k": k,
        "valid": conv["valid"],
        "sets": conv["sets"],
        "util": conv["util"],
        "wall_sec": run_info["wall_sec"],
        "strip_width": conv["strip_width"],
        "span_x": conv["span_x"],
        "span_y": conv["span_y"],
        "errors": conv["errors"],
        "result": conv["result"],
    }


# Tìm số bộ k lớn nhất xếp vừa tấm vải bằng cách xuất phát từ k_start, dò lên/xuống và xác nhận biên trên
def search_max_k(
    data: dict,
    k_start: int,
    sparrow_exe: Path,
    time_limit: int,
    gap: float,
    rotation_mode: str,
    seed: int,
    confirm_seed: int | None,
    sparrow_workers: int,
    case_label: str,
) -> dict:
    length_fabric = float(data.get("L", 6000.0))
    width_fabric = float(data.get("W", 1500.0))
    set_area = compute_set_area(data)
    k_area_max = max(1, int((length_fabric * width_fabric) // set_area))
    k_curr = max(1, min(k_start, k_area_max))

    history = []
    best_eval = None
    total_wall = 0.0
    tested_k: dict[int, dict] = {}

    def _run_cached(k_val: int, run_seed: int) -> dict:
        nonlocal total_wall
        ev = evaluate_k(
            data=data,
            k=k_val,
            sparrow_exe=sparrow_exe,
            time_limit=time_limit,
            gap=gap,
            rotation_mode=rotation_mode,
            seed=run_seed,
            sparrow_workers=sparrow_workers,
            case_label=case_label,
        )
        total_wall += ev["wall_sec"]
        span_str = f"{ev['span_x']:.1f}" if ev["span_x"] is not None else "None"
        print(
            f"[{case_label}] mode={rotation_mode} k={k_val} seed={run_seed} -> "
            f"valid={ev['valid']} sets={ev['sets']} span_x={span_str} wall={ev['wall_sec']:.1f}s",
            flush=True,
        )
        history.append({
            "k": k_val,
            "seed": run_seed,
            "valid": ev["valid"],
            "sets": ev["sets"],
            "util": ev["util"],
            "wall_sec": round(ev["wall_sec"], 3),
            "span_x": round(ev["span_x"], 3) if ev["span_x"] is not None else None,
            "span_y": round(ev["span_y"], 3) if ev["span_y"] is not None else None,
            "errors": ev["errors"][:2],
        })
        if ev["valid"] and (k_val not in tested_k or not tested_k[k_val]["valid"]):
            tested_k[k_val] = ev
        elif k_val not in tested_k:
            tested_k[k_val] = ev
        return ev

    ev0 = _run_cached(k_curr, seed)
    if not ev0["valid"] and confirm_seed is not None and confirm_seed != seed:
        if ev0["span_x"] is not None and ev0["span_x"] <= length_fabric * 1.03:
            ev0_conf = _run_cached(k_curr, confirm_seed)
            if ev0_conf["valid"]:
                ev0 = ev0_conf

    if ev0["valid"]:
        best_eval = ev0
        # Nếu k khởi điểm đã hợp lệ, tăng dần k+1, k+2 đến khi chạm trần hoặc không còn xếp vừa
        k_next = k_curr + 1
        while k_next <= k_area_max:
            ev_next = _run_cached(k_next, seed)
            if ev_next["valid"]:
                best_eval = ev_next
                k_next += 1
            else:
                # Xác nhận lại ngưỡng k thất bại bằng một seed khác để tránh kết luận sớm do ngẫu nhiên
                if confirm_seed is not None and confirm_seed != seed:
                    ev_conf = _run_cached(k_next, confirm_seed)
                    if ev_conf["valid"]:
                        best_eval = ev_conf
                        k_next += 1
                        continue
                break
    else:
        # Nếu k khởi điểm chưa vừa, giảm dần k-1 cho tới khi tìm được mức khả thi đầu tiên
        k_prev = k_curr - 1
        while k_prev >= 1:
            ev_prev = _run_cached(k_prev, seed)
            if ev_prev["valid"]:
                best_eval = ev_prev
                break
            k_prev -= 1

    # Xác nhận lại kết quả tốt nhất nếu cần hoặc dùng luôn nghiệm hợp lệ vừa kiểm định
    return {
        "rotation_mode": rotation_mode,
        "time_limit_sec": time_limit,
        "gap_mm": gap,
        "k_start": k_start,
        "k_area_max": k_area_max,
        "best_sets": best_eval["sets"] if best_eval else 0,
        "best_util": best_eval["util"] if best_eval else 0.0,
        "best_valid": bool(best_eval["valid"]) if best_eval else False,
        "best_span_x": best_eval["span_x"] if best_eval else None,
        "best_span_y": best_eval["span_y"] if best_eval else None,
        "total_wall_sec": total_wall,
        "history": history,
        "best_result": best_eval["result"] if best_eval else None,
    }


# Đọc dữ liệu chuẩn của Rust default và Rust deep từ file log đánh giá để đối chiếu và lấy k khởi điểm
def load_rust_baselines(log_path: Path, filenames: list[str]) -> dict[str, dict]:
    target_names = set(filenames)
    refs: dict[str, dict] = {name: {} for name in filenames}
    if not log_path.is_file():
        return refs
    with open(log_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            stem = Path(row["file"]).stem
            if stem in target_names and row.get("arm") in ("default", "deep"):
                refs[stem][row["arm"]] = {
                    "sets": int(row["sets"]),
                    "util": float(row["util"]),
                    "sec": float(row["sec"]),
                    "valid": bool(row["valid"]),
                }
    return refs


# Chạy đầy đủ tìm kiếm k qua nhiều chế độ xoay cho một file bài toán để lấy cấu hình tốt nhất
def solve_one_file(
    file_stem: str,
    train_dir: Path,
    sparrow_exe: Path,
    rotation_modes: list[str],
    time_limit: int,
    gap: float,
    seed: int,
    confirm_seed: int | None,
    sparrow_workers: int,
    rust_ref: dict,
    out_layout_dir: Path | None,
) -> dict:
    in_path = train_dir / f"{file_stem}.json"
    data = json.loads(in_path.read_text(encoding="utf-8"))
    deep_sets = rust_ref.get("deep", {}).get("sets")
    set_area = compute_set_area(data)
    k_start = deep_sets if deep_sets else max(1, int(0.65 * 6000 * 1500 // set_area))

    mode_runs = []
    best_overall = None
    total_wall = 0.0
    for mode in rotation_modes:
        res = search_max_k(
            data=data,
            k_start=k_start,
            sparrow_exe=sparrow_exe,
            time_limit=time_limit,
            gap=gap,
            rotation_mode=mode,
            seed=seed,
            confirm_seed=confirm_seed,
            sparrow_workers=sparrow_workers,
            case_label=file_stem,
        )
        total_wall += res["total_wall_sec"]
        best_res_obj = res.pop("best_result")
        mode_runs.append(res)

        if res["best_valid"]:
            if best_overall is None or (res["best_sets"], -(res["best_span_x"] or 1e9)) > (
                best_overall["best_sets"],
                -(best_overall["best_span_x"] or 1e9),
            ):
                best_overall = {**res, "best_result": best_res_obj}

    saved_layout_path = None
    if out_layout_dir is not None and best_overall and best_overall["best_result"] is not None:
        out_layout_dir.mkdir(parents=True, exist_ok=True)
        layout_file = out_layout_dir / f"sparrow_{file_stem}.json"
        layout_file.write_text(json.dumps(best_overall["best_result"]), encoding="utf-8")
        saved_layout_path = str(layout_file)

    return {
        "file": file_stem,
        "set_area": set_area,
        "sparrow_sets": best_overall["best_sets"] if best_overall else 0,
        "sparrow_util": best_overall["best_util"] if best_overall else 0.0,
        "sparrow_valid": best_overall["best_valid"] if best_overall else False,
        "sparrow_best_mode": best_overall["rotation_mode"] if best_overall else None,
        "sparrow_span_x": best_overall["best_span_x"] if best_overall else None,
        "sparrow_span_y": best_overall["best_span_y"] if best_overall else None,
        "sparrow_wall_sec": total_wall,
        "layout_path": saved_layout_path,
        "rust_default": rust_ref.get("default"),
        "rust_deep": rust_ref.get("deep"),
        "mode_runs": mode_runs,
    }


# Xuất bảng báo cáo Markdown đối chiếu kết quả sparrow với Rust default và Rust deep
def write_markdown_report(summary: dict, md_path: Path) -> None:
    lines = [
        "# Sparrow Baseline vs Rust Search (5 Held-out Files)",
        "",
        f"- Sparrow commit: `{summary['sparrow_commit']}` | License: MIT",
        f"- Settings: `time_limit={summary['settings']['time_limit_sec']}s/run`, "
        f"`gap={summary['settings']['gap_mm']}mm`, "
        f"`rotation_modes={summary['settings']['rotation_modes']}`, "
        f"`sparrow_workers={summary['settings']['sparrow_workers']}`, "
        f"`parallel_files={summary['settings']['parallel_files']}`",
        "",
        "| File | Sparrow sets (util) | Rust default sets (util) | Rust deep sets (util) | Sparrow valid | Best rotation | Wall (s) |",
        "|---|---:|---:|---:|:---:|---|---:|",
    ]
    for r in summary["files"]:
        rd = r.get("rust_default") or {}
        rp = r.get("rust_deep") or {}
        sp_str = f"{r['sparrow_sets']} ({r['sparrow_util']*100:.2f}%)"
        rd_str = f"{rd.get('sets', '-')} ({rd.get('util', 0.0)*100:.2f}%)" if rd else "-"
        rp_str = f"{rp.get('sets', '-')} ({rp.get('util', 0.0)*100:.2f}%)" if rp else "-"
        lines.append(
            f"| `{r['file']}` | {sp_str} | {rd_str} | {rp_str} | "
            f"{'PASS' if r['sparrow_valid'] else 'FAIL'} | `{r['sparrow_best_mode']}` | {r['sparrow_wall_sec']:.1f} |"
        )
    lines.extend([
        "",
        "## Mean Utilization (5 files)",
        "",
        f"- Sparrow: **{summary['mean_util']['sparrow']*100:.2f}%**",
        f"- Rust deep: **{summary['mean_util']['rust_deep']*100:.2f}%**",
        f"- Rust default: **{summary['mean_util']['rust_default']*100:.2f}%**",
        f"- Total batch wall time: **{summary['batch_wall_sec']:.1f}s** "
        f"(sum of solver CPU-run wall times: **{summary['sum_file_wall_sec']:.1f}s**)",
        "",
    ])
    md_path.parent.mkdir(parents=True, exist_ok=True)
    md_path.write_text("\n".join(lines), encoding="utf-8")


# Điểm vào CLI hỗ trợ cả chạy lẻ 1 file lẫn chạy lô 5 file đối chiếu
def main() -> None:
    parser = argparse.ArgumentParser(description="Adapter chay sparrow cho bai toan cat vai 2D")
    parser.add_argument("--input", type=Path, help="File JSON dau vao neu chay don le")
    parser.add_argument("--out", type=Path, help="File JSON layout dau ra neu chay don le")
    parser.add_argument("--batch-5file", action="store_true", help="Chay lo 5 file held-out doi chieu voi Rust")
    parser.add_argument("--files", nargs="*", default=DEFAULT_FIVE_FILES, help="Danh sach ten file khong duoi .json")
    parser.add_argument("--train-dir", type=Path, default=DEFAULT_TRAIN_DIR)
    parser.add_argument("--rust-log", type=Path, default=DEFAULT_RUST_LOG)
    parser.add_argument("--sparrow-exe", type=Path, default=DEFAULT_SPARROW_EXE)
    parser.add_argument("--rotation-modes", nargs="+", default=["discrete4", "discrete8", "continuous"])
    parser.add_argument("--time-limit", type=int, default=90, help="Gioi han thoi gian moi lan chay sparrow (giay)")
    parser.add_argument("--gap", type=float, default=1.003, help="Khoang cach an toan giua hai manh (mm)")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--confirm-seed", type=int, default=123)
    parser.add_argument("--sparrow-workers", type=int, default=1, help="So luong worker ben trong moi process sparrow")
    parser.add_argument("--parallel-files", type=int, default=5, help="So file chay song song (tich parallel*workers <= 7)")
    parser.add_argument("--k-start", type=int, default=None, help="Gia tri k bat dau khi chay don le")
    parser.add_argument("--summary-json", type=Path, default=ROOT_DIR / "results" / "sparrow_5file.json")
    parser.add_argument("--summary-md", type=Path, default=ROOT_DIR / "results" / "sparrow_5file.md")
    parser.add_argument("--layout-dir", type=Path, default=ROOT_DIR / "results" / "sparrow_layouts")
    args = parser.parse_args()

    # Bảo vệ ngân sách phần cứng: tổng số luồng không vượt quá 7 trên máy 8 nhân vật lý
    effective_parallel = args.parallel_files if args.batch_5file else 1
    if effective_parallel * args.sparrow_workers > 7:
        raise ValueError(
            f"Tong luong ({effective_parallel} * {args.sparrow_workers}) vuot gioi han 7 luong"
        )

    if args.batch_5file:
        t_batch0 = time.perf_counter()
        refs = load_rust_baselines(args.rust_log, args.files)
        results = []
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.parallel_files) as pool:
            futs = [
                pool.submit(
                    solve_one_file,
                    stem,
                    args.train_dir,
                    args.sparrow_exe,
                    args.rotation_modes,
                    args.time_limit,
                    args.gap,
                    args.seed,
                    args.confirm_seed,
                    args.sparrow_workers,
                    refs.get(stem, {}),
                    args.layout_dir,
                )
                for stem in args.files
            ]
            for fut in futs:
                results.append(fut.result())

        # Giữ đúng thứ tự file như cấu hình ban đầu
        order = {name: i for i, name in enumerate(args.files)}
        results.sort(key=lambda r: order[r["file"]])
        batch_wall = time.perf_counter() - t_batch0

        sparrow_commit = subprocess.check_output(
            ["git", "-C", str(ROOT_DIR / "third_party" / "sparrow"), "rev-parse", "HEAD"],
            text=True,
        ).strip()

        mean_sp = sum(r["sparrow_util"] for r in results) / len(results)
        mean_rd = sum((r["rust_default"] or {}).get("util", 0.0) for r in results) / len(results)
        mean_rp = sum((r["rust_deep"] or {}).get("util", 0.0) for r in results) / len(results)

        summary = {
            "sparrow_commit": sparrow_commit,
            "settings": {
                "time_limit_sec": args.time_limit,
                "gap_mm": args.gap,
                "rotation_modes": args.rotation_modes,
                "seed": args.seed,
                "confirm_seed": args.confirm_seed,
                "sparrow_workers": args.sparrow_workers,
                "parallel_files": args.parallel_files,
            },
            "mean_util": {
                "sparrow": mean_sp,
                "rust_default": mean_rd,
                "rust_deep": mean_rp,
            },
            "batch_wall_sec": batch_wall,
            "sum_file_wall_sec": sum(r["sparrow_wall_sec"] for r in results),
            "files": results,
        }
        args.summary_json.parent.mkdir(parents=True, exist_ok=True)
        args.summary_json.write_text(json.dumps(summary, indent=2), encoding="utf-8")
        write_markdown_report(summary, args.summary_md)
        print(f"Da luu: {args.summary_json} va {args.summary_md}")
        print(
            f"Mean util: sparrow={mean_sp*100:.2f}% | "
            f"rust_deep={mean_rp*100:.2f}% | rust_default={mean_rd*100:.2f}%"
        )
        return

    if not args.input:
        parser.error("Can truyen --input hoac --batch-5file")

    data = json.loads(args.input.read_text(encoding="utf-8"))
    set_area = compute_set_area(data)
    k_start = args.k_start or max(1, int(0.65 * 6000 * 1500 // set_area))

    best = None
    for mode in args.rotation_modes:
        res = search_max_k(
            data=data,
            k_start=k_start,
            sparrow_exe=args.sparrow_exe,
            time_limit=args.time_limit,
            gap=args.gap,
            rotation_mode=mode,
            seed=args.seed,
            confirm_seed=args.confirm_seed,
            sparrow_workers=args.sparrow_workers,
            case_label=args.input.stem,
        )
        if res["best_valid"] and (best is None or res["best_sets"] > best["best_sets"]):
            best = res

    if best and best["best_result"] and args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(best["best_result"]), encoding="utf-8")
    print(json.dumps({k: v for k, v in (best or {}).items() if k != "best_result"}, indent=2))


if __name__ == "__main__":
    main()
