# Tập chạy ngày thi (27/12) — kết quả diễn tập ngày 20/12

Máy diễn tập: tên máy DucAnh (máy phát triển của nhóm, chưa chắc là máy mang đi thi), Windows 11 Home 10.0.26300, 16 nhân logic, Python 3.14.5, shapely 2.2.0, rustc 1.100.0. Bản: main `7e38c36`.

## Quy trình đã chạy

1. Clone sạch: `git clone https://github.com/Tlerd/5050_hackathon.git` (9 s).
2. Build: `cargo build --release --manifest-path rust/Cargo.toml` (9 s, có mạng và cache crate).
3. Chạy không mạng: `python tools/chay_offline.py tools/giai_v4.py de.json kq.json`
4. Kiểm tra: `python python/kiem_tra.py de.json kq.json` (luật 1 mm, mặc định).

## Kết quả (gap 1 mm, 85 s, không mạng)

| File | Bộ | Hợp lệ | Thời gian |
|---|---|---|---|
| set_000005 | 21 | có | 24,6 s |
| set_000311 | 25 | có | 60,5 s |
| set_000805 | 26 | có | 48,5 s |

Bản dựng sẵn `backend/vendor/v4/xep_rust.exe` cho cùng 21 bộ trên set_000005 (30 s, 18,8 s thực tế, hợp lệ).

## Chỗ hỏng và cách tránh

- **Build cần mạng lần đầu.** Thử `cargo build --offline` với thư mục cargo rỗng: lỗi. Máy thi không có cache crate sẽ không build được.
  Cách tránh: mang theo `rust/target/release/xep_rust.exe` đã build, hoặc dùng `backend/vendor/v4/xep_rust.exe`. Chạy với `XEP_BIN=<đường dẫn tuyệt đối>`. Đường dẫn tương đối làm `giai_v4.py` lỗi `FileNotFoundError`.
  Việc nên làm trước 26/12: chạy `cargo vendor` hoặc chép `~/.cargo/registry` sang máy thi.
- **Số luồng.** Mặc định Sparrow dùng min(nhân/2, 4) luồng. Máy 16 nhân dùng 4 luồng. Giới hạn của đề: tối đa 7 nhân. Đặt `XEP_SEP_THREADS=3` nếu muốn chắc chắn.
- **Python.** Cần `shapely`. `pip install shapely` cần mạng. Cài sẵn trước khi tắt mạng.
- **Thời gian.** Giới hạn 85 s cộng 3 s biên an toàn, dưới 2 phút mỗi file. Cả ba file chạy xong trong 61 s.
- **Chưa làm:** kiểm tra JSON trên trang BTC (it-hackathon-2026.vercel.app) cần mạng và tải lên tay. Chưa chạy trên máy thi thật.
- **Chặn mạng thật.** Chưa tắt card mạng. `tools/chay_offline.py` chỉ chặn ở mức Python. Hãy tắt Wi-Fi một lần trong buổi tập thật.

## Gói chạy không mạng (đã thử lại từ clone sạch, 20/12)

Tạo gói một lần, khi còn mạng: `python tools/tao_goi_offline.py ../offline_pack`
Gói gồm `vendor/` (9,4 MB, crate Rust), `wheels/` (14 MB, numpy và shapely 2.2.0 cho Python 3.14 Windows x64) và `xep_rust.exe`.

Trên máy đích, từ gốc repo, không cần mạng:

1. `python tools/cai_offline.py ../offline_pack --build`
   - cài numpy và shapely bằng `pip --no-index`
   - ghi `.cargo/config.toml` ở gốc repo, trỏ tới `vendor/`
   - build bằng `cargo build --release --offline`
   - bỏ `--build` nếu chỉ muốn chép `xep_rust.exe` dựng sẵn
2. `python tools/chay_offline.py tools/giai_v4.py de.json kq.json`
3. `python python/kiem_tra.py de.json kq.json`

Đã thử: venv mới, thư mục cargo rỗng, `--offline`. Build thành công trong 9 s. set_000005 cho 21 bộ, hợp lệ.
Chú ý: cargo chỉ đọc `.cargo/config.toml` từ thư mục đang chạy trở lên. Vì vậy file cấu hình nằm ở gốc repo, không nằm trong `rust/`.
Gói wheel đúng cho Python 3.14. Máy đích có phiên bản Python khác thì tạo lại gói trên máy cùng phiên bản.

`XEP_BIN` tương đối đã được sửa: `giai_v4.py` tự đổi thành đường dẫn tuyệt đối.

## Kiểm tra trên trang BTC (it-hackathon-2026.vercel.app)

