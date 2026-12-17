# glob để quét danh sách file đề, json để đọc ghi dữ liệu, math và random để tính diện tích và lấy mẫu cố định seed
import glob, json, math, random
# Path giúp chuẩn hóa đường dẫn tương đối từ gốc dự án để dùng thống nhất trên mọi máy
from pathlib import Path
# numpy dùng để tính các ngưỡng phân vị tam phân vị cho hai đặc trưng phân tầng
import numpy as np
# Polygon của Shapely tính chính xác diện tích các mảnh đa giác không tự cắt
from shapely.geometry import Polygon

# Thư mục gốc dự án để lưu đường dẫn tương đối vào file chia mẫu
ROOT = Path(__file__).resolve().parent.parent


def _tinh_dac_trung(path):
    # Đọc đề và tính số mảnh cùng tổng diện tích một bộ để phân tầng bài toán
    with open(path, encoding="utf-8") as f:
        de = json.load(f)
    so_manh = sum(p["quantity"] for p in de["pieces"])
    tong_dien_tich = sum(
        (math.pi * p["radius"] ** 2 if "radius" in p else Polygon(p["vertices"]).area) * p["quantity"]
        for p in de["pieces"]
    )
    # Trả về số lượng mảnh và tổng diện tích đã làm tròn nhẹ cho dễ theo dõi
    return int(so_manh), float(tong_dien_tich)


def _gan_nhom_tertile(values):
    # Tính hai ngưỡng 1/3 và 2/3 để chia dữ liệu thành 3 nhóm độ lớn đều nhau
    q1, q2 = np.quantile(values, [1.0 / 3.0, 2.0 / 3.0]).tolist()
    nhom = []
    for v in values:
        # Gán chỉ số 0, 1, 2 dựa trên hai ngưỡng phân vị
        if v <= q1:
            nhom.append(0)
        elif v <= q2:
            nhom.append(1)
        else:
            nhom.append(2)
    return nhom, [float(q1), float(q2)]


def _phan_bo_theo_tang(tang_items, tong_can):
    # Phân bổ số mẫu cần lấy cho từng tầng theo tỷ lệ kích thước tầng bằng phương pháp phần dư lớn nhất
    tong_co = sum(len(v) for v in tang_items.values())
    # Nếu số mẫu yêu cầu vượt quá tổng hiện có thì lấy toàn bộ
    if tong_can >= tong_co:
        return {k: len(v) for k, v in tang_items.items()}
    muc_tieu = {k: tong_can * len(v) / tong_co for k, v in tang_items.items()}
    # Lấy phần nguyên trước và chặn không vượt quá số file còn lại trong tầng
    phan_bo = {k: min(len(tang_items[k]), int(math.floor(muc_tieu[k]))) for k in tang_items}
    con_thieu = tong_can - sum(phan_bo.values())
    # Chia phần còn thiếu cho các tầng có phần dư thập phân lớn nhất
    thu_tu = sorted(
        tang_items.keys(),
        key=lambda k: (muc_tieu[k] - phan_bo[k], len(tang_items[k]) - phan_bo[k], k),
        reverse=True,
    )
    for k in thu_tu:
        if con_thieu == 0:
            break
        if phan_bo[k] < len(tang_items[k]):
            phan_bo[k] += 1
            con_thieu -= 1
    return phan_bo


