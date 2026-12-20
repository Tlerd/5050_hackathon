# Tập chạy ngày thi (27/12) — kết quả diễn tập ngày 20/12

Máy diễn tập: Windows 11, 16 nhân, Python 3.14.5, shapely 2.2.0, rustc 1.100.0. Bản: main `7e38c36`.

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
