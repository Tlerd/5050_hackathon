# Triển khai lên Vercel (chưa deploy, chưa push)

Ba phần tách riêng:

| Thư mục | Vai trò | Chạy ở đâu |
|---|---|---|
| `database/` | Bảng `datasets` (1000 file đề) + script nạp | Postgres (Neon/Supabase qua Vercel Marketplace) |
| `backend/` | Thuật toán: gọi CLI thật, kiểm bằng `kiem_tra.py` | Vercel Function Python (`backend/api/index.py`) |
| `frontend/` | Giao diện tĩnh | Vercel static project |

## Kết quả kiểm tài liệu Vercel (tìm bằng công cụ docs Vercel)

- Thời gian tối đa của function đặt được bằng `maxDuration` trong `vercel.json` (ví dụ trong docs: 30, 60, 500, 1800 giây). Trần chính xác theo từng gói (Hobby/Pro) tôi **chưa đọc được** từ kết quả tìm kiếm. Vào Project Settings, Functions để xem trần của gói bạn. Chế độ deep cần khoảng 82 giây + khởi động, nên đặt `maxDuration` ≥ 100 và `DEMO_MAX_TIME_LIMIT` nhỏ hơn trần đó.
- Giới hạn gói function: 250 MB chưa nén (Node/Rust), 500 MB (Python). Binary Rust và shapely nhỏ hơn nhiều.
- Rust: Vercel có runtime Rust (viết handler bằng `vercel_runtime`). Ở đây ta không viết lại handler. Ta chạy binary CLI Linux dựng sẵn bằng `subprocess` từ function Python. **Chưa thử trên Vercel.**
- Node: runtime Python **không có `node`**. Ba chế độ TypeScript cần một function Node riêng. **Chưa làm.**
- Database: Vercel Marketplace có Neon, Supabase, Upstash (Redis). Dùng Postgres (Neon) cho bảng `datasets`. Blob không cần.
- Function không giữ bộ nhớ giữa các lần gọi, nên không có hàng đợi trong RAM. Bản Vercel chạy **đồng bộ**: một request `POST /api/runs` chạy xong rồi trả kết quả. Không hủy được giữa chừng.

## Chế độ nào chạy được

| Chế độ | Trên Vercel | Ghi chú |
|---|---|---|
| Python thường | Có (cần shapely cho judge) | Khoảng 10 giây trên file mẫu, dài hơn với file khó |
| Rust thường | Có | Dưới 1 giây |
| Rust deep, deep+Sparrow | Có nếu `maxDuration` ≥ 100 | ~82 giây mỗi file. Dùng preset 10/30 giây khi trần thấp |
| TypeScript (3 chế độ) | Chưa | Cần function Node riêng, hoặc chạy backend ở máy khác |

Nếu gói không cho `maxDuration` đủ lớn, thay thế: (1) giới hạn thời gian deep xuống 10–30 giây (kết quả thấp hơn một chút), hoặc (2) đặt backend trên máy chạy lâu (VM, container) và để Vercel chỉ host frontend, trỏ `frontend/config.js` `apiBase` tới backend đó, đặt `DEMO_ALLOWED_ORIGIN`.

## Cách chạy trên Vercel (một project, đã thử trên gói Hobby)

- `vercel.json` ở gốc repo: site tĩnh lấy từ `frontend/`, một function Python `api/index.py` với `maxDuration` 120 giây (Hobby nhận 120, đã chạy thật 82 giây).
- Function chạy mọi chế độ: Python, Rust (binary Linux trong `backend/vendor/`), TypeScript (`dist` trong `backend/vendor/ts`, chạy bằng Node từ gói PyPI `nodejs-wheel-binaries`). Chấm bằng `kiem_tra.py`.
- Không dùng thêm function Node: trộn Node và Python trong một project làm bước build Python lỗi (`.venv/lib does not exist`).
- Dữ liệu: có `DATABASE_URL` (hoặc `POSTGRES_URL`) thì đọc Postgres. Bảng rỗng thì function tự tạo bảng và nạp 1000 file đi kèm ở request đầu tiên. Không có biến thì đọc `ITHackathon/train/`.
- Vercel đánh dấu chuỗi kết nối Neon là "sensitive", nên `vercel env pull` không lấy được. Vì vậy `database/load_dataset.py` chỉ chạy được khi bạn tự có chuỗi kết nối.
- Dựng lại binary: `backend/build_vendor.sh` (WSL/Linux).

## Đã kiểm tra trên Vercel (preview, set_000005)
Python thường 20 bộ 8,3 s; Rust thường 20 bộ 0,13 s; TS thường 20 bộ 0,29 s; Rust deep 20 bộ; Rust deep+Sparrow 21 bộ; TS deep+Sparrow 21 bộ (30 s). Chạy đủ 82 giây: TS deep+Sparrow set_000749, 34 bộ 79,63%, hợp lệ. Postgres: `dataset_source` = `postgres`, 1000 file.

Repo nối Vercel: Tlerd/5050_hackathon (fork của Rewolft/5050_hackathon). Nhánh web-demo tạo bản preview.

## Chẩn đoán: vì sao web không online (2026-12-19, chỉ đọc, chưa đổi cài đặt)
- Nhánh production của project `hackathon2026-web` là `main`. `main` chưa có `vercel.json`, `frontend/`, `api/`, nên push vào `main` không dựng ra web.
- Bản production đang chạy (`hackathon2026-web.vercel.app`) là bản dựng từ `web-demo` ở commit `65cfbbf`. Bản này có lỗi định tuyến: `/` trả `{"error":"không có đường dẫn"}` (404). Commit `afed4dd` đã sửa, nhưng chưa được promote lên production.
- Các bản preview của `web-demo-json` ở trạng thái Ready, nhưng Vercel Authentication (`ssoProtection: all_except_custom_domains`) chuyển mọi truy cập về trang đăng nhập (HTTP 302).
- Các nhánh không có `vercel.json` (ví dụ `mix-styles`, `fast-search-sparrow`) báo Error "Resource provisioning failed", vì Vercel tự nhận là project Python.
- Cách sửa (cần người dùng đồng ý): merge nhánh web vào `main` (hoặc đổi production branch), rồi tắt Vercel Authentication cho Production hoặc dùng tên miền riêng. Chế độ `v4` cần binary Rust Linux trong `backend/vendor/` và chưa nằm trong `demo.vercel.json`.
