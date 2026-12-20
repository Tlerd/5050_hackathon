# Tờ lệnh nhanh (một trang)

Chạy từ gốc repo, trong PowerShell hoặc Git Bash. `de.json` là file đề, `kq.json` là kết quả.

## A. Web demo bằng một file exe (không cài gì, không cần mạng)

1. Chép `BanCat.exe` vào máy. Bấm đúp.
2. Cửa sổ đen hiện địa chỉ, ví dụ `http://127.0.0.1:8766/`. Trình duyệt tự mở.
3. Chọn đề, bấm **Chạy**. Có 3 tab: **Một file**, **Hai set**, **BTC**.
4. Tắt: đóng cửa sổ đen (hoặc Ctrl+C).

Ghi chú: lần mở đầu mất vài giây để giải nén. Cổng 8765 bận thì exe tự chọn cổng kế tiếp.
Ngôn ngữ TypeScript chỉ hiện khi máy có Node. Python và Rust luôn dùng được.

Tự dựng exe (cần mạng một lần): `pip install pyinstaller shapely numpy` rồi `python exe/build_exe.py`. Kết quả: `dist/BanCat.exe`.

## B. Web demo từ mã nguồn

    python backend/server/demo_server.py
    # mở http://127.0.0.1:8765/

## C. Giải một đề, không cần mạng

    python tools/cai_offline.py ../offline_pack --build
    python tools/chay_offline.py tools/giai_v4.py de.json kq.json
    python tools/rung_nhe.py de.json kq.json kq_rung.json
    python python/kiem_tra.py de.json kq_rung.json

Phải thấy `Hop le: True`. Mỗi file dưới 2 phút. Giới hạn 7 nhân: `set XEP_SEP_THREADS=3` (PowerShell: `$env:XEP_SEP_THREADS=3`).

## D. Tạo gói không mạng (khi còn mạng, một lần)

    python tools/tao_goi_offline.py ../offline_pack

## E. Kiểm trên trang BTC (cần mạng, không bấm "Nộp")

    python tools/kiem_btc.py de.json kq_rung.json

## Chỗ dễ hỏng

- `XEP_BIN` phải là đường dẫn tuyệt đối.
- Máy khác phiên bản Python thì tạo lại gói wheel.
- Chi tiết: `docs/DIEU_TAP_CHUNG_KET.md`.