Công cụ: `python tools/kiem_btc.py de.json kq.json [url] [--detail]` (cần mạng, playwright). Công cụ không bấm "Nộp".
Đã chạy với 5 đề mẫu của trang, kết quả v4 30 s, mỗi đề hợp lệ theo `kiem_tra.py` (27, 2, 14, 4, 3 bộ):

| Đề mẫu | Vi phạm trên trang | Với gap 1,5 mm |
|---|---|---|
| set_0000 | 0 | không chạy |
| set_0001 | 3 | 1 |
| set_0002 | 1 | 0 |
| set_0003 | 1 | 0 |
| set_0004 | 0 | không chạy |

### Nguyên nhân (đã tìm ra, 20/12)

Trang báo sai ("false positive"). Khoảng cách thật giữa các cặp bị báo là 1,006–1,045 mm (shapely).
Lỗi nằm trong hàm giao đoạn thẳng `un` của trang (đa giác không nguyên đi qua hàm float `ln`):

- Hai cạnh song song gần tuyệt đối (|tích có hướng| ≤ 1e-12) bị coi là "cắt nhau" nếu hộp bao của chúng chồng nhau.
- Hộp bao của một cạnh chéo là hình chữ nhật lớn. Hai cạnh chéo song song cách nhau 1 mm vẫn chồng hộp bao.
- Điều kiện này xảy ra khi hai mảnh cùng loại có cùng góc xoay (ví dụ hai mảnh `I` ở hai bộ khác nhau, cùng xoay).

Bằng chứng: `tools/btc_clone.py` chép lại hàm của trang bằng Python. Nó cho đúng số cặp lỗi của trang ở 4 trong 5 đề (set_0001: 3, set_0003: 1, set_0000 và set_0004: 0). Ở set_0002 trang báo 1, bản chép báo 0. Cặp đó có tích có hướng 7e-12, sát ngưỡng 1e-12, nên khác biệt làm tròn giữa Python và JavaScript đủ để đổi kết quả.
Cặp bị báo là cặp cùng loại: R–G (gần), O–O (1,0059 mm), B–B (1,0355 mm), I–I (1,0408 mm).

Cách tránh: `tools/rung_nhe.py de.json kq.json kq_rung.json` xoay mỗi mảnh một góc rất nhỏ, riêng cho từng mảnh (1e-5 đến 2e-5 độ, rải theo tỉ lệ vàng) quanh trọng tâm. Hai mảnh cùng loại không bao giờ có cùng góc, nên cạnh không còn song song. Công cụ cũng đẩy mảnh sát mép vào trong 1e-4 mm, vì trang dựng lại mảnh từ `rotation`, `x`, `y` và có thể đẩy mảnh nằm đúng mép ra ngoài khung. (Bản cũ dùng góc theo `k % 6`: hai mảnh cùng loại cách nhau 12 hoặc 24 vị trí vẫn cùng góc, và còn báo nhầm.) Sau bước này cả set_0001, set_0002, set_0003 có 0 vi phạm trên trang, và `kiem_tra.py` vẫn báo hợp lệ (2, 14, 4 bộ).
Chưa biết bộ chấm thật có lỗi này không. Nếu chấm bằng đúng mã của trang, nên chạy `rung_nhe.py` trước khi nộp. Bước này không làm hỏng bộ chấm chính xác.
Việc còn lại: hỏi BTC bộ chấm thật dùng mã nào. Gap 1,5 mm không đủ để tránh lỗi (set_0001 vẫn 1 vi phạm).

Hai phát hiện khác khi đọc mã nguồn của trang:

- Nút "Nạp bố trí" chỉ đọc `vertices` khi mảnh xoay đúng 0, 90, 180, 270 độ. Với góc khác, trang cần các trường `rotation`, `x`, `y` (xoay quanh trọng tâm, `x` và `y` là góc trên-trái của hình tròn bao). `tools/kiem_btc.py` tự thêm ba trường này vào bản sao của kết quả.
- Trang xuất `piece_id` dạng `A1`, `A2` (mã loại cộng số thứ tự). `kiem_tra.py` dùng mã loại (`A`). Cần hỏi BTC định dạng nào được chấm.
- Nút "Nộp" của trang bị chặn trong phiên tự động (gửi bài lên máy của BTC). Tôi không bấm nút này. Người dùng tự bấm nếu muốn.

## Tắt Wi-Fi thật (người dùng tự làm)

Phiên tự động không tắt mạng thật vì sẽ mất kết nối. Người dùng tự làm một lần trong buổi tập: tắt Wi-Fi, chạy bước 2 và 3 ở mục "Gói chạy không mạng", rồi bật lại.
