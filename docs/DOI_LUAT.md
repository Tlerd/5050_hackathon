# Đổi luật trong 1–2 giờ (mở rộng bí mật ở chung kết)

Mọi luật đều là tham số tùy chọn. Không đặt thì chạy đúng luật v4 (kết quả không đổi).

| Luật | Trường JSON đề | Biến môi trường | Mặc định |
|---|---|---|---|
| Khoảng hở tối thiểu (mm) | `"gap": 2` | `XEP_GAP=2` | 1 |
| Kích thước vải | `"L": 6000, "W": 1500` | không | 6000 × 1500 |
| Góc xoay cho phép (độ) | `"allowed_angles": [0,180]` | `XEP_ANGLES=0,180` | xoay tự do |
| Chiều sợi vải (grain) | dùng `allowed_angles` | cùng trên | không có |

Thứ tự ưu tiên: biến môi trường, rồi trường JSON, rồi mặc định.
Chiều sợi vải là giới hạn góc xoay. Ví dụ chỉ cho tịnh tiến và lật 180°: `[0,180]`.

## Các bước (khoảng 10 phút)

1. Nếu đề đổi luật, ghi luật vào env hoặc vào JSON đề.
2. Chạy bộ giải: `XEP_GAP=2 python tools/giai_v4.py de.json kq.json`
3. Kiểm tra với cùng luật: `python python/kiem_tra.py de.json kq.json 2 0,180`
   (đối số 3 là gap, đối số 4 là danh sách góc; bỏ qua nếu không đổi).
4. Nếu kiểm tra in `Hop le: True`, nộp `kq.json`.

Rust trực tiếp: `xep_rust de.json kq.json --gap 2 --angles 0,180 --config results/v4_config.json`.

## Hoạt động bên trong

- `gap`: mọi khoảng hở nội bộ của Rust (đặt chỗ, kiểm tra, đuôi, restart, portfolio, Sparrow) dịch đúng `gap − 1`. Biên an toàn nhỏ (0.001–0.003) giữ nguyên.
- `allowed_angles`: chỉ tạo các biến thể xoay trong danh sách. Sparrow tắt bước tinh chỉnh góc tự do.
- Bộ giải lattice chỉ biết luật v4. Khi luật khác mặc định, `giai_v4.py` tắt lattice.
- Cận trên số bộ (`pigeonhole_ub`, `area_ub`) nhận `gap` mới. Cận vẫn đúng khi hạn chế góc.

## Chưa tham số hóa

- `python/xep_hinh.py`, `tools/lattice_v2.py`, `tools/ghep_cap.py` (đường cũ, không nằm trong v4 mặc định).
- Luật mới khác dạng này (ví dụ cấm lật, hai tấm vải, khoảng hở theo cặp loại) cần sửa Rust.

## Kiểm chứng

- Mặc định, 85 s, 4 file giữ nhãn: set_000005 → 21, 015 → 10, 040 → 7, 047 → 9 (hợp lệ, bằng kết quả cũ).
- `XEP_GAP=2` trên set_000005, giới hạn 40 s: 21 bộ, hợp lệ ở 2 mm. Tổng 24 s từ lệnh đến JSON hợp lệ. Kết quả mặc định bị bắt lỗi ở 2 mm (`cach 1.0759 mm`).
- `XEP_GAP=4` trên set_000047: 9 bộ, hợp lệ ở 4 mm.
- `XEP_ANGLES=0,90,180,270` trên set_000005: 21 bộ, mọi mảnh đúng góc. Bộ kiểm tra báo lỗi nếu bộ xoay tự do bị chấm với góc hạn chế.
- Số bộ không giảm ở các file này vì còn dư vải. File dày hơn sẽ mất bộ khi gap tăng.
