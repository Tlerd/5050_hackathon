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

## Các bước

1. Tạo Postgres (Marketplace, ví dụ Neon). Lấy `DATABASE_URL`.
2. Nạp dữ liệu: `DATABASE_URL=... python database/load_dataset.py` (thử khô: `--dry-run`).
3. Dựng binary Rust Linux (WSL hoặc CI): `cargo build --release` ở nhánh `rust-core` và `rust-sparrow-hybrid`.
4. `python backend/scripts_prepare_vendor.py --rust-bin <rust-core bin> --hybrid-bin <hybrid bin>`.
5. Project backend: root `backend/`, biến môi trường theo `backend/.env.example` (`DATABASE_URL`, `DEMO_RUN_MODE=sync`, `DEMO_MAX_TIME_LIMIT`, `DEMO_ALLOWED_ORIGIN`). Cấu hình dùng `config/demo.vercel.json`.
6. Project frontend: root `frontend/`, sửa `frontend/config.js` `apiBase` thành URL backend.

Không có khóa thật trong code. Mọi bí mật nằm trong biến môi trường. `.env` đã nằm trong `.gitignore`.

## Đã kiểm tra / chưa kiểm tra

- Đã chạy local: server async với 1000 file; `index.app` (WSGI) chế độ sync trả kết quả hợp lệ (Rust thường, set_000005: 20 bộ, 76,25%, 0,115 s); trang web tải được, không lỗi console.
- Chưa chạy: kết nối Postgres thật, deploy Vercel, binary Linux, function Node cho TypeScript.