def main():
    # Quét toàn bộ 1000 file huấn luyện theo thứ tự tên file cố định
    files = sorted((ROOT / "ITHackathon" / "train").glob("set_*.json"))
    if not files:
        raise FileNotFoundError("Khong tim thay file set_*.json trong ITHackathon/train")

    # Tính cặp đặc trưng (số mảnh, tổng diện tích bộ) cho từng file bằng Shapely
    thong_tin = []
    for p in files:
        rel = p.relative_to(ROOT).as_posix()
        so_manh, dien_tich = _tinh_dac_trung(p)
        thong_tin.append((rel, so_manh, dien_tich))

    # Phân tầng 3x3 = 9 nhóm theo số mảnh và tổng diện tích
    pc_bins, pc_cuts = _gan_nhom_tertile([x[1] for x in thong_tin])
    area_bins, area_cuts = _gan_nhom_tertile([x[2] for x in thong_tin])

    # Gom danh sách file theo từng tầng và lưu metadata chi tiết
    meta_files = {}
    theo_tang = {}
    for (rel, pc, area), pb, ab in zip(thong_tin, pc_bins, area_bins):
        tang = f"s{pb}_{ab}"
        meta_files[rel] = {
            "piece_count": pc,
            "total_set_area": area,
            "stratum": tang,
        }
        theo_tang.setdefault(tang, []).append(rel)

    # Dùng seed cố định 42 để xáo trộn mỗi tầng trước khi tách tập kiểm định và tập tuning
    rng = random.Random(42)
    for tang in sorted(theo_tang.keys()):
        rng.shuffle(theo_tang[tang])

    # Tách 200 file held-out phân tầng và khóa riêng cho đánh giá cuối cùng
    alloc_ho = _phan_bo_theo_tang(theo_tang, 200)
    held_out = []
    con_lai = {}
    for tang in sorted(theo_tang.keys()):
        n_ho = alloc_ho[tang]
        held_out.extend(theo_tang[tang][:n_ho])
        con_lai[tang] = list(theo_tang[tang][n_ho:])

    # Lấy mẫu lồng nhau Rung 1 (20) ⊂ Rung 2 (60) ⊂ Rung 3 (180) trên phần 800 file tuning
    rung1, rung2, rung3 = [], [], []
    # Chọn 20 file cho Rung 1 trước để đảm bảo tính lồng nhau tuyệt đối giữa các vòng
    alloc_r1 = _phan_bo_theo_tang(con_lai, 20)
    sau_r1 = {}
    for tang in sorted(con_lai.keys()):
        n1 = alloc_r1[tang]
        rung1.extend(con_lai[tang][:n1])
        sau_r1[tang] = list(con_lai[tang][n1:])

    # Chọn thêm 40 file từ phần còn lại để tạo Rung 2 đủ 60 file phân tầng
    alloc_r2_them = _phan_bo_theo_tang(sau_r1, 40)
    rung2.extend(rung1)
    sau_r2 = {}
    for tang in sorted(sau_r1.keys()):
        n2 = alloc_r2_them[tang]
        rung2.extend(sau_r1[tang][:n2])
        sau_r2[tang] = list(sau_r1[tang][n2:])

    # Chọn thêm 120 file từ phần còn lại để tạo Rung 3 đủ 180 file phân tầng
    alloc_r3_them = _phan_bo_theo_tang(sau_r2, 120)
    rung3.extend(rung2)
    for tang in sorted(sau_r2.keys()):
        n3 = alloc_r3_them[tang]
        rung3.extend(sau_r2[tang][:n3])

    # Tập tuning đầy đủ 800 file để kiểm tra tính bất giao với held_out
    tuning_pool = [rel for tang in sorted(con_lai.keys()) for rel in con_lai[tang]]

    # Kiểm tra chéo các ràng buộc tách tập trước khi lưu xuống đĩa
    assert len(held_out) == 200 and len(tuning_pool) == 800
    assert set(held_out).isdisjoint(set(tuning_pool))
    assert len(rung1) == 20 and len(rung2) == 60 and len(rung3) == 180
    assert set(rung1).issubset(set(rung2)) and set(rung2).issubset(set(rung3))

    # Thống kê số lượng file mỗi tầng trong từng tập con để dễ kiểm tra cân bằng
    def _dem_tang(ds):
        dem = {f"s{i}_{j}": 0 for i in range(3) for j in range(3)}
        for r in ds:
            dem[meta_files[r]["stratum"]] += 1
        return dem

    ket_qua = {
        "seed": 42,
        "cutoffs": {"piece_count": pc_cuts, "total_set_area": area_cuts},
        "held_out": sorted(held_out),
        "tuning_pool": sorted(tuning_pool),
        "rung1": rung1,
        "rung2": rung2,
        "rung3": rung3,
        "strata_counts": {
            "all": _dem_tang(list(meta_files.keys())),
            "held_out": _dem_tang(held_out),
            "rung1": _dem_tang(rung1),
            "rung2": _dem_tang(rung2),
            "rung3": _dem_tang(rung3),
        },
        "files": meta_files,
    }

    # Tạo thư mục splits nếu chưa có và ghi file JSON chia mẫu
    out_path = ROOT / "splits" / "split_seed42.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(ket_qua, f, indent=2)
    print(f"Da ghi {out_path} | all={len(meta_files)} held_out={len(held_out)} r1={len(rung1)} r2={len(rung2)} r3={len(rung3)}")
    print("Strata all:", ket_qua["strata_counts"]["all"])
    print("Strata held_out:", ket_qua["strata_counts"]["held_out"])
    print("Strata rung1:", ket_qua["strata_counts"]["rung1"])


if __name__ == "__main__":
    main()
