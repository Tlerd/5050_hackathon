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

## Cách chạy trên Vercel (một project, build thẳng từ git)

- `vercel.json` ở gốc repo: site tĩnh lấy từ `frontend/`, hai function: `api/index.py` (Python: cấu hình, dataset, chạy Python và Rust, chấm bằng `kiem_tra.py`) và `api/ts-run.mjs` (Node: chạy 3 chế độ TypeScript). Trình duyệt gọi `/api/ts-run` rồi `/api/validate`.
- `maxDuration` = 120 giây cho cả hai function. Nếu gói không cho, build báo lỗi: hạ số này và `time_limits.max` trong `backend/config/demo.vercel.json`.
- Binary Rust Linux và `dist` TypeScript nằm trong `backend/vendor/` (đã commit, ~2,3 MB). Dựng lại bằng `backend/build_vendor.sh`.
- Dữ liệu: có `DATABASE_URL` thì đọc Postgres. Không có thì đọc `ITHackathon/train/` đi kèm function (14 MB).
- Nạp 1000 file vào Postgres: `DATABASE_URL=... python database/load_dataset.py`.
- Biến môi trường (xem `backend/.env.example`): `DATABASE_URL` (Neon tự thêm), `DEMO_MAX_TIME_LIMIT` (tuỳ chọn).

## Chưa kiểm tra
- Kết nối Postgres thật. Chạy thật trên Vercel: xem báo cáo cuối phiên.
