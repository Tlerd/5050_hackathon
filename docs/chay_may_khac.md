# Chạy bộ giải v4 trên máy khác

Bộ giải v4 chạy hai thuật toán cùng lúc và giữ kết quả hợp lệ có nhiều bộ hơn:

- **Rust + Sparrow:** bản ngưỡng mềm (`results/v4_config.json`).
- **Lát lưới:** `tools/lattice_v2.py`. Bộ giải xếp chặt 1 hoặc 2 bộ thành một "viên gạch", rồi lát lưới có lệch hàng.
  Thuật toán này chỉ bật khi file ước tính được từ 150 bộ trở lên, ví dụ mảnh rất nhỏ hoặc hình tròn nhỏ.

Khi giải, chương trình không dùng mạng. Mạng chỉ cần lúc cài đặt.

## Biến môi trường

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `XEP_TIME_LIMIT` | 85 | Tổng thời gian cho Rust (giây) |
| `XEP_SAFETY` | 3 | Biên an toàn (giây). Rust dừng ở `XEP_TIME_LIMIT − XEP_SAFETY` |
| `XEP_SEP_THREADS` | 0 | Số luồng thử thêm bộ. 0 là tự chọn: nửa số CPU, trong khoảng 1 đến 4 |
| `XEP_THREADS` | 1 | Số luồng của pha đầu Rust |
| `XEP_LATTICE` | (trống) | 0: chỉ chạy Rust. 1: luôn chạy thêm lát lưới. Trống: theo luật 150 bộ |
| `XEP_UPPER_BOUND` | (trống) | 0: không dùng cận trên. Trống: Rust dừng thử thêm bộ khi đạt cận đã chứng minh |
| `XEP_TWO_TIER` | (trống) | 0: tắt tách tầng. 1: luôn bật. Trống: chỉ bật khi file có hình tròn |
| `XEP_BIN` | tự tìm | Đường dẫn file chạy Rust |
| `XEP_CONFIG` | tự tìm | Đường dẫn file cấu hình Rust |

## Máy Windows này

1. Build Rust: `cd rust` rồi `cargo build --release`.
2. Giải một file: `python tools/giai_v4.py IN.json OUT.json`.
3. Chấm kết quả: `python python/kiem_tra.py IN.json OUT.json`.

## Linux hoặc WSL

1. Cài Rust bằng rustup, rồi build: `cd rust && cargo build --release`.
2. Cài thư viện Python: `python3 -m pip install numpy shapely==2.2.0`.
3. Giải và chấm: `sh tools/giai.sh IN.json OUT.json`.

Lệnh này đã được thử trong WSL Ubuntu, với giới hạn 20 s và 2 luồng. File `tron_nhieu_co` ra 25 bộ hợp lệ.

## Google Colab

Chạy từng dòng trong một ô code:

```
!git clone -b portable-v4 https://github.com/Tlerd/5050_hackathon.git
%cd 5050_hackathon
!curl https://sh.rustup.rs -sSf | sh -s -- -y
!. ~/.cargo/env && cd rust && cargo build --release
!pip install -q numpy shapely==2.2.0
!sh tools/giai.sh ITHackathon/train/set_000000.json out.json
```

Colab thường chỉ có 2 CPU. Khi đó, chế độ tự chọn dùng 1 luồng thử thêm bộ. Đặt `XEP_SEP_THREADS` để đổi số luồng.

## Docker

1. Build image: `docker build -t xep .`
2. Giải một file trong thư mục `data`: `docker run --rm -v "$PWD/data:/data" xep /data/in.json /data/out.json`
3. Đổi số luồng: thêm `-e XEP_SEP_THREADS=8` vào lệnh `docker run`.

Dockerfile chưa được build thử, vì Docker Desktop trên máy này đang tắt.
