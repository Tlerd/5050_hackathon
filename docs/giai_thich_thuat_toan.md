# Giải thích bộ giải xếp mảnh vải (bản v4)

Tài liệu này giải thích bộ giải từ đầu đến cuối. Người đọc nắm được bài toán, công thức, lý do chọn, cách chạy và kết quả.
Mọi công thức lấy từ code thật. Bảng tra công thức theo file và dòng nằm ở `results/cong_thuc.md`.

## Mục lục

1. Bài toán và luật chấm
2. Ý tưởng chung
3. Bước 0: đọc đề và tính cận trên
4. Pha 1 và pha 2: xếp tham lam
5. Pha 3: tìm kiếm chồng lấn kiểu Sparrow
6. Bộ giải lưới cho mảnh rất nhỏ
7. Ghép kết quả và kiểm tra
8. Tham số và biến môi trường
9. Cách chạy, đầu vào và đầu ra
10. Kết quả đo qua từng bản
11. Những ý đã thử mà không giữ
12. Quy trình đo và chống học vẹt
13. Nguồn trích dẫn

## 1. Bài toán và luật chấm

Đề cho một tấm vải dài `L = 6000` mm và rộng `W = 1500` mm. Đề cũng cho một "bộ" gồm nhiều loại mảnh.
Mỗi loại mảnh là một đa giác hoặc một hình tròn, kèm số lượng trong một bộ.

Bộ giải phải đặt nhiều bộ hoàn chỉnh nhất có thể lên tấm. Các ràng buộc:

- Hai mảnh bất kỳ cách nhau ít nhất `g = 1` mm.
- Mảnh không cần cách mép tấm.
- Mảnh được xoay mọi góc. Mảnh không được lật.
- Một file đề phải chạy xong dưới 2 phút.
- Bộ giải không được nhận diện file đề, không được chứa bố cục làm sẵn và không được dùng mạng.

Bộ chấm là `python/kiem_tra.py`. Bộ chấm tính các số sau:

- Diện tích một bộ: `A = Σ q_i · a_i`. Ở đây `a_i = π r²` cho hình tròn và diện tích đa giác cho đa giác.
- Số bộ `n`: số `set_id` khác nhau. Nếu có một lỗi bất kỳ thì `n = 0`.
- Diện tích vải thừa: `WA = L·W − n·A`.
- Tỉ lệ dùng vải: `util = n·A / (L·W)`.

Hệ quả quan trọng: một lỗi khe duy nhất làm cả file bằng 0. Vì vậy bộ giải luôn tự chấm bố cục trước khi ghi ra file.
Hệ quả thứ hai: `A` cố định cho mỗi đề, nên tăng `util` nghĩa là tăng `n`. Bộ giải chỉ cần tối đa số bộ.

Bộ chấm đo khoảng cách bằng Shapely. Hình tròn được đo đúng: khoảng cách tới tâm trừ bán kính. Ngưỡng lỗi là `d < 1 − 10⁻⁶` mm.

## 2. Ý tưởng chung

Bộ giải có hai đường chạy song song. Đường chính là Rust. Đường phụ là bộ giải lưới, chỉ chạy khi đề có rất nhiều bộ.

```text
đề JSON
  │
  ├─ Bước 0: tính A'_set, ước lượng số bộ, cận trên chuồng bồ câu
  │
  ├─ Đường Rust (luôn chạy, tối đa 82 s)
  │    Pha 1 (0 → 4,1 s): xếp tham lam nhiều cấu hình
  │    Pha 2 (4,1 → 8,2 s): ép đuôi, nhét thêm mảnh vào cuối tấm
  │    Pha 3 (8,2 → 82 s): Sparrow, thử n+1, n+2, ... bộ
  │
  ├─ Đường lưới (khi ước lượng ≥ 150 bộ, tối đa 45 s)
  │
  └─ Chấm cả hai bằng kiem_tra.py, giữ bố cục hợp lệ có nhiều bộ hơn
```

Lý do chia pha:

- Xếp tham lam cho một bố cục hợp lệ rất nhanh. Bố cục này là "lưới an toàn": luôn có kết quả để nộp.
- Tìm kiếm chồng lấn mạnh hơn nhưng chậm. Nó dùng thời gian còn lại để thêm bộ.
- Pha 1 và 2 chỉ dùng 10% thời gian. Đo cho thấy pha 3 dùng thời gian hiệu quả hơn (mục 10).

## 3. Bước 0: đọc đề và tính cận trên

### Diện tích nới theo khe (công thức Steiner)

Mỗi mảnh cần một vành khe quanh nó. Nếu nới mảnh lồi ra `t = g/2` về mọi phía, diện tích mới là:

```text
A' = A + P·t + π·t²  =  A + P·g/2 + π·g²/4
```

Ở đây `P` là chu vi. Công thức này là công thức Steiner cho tập lồi. Với mảnh lõm, diện tích nới thật nhỏ hơn hoặc bằng công thức.
Hai mảnh nới không chồng nhau thì hai mảnh gốc cách nhau ít nhất `g`. Vì vậy:

```text
A'_set = Σ q_i · A'_i        d(n) = n · A'_set / (L·W)
```

`d(n)` là "mật độ" cần có để xếp `n` bộ. Nếu `d(n)` quá cao, mục tiêu `n` gần như không thể đạt.

Bộ giải dùng `A'_set` cho ba việc:

- Ước lượng số bộ: `n_ước = L·W / A'_set` (`tools/giai_v4.py`, hàm `est_sets`). Số này quyết định có chạy bộ giải lưới không.
- Ngưỡng mật độ mềm ở pha 3 (mục 5).
- Thống kê mật độ trên dữ liệu (`tools/density_stats.py`).

### Cận trên chuồng bồ câu

Ý tưởng này do mô hình Gemini Helium gợi ý. Nhóm chứng minh lại và đo trước khi dùng. Code ở `tools/giai_v4.py`, hàm `pigeonhole_ub`.

1. Mỗi mảnh `i` chứa một hình tròn bán kính `ρ_i`. Với hình tròn, `ρ_i = r`. Với đa giác, `ρ_i` là bán kính hình tròn nội tiếp lớn nhất (thuật toán polylabel), nhân 0,999 cho an toàn.
2. Chọn một ngưỡng `r0`. Gọi `m(r0)` là số mảnh mỗi bộ có `ρ ≥ r0`.
3. Tâm các hình tròn này nằm trong hình chữ nhật `[r0, L−r0] × [r0, W−r0]`. Hai tâm cách nhau ít nhất `d = 2·r0 + g`.
4. Đặt `H = W − 2·r0`. Chọn số nguyên `k` sao cho `k·d > H`. Chia chiều rộng thành `k` dải. Hai tâm cùng dải lệch nhau theo y tối đa `H/k`.
   Vì vậy theo x chúng lệch nhau ít nhất `sqrt(d² − (H/k)²)`.
5. Số tâm tối đa là `N(r0) = k · (1 + floor((L − 2·r0) / sqrt(d² − (H/k)²)))`.
6. Cận trên số bộ: `n ≤ floor(N(r0) / m(r0))`. Bộ giải lấy giá trị nhỏ nhất qua mọi `r0` và `k`.

Cận này là cận chứng minh được. Trên 244 file (train, holdout, file cực đoan) không file nào vượt cận.
Khi bố cục đã đạt cận, pha 3 dừng sớm. Ví dụ file hình tròn đều `cd_tron_deu_4` giảm từ 82 s xuống 8,2 s, cùng số bộ.

## 4. Pha 1 và pha 2: xếp tham lam

Code ở `rust/src/packer.rs`.

### Chuẩn bị mảnh

- Mỗi đa giác được xoay ở một số góc. Mặc định 8 góc cách 45°. Một số cấu hình dùng 16 góc. Pha 2 dùng 24 góc.
  Bộ giải cũng thêm góc của hình chữ nhật bao nhỏ nhất (MBR) và góc của cạnh dài nhất.
- Phép xoay: `x' = x·cos a − y·sin a`, `y' = x·sin a + y·cos a`. Sau đó dời để góc dưới trái hộp bao về (0, 0).
- Hình tròn được thay bằng đa giác 128 cạnh ngoại tiếp: `R = r / cos(π/128)`. Đa giác này chứa trọn hình tròn, nên khe vẫn đúng.
  Đa giác chỉ dùng để sinh điểm neo và hộp bao. Từ bản này, phép kiểm va chạm dùng hình tròn thật:
  - Hai hình tròn: `khoảng cách tâm ≥ r1 + r2 + g`.
  - Hình tròn và đa giác: tâm nằm ngoài đa giác và cách mọi cạnh ít nhất `r + g`.
  Khi ghi kết quả, bộ giải chỉ ghi tâm.

### Đặt từng mảnh (bottom-left có điểm neo)

1. Sắp mảnh theo một khóa. Mặc định là diện tích giảm dần. Các khóa khác: cạnh lớn nhất, diện tích hộp bao, chu vi, độ lõm.
2. Với mỗi mảnh, thử các điểm neo. Điểm neo sinh từ hộp bao `(a, b, c, d)` của mảnh đã đặt, ví dụ `(c+g, b)` và `(a, d+g)`.
3. Tại mỗi điểm neo hợp lệ, trượt mảnh sang trái rồi xuống dưới. Bước trượt bắt đầu 128 mm và chia đôi tới 0,05 mm.
4. Chấm vị trí bằng một điểm số, nhỏ hơn là tốt hơn. Ví dụ `RightX = (x + w, y, x)`: ưu tiên mép phải nhỏ nhất.
5. Đặt mảnh vào vị trí tốt nhất. Hết chỗ thì bỏ cả bộ đang xếp dở.

Kiểm va chạm dùng chỉ mục không gian (R-tree, hazard index kiểu jagua-rs). Trước khi tính khoảng cách đoạn-đoạn, bộ giải lọc nhanh bằng "pole":
nếu hai hình tròn nội tiếp đã gần hơn `r_a + r_b + g` thì hai mảnh chắc chắn vướng.

Khe khi đặt hơi lớn hơn 1 mm, ví dụ 1,0015 mm, khe khi kiểm 1,0005 mm. Phần dư này chống sai số làm tròn.

### Portfolio

Pha 1 chạy nhiều cấu hình (khóa sắp xếp, số góc, kiểu điểm neo, điểm số) trên nhiều luồng. Bộ giải giữ bố cục có nhiều bộ nhất.

### Pha 2: ép đuôi

Pha 2 lấy bố cục tốt nhất, gỡ mấy bộ cuối và xếp lại phần đuôi với 24 góc và khe sát hơn (1,001 / 1,0004 mm).
Mục tiêu là nhét thêm một bộ vào phần vải còn lại.

### Ngân sách thời gian

```text
hạn       = time_limit − safety_margin = 85 − 3 = 82 s
hạn Rust  = 82 · 0,10 = 8,2 s          (rust_phase_budget_ratio = 0,10)
hạn pha 1 = 8,2 · (1 − 0,5) = 4,1 s    (tail_budget_ratio = 0,5)
```

## 5. Pha 3: tìm kiếm chồng lấn kiểu Sparrow

Code ở `rust/src/sparrow_sep.rs`, chuyển thể từ Sparrow (Gardeyn và cộng sự, 2025).

### Ý tưởng

Pha 1 cho bố cục `n` bộ. Pha 3 đặt `n+1` bộ lên tấm, cho phép chồng nhau, rồi đẩy các mảnh ra cho đến khi hết chồng.
Nếu thành công, bộ giải thử tiếp `n+2`. Nếu bí, bộ giải dừng và giữ bố cục hợp lệ tốt nhất.

### Hàm phạt

- Mỗi mảnh được xấp xỉ bằng vài hình tròn bên trong ("pole"). Hình tròn thật là đúng một pole.
- Độ chồng giữa hai mảnh, với mỗi cặp pole: `pd = (r1 + r2 + g) − khoảng cách tâm`.
  Nếu `pd ≥ ε` thì giữ `pd`. Nếu không thì dùng `ε² / (−pd + 2ε)` để hàm trơn. `ε = 0,01 × đường kính`.
- Phạt hai mảnh: `sqrt(proxy + ε²) · sqrt( sqrt(S_bao lồi 1) · sqrt(S_bao lồi 2) )`.
- Phạt ra ngoài tấm: `2 · sqrt(phần ngoài) · sqrt(S_bao lồi)`.

### Trọng số GLS (Guided Local Search)

Mỗi cặp mảnh có một trọng số. Sau mỗi vòng:

- Cặp còn chồng: `w ← w · (1,2 + 0,8 · phạt / phạt_lớn_nhất)`.
- Cặp hết chồng: `w ← w · 0,95`.
- Trọng số kẹp trong `[1, 10¹⁰]`.

Cặp nào chồng lâu thì phạt nặng dần. Nhờ vậy tìm kiếm thoát khỏi chỗ bí. Đây là cơ chế GLS của Egeblad và cộng sự (2007), Umetani và cộng sự (2009).

### Vòng tách

1. Duyệt các mảnh còn chồng theo thứ tự ngẫu nhiên.
2. Với mỗi mảnh, lấy mẫu vị trí và góc mới, rồi tinh chỉnh bằng dò tọa độ. Bước xoay 5° xuống 1°, rồi 0,5° xuống 0,05°.
3. Một vòng chỉ tính là tiến bộ khi tổng phạt giảm hơn 2%.
4. Sau 120 vòng không tiến bộ, kết thúc một "lượt". Sau 3 lượt liên tiếp không tiến bộ, bỏ mục tiêu này.
5. Khi tổng phạt bằng 0, kiểm lại chính xác ở khe 1,003 mm.

### Các cải tiến của nhóm

- **Ngưỡng mật độ mềm.** Nếu `d(n+1) > 0,8478`, mục tiêu này chỉ được 15 s. Số 0,8478 lấy từ thống kê mật độ cuối trên dữ liệu.
- **Chạy song song.** Nhiều luồng thử cùng mục tiêu với hạt giống khác nhau. Luồng nào xong trước thì báo các luồng khác dừng.
  Số luồng mặc định bằng nửa số CPU, trong khoảng 1 đến 4.
- **Khởi đầu hai tầng.** Với đề có hình tròn, cứ 3 vòng thì xếp lại mảnh lớn trước, mảnh nhỏ sau.
- **Cận trên.** Khi số bộ đạt cận chuồng bồ câu, pha 3 dừng.

## 6. Bộ giải lưới cho mảnh rất nhỏ

Code ở `tools/lattice_v2.py`. Bộ giải này chỉ chạy khi `n_ước ≥ 150`.

1. Dùng Rust xếp 1 hoặc 2 bộ vào một "viên gạch" chữ nhật nhỏ nhất. Bộ giải thử nhiều chiều dài và giữ 6 viên dày nhất.
2. Lát viên gạch thành lưới so le. Các hàng lệch nhau 0, 1/2, 1/4, 3/4, 1/3 hoặc 2/3 bước.
3. Tìm bước ngang và bước dọc nhỏ nhất bằng chia đôi trên khoảng cách thật giữa các bản sao, với khe kiểm 1,002 mm.
4. Phần vải thừa bên phải và phía trên được Rust lấp thêm.

Lý do: khi có hàng trăm bộ, lặp lại một mẫu tốt hiệu quả hơn đặt từng mảnh.
Kết quả: file mảnh rất nhỏ đạt 3920 bộ thay vì 2588. Dưới khoảng 150 bộ, lưới thua Rust nên bộ giải không dùng.

## 7. Ghép kết quả và kiểm tra

`tools/giai_v4.py` chấm mỗi bố cục bằng `validate_layout` của bộ chấm. Bố cục không hợp lệ bị bỏ.
Trong các bố cục hợp lệ, bộ giải giữ bố cục nhiều bộ nhất. Nếu bằng nhau, bộ giải chọn Rust.

## 8. Tham số và biến môi trường

Tham số Rust nằm ở `results/v4_config.json`. Các giá trị chính:

| Tham số | Giá trị | Ý nghĩa |
|---|---|---|
| `time_limit`, `safety_margin` | 85, 3 | Dừng ở 82 s |
| `rust_phase_budget_ratio` | 0,10 | Pha 1 và 2 dùng 10% thời gian |
| `max_density`, `over_cap_seconds` | 0,8478, 15 | Ngưỡng mật độ mềm |
| `sep_threads` | 0 | Tự chọn số luồng pha 3 |
| `strike_limit`, `iter_no_imprv_limit` | 3, 120 | Điều kiện bỏ một mục tiêu |

Biến môi trường của `tools/giai_v4.py` (đều tùy chọn):

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `XEP_BIN` | `rust/target/release/xep_rust` | Đường dẫn bộ giải Rust |
| `XEP_CONFIG` | `results/v4_config.json` | Tệp cấu hình Rust |
| `XEP_TIME_LIMIT`, `XEP_SAFETY` | 85, 3 | Thời gian và biên an toàn |
| `XEP_LATTICE` | theo luật ≥ 150 bộ | 0 tắt, 1 luôn chạy bộ giải lưới |
| `XEP_SEP_THREADS`, `XEP_THREADS` | tự chọn | Số luồng pha 3, số luồng pha 1 |
| `XEP_TWO_TIER` | bật khi có hình tròn | Khởi đầu hai tầng |
| `XEP_UPPER_BOUND` | bật | 0 để tắt cận chuồng bồ câu |
| `XEP_PAIR`, `XEP_SWAP` | tắt | Hai ý thử nghiệm ở mục 11 |
| `XEP_EXACT_CIRCLE` | bật khi có hình tròn | Kiểm hình tròn chính xác ở pha 1 và 2 |

### Phụ thuộc phần cứng

Số bộ gần như không đổi theo phần cứng. Thời gian chạy và lúc dừng thì đổi.

- Số luồng Sparrow `sep_threads = 0` chọn $\mathrm{clamp}(\lfloor \text{CPU}/2 \rfloor, 1, 4)$. Máy 16 luồng dùng 4 luồng. Bản Vercel chỉ có 1 lõi nên dùng 1 luồng.
- Giới hạn hàm Vercel: `maxDuration` 120 giây. Rust dừng ở 82 giây, tổng khoảng 85 đến 95 giây với khởi động. Bộ nhớ đo tối đa khoảng 535 MB trên 2 GB.
- Số luồng pha 1 theo biến `XEP_THREADS` (mặc định theo số lõi).

Số liệu trên `set_000000`, chế độ v4, mục tiêu 30 bộ (đo trên bản Vercel và trên máy 4 luồng):

| Nơi chạy | Luồng Sparrow | Bộ 30 ra lúc | Bộ 31 | Kết thúc |
|---|---|---|---|---|
| Máy local, 4 luồng | 4 | khoảng 25 giây | vượt ngưỡng 0,8478, thêm 15 giây rồi bỏ | khoảng 40 giây |
| Vercel, 1 lõi | 1 | giây 79,8 | không kịp thử | 85,4 giây (82 giây của Rust cộng khởi động) |

Vì sao khác: ở local, 4 luồng cùng thử một mục tiêu nên bộ 30 ra nhanh. Khi bộ 31 vượt ngưỡng mật độ, luật `over_cap_seconds = 15` cho thêm 15 giây rồi dừng. Trên Vercel chỉ có 1 lõi, nên bộ 30 ra sát hạn 82 giây. Luật "thêm 15 giây" không kịp dùng. Số bộ cuối vẫn là 30 ở cả hai nơi. Chỉ thời gian chạy khác nhau.

Chi tiết đầy đủ ở `docs/mo_ta_ky_thuat_2_che_do.md`, mục 10.

## 9. Cách chạy, đầu vào và đầu ra

### Dựng và chạy

```bash
cargo build --release --manifest-path rust/Cargo.toml
pip install shapely
python tools/giai_v4.py de.json ket_qua.json
python python/kiem_tra.py de.json ket_qua.json
```

Cách chạy trên Linux, WSL, Colab và Docker nằm ở `docs/chay_may_khac.md`.

### Đầu vào

```json
{
  "L": 6000, "W": 1500,
  "pieces": [
    {"id": "piece0", "quantity": 2, "vertices": [[37, 1.196], [43.205, 22.644], [37, 44.094], [0, 45.291], [0, 0]]},
    {"id": "tron1", "quantity": 1, "radius": 120}
  ]
}
```

### Đầu ra

```json
{
  "placements": [
    {"set_id": 1, "piece_id": "piece0", "vertices": [[11.884, 495.994], [15.684, 359.904], ...]},
    {"set_id": 1, "piece_id": "tron1", "center": [620.0, 121.0]}
  ]
}
```

- Đa giác ghi lại toàn bộ đỉnh sau khi xoay và dời, đúng thứ tự đỉnh gốc, ngược chiều kim đồng hồ.
- Hình tròn chỉ ghi tâm.
- Mỗi `set_id` phải có đủ mảnh của một bộ.

Web demo (nhánh `web-demo-json`) hiện bố cục, số liệu, và cả JSON đầu vào lẫn đầu ra.

## 10. Kết quả đo qua từng bản

Đo trên 200 file kiểm tra mù (không dùng khi chỉnh tham số). Mọi bố cục hợp lệ.

| Bản | Tỉ lệ dùng vải trung bình | Ghi chú |
|---|---|---|
| Python, 8 góc, bottom-left | 70,05% | Bản nộp vòng loại |
| Rust, tìm kiếm sâu | 72,52% | Portfolio nhiều cấu hình |
| Rust + Sparrow | 77,98% | Thêm pha 3 |
| v4 | 78,27% | Ngưỡng mềm, hai tầng, cận trên, bộ giải lưới |

Bản v4 so với Rust + Sparrow: 19 file hơn, 175 file bằng, 6 file kém (mỗi file kém 1 bộ).
Thời gian trung bình 59,8 s, tối đa 82,7 s.

Trên 36 file cực đoan tự sinh (`tests/cuc_doan/`), bộ giải lưới thắng rõ khi mảnh rất nhỏ: 3920 bộ so với 2588.

## 11. Những ý đã thử

Mỗi ý được bật bằng một biến hoặc một tham số, đo riêng, rồi mới quyết định.

| Ý | Nguồn | Kết quả | Quyết định |
|---|---|---|---|
| Hạ ngưỡng bộ giải lưới xuống 6 bộ | Gemini, Hydrogen, Neon | Lưới thua Rust khi ít bộ | Không dùng |
| Lưới theo dải vừa khít | Hydrogen, Neon | Không hơn | Không dùng |
| Ngưỡng mật độ theo hình dạng | Gemini, Neon | Không hơn | Không dùng |
| Trọng số GLS cộng thay vì nhân | Helium | Trung tính trên 3 hạt giống | Tắt |
| Phá và dựng lại (ruin and recreate) | Nhóm | Trung tính | Tắt |
| Đổi chỗ hai mảnh khi bí (`XEP_SWAP`) | Imamichi và cộng sự (2009) | 200 file: 78,26% so với 78,27%; 4 file hơn, 3 file kém; tổng +1 bộ | Tắt, vì chỉ ngang mức nhiễu |
| Ghép cặp mảnh lõm với bản xoay 180° (`XEP_PAIR`) | Elkeran (2013) | Dừng sau 58 file vì kém rõ: 77,78% so với 78,49%; 0 file hơn, 10 file kém | Tắt. Cặp cứng làm Sparrow mất độ tự do |
| Hình tròn chính xác ở pha 1 và 2 (`XEP_EXACT_CIRCLE`) | Chernov và cộng sự (2010) | 21 file có hình tròn: 3 file hơn, 0 file kém, tổng 5492 so với 5467 bộ | **Giữ**, bật cho file có hình tròn |

Ghi chú về ghép cặp: tiêu chí bao lồi gần như không có lợi trên dữ liệu (0 đến 8%).
Tiêu chí hình chữ nhật bao nhỏ nhất có lợi 4 đến 12%, nên bộ giải dùng tiêu chí này.

Ghi chú về hình tròn: đa giác 128 cạnh chỉ lớn hơn hình tròn `r·(1/cos(π/128) − 1) ≈ 0,0003·r`. Với `r = 100` mm, phần thừa là 0,03 mm.
Vì vậy lợi ích chủ yếu là tốc độ kiểm va chạm, không phải chỗ trống. 200 file kiểm tra mù không có hình tròn, nên ý này được đo trên 21 file có hình tròn.

## 12. Quy trình đo và chống học vẹt

- 1000 file của Ban Tổ chức được chia thành 800 file chỉnh tham số và 200 file kiểm tra mù (`splits/`).
- Chỉnh tham số bằng loại dần (successive halving): chạy mọi cấu hình trên 20 file, giữ phần tốt, rồi 60, 180, 800 file.
- Đánh giá cuối trên 200 file kiểm tra mù, có khoảng tin cậy bootstrap 95% (10 000 lần lấy mẫu).
- Một tham số chung cho mọi đề. Bộ giải không lưu bố cục và không nhận diện file.
- Mỗi lần đo chạy 2 file song song, tối đa 7 nhân CPU, để giống máy chấm.

## 13. Nguồn trích dẫn

### Bài báo

1. G. Wäscher, H. Haußner, H. Schumann (2007). An improved typology of cutting and packing problems. *European Journal of Operational Research*, 183(3), 1109–1130. Phân loại bài toán.
2. J. A. Bennell, J. F. Oliveira (2008). The geometry of nesting problems: A tutorial. *EJOR*, 184(2), 397–415. Công cụ hình học, kiểm va chạm.
3. E. K. Burke, R. S. R. Hellier, G. Kendall, G. Whitwell (2006). A new bottom-left-fill heuristic algorithm for the two-dimensional irregular packing problem. *Operations Research*, 54(3), 587–601. Cơ sở của pha 1.
4. J. Egeblad, B. K. Nielsen, A. Odgaard (2007). Fast neighborhood search for two- and three-dimensional nesting problems. *EJOR*, 183(3), 1249–1266. Tìm kiếm cục bộ có dẫn hướng (GLS) cho nesting.
5. S. Umetani, M. Yagiura, S. Imahori, T. Imamichi, K. Nonobe, T. Ibaraki (2009). Solving the irregular strip packing problem via guided local search for overlap minimization. *International Transactions in Operational Research*, 16(6), 661–683. Tối thiểu hóa chồng lấn bằng GLS.
6. T. Imamichi, M. Yagiura, H. Nagamochi (2009). An iterated local search algorithm based on nonlinear programming for the irregular strip packing problem. *Discrete Optimization*, 6(4), 345–361. Nguồn của ý đổi chỗ hai mảnh.
7. A. Elkeran (2013). A new approach for sheet nesting problem using guided cuckoo search and pairwise clustering. *EJOR*, 231(3), 757–769. Nguồn của ý ghép cặp mảnh.
8. N. Chernov, Y. Stoyan, T. Romanova (2010). Mathematical model and efficient algorithms for object packing problem. *Computational Geometry*, 43(5), 535–553. Hàm phi, nguồn của ý hình tròn chính xác.
9. A. A. S. Leão, F. M. B. Toledo, J. F. Oliveira, M. A. Carravilla, R. Alvarez-Valdés (2020). Irregular packing problems: A review of mathematical models. *EJOR*, 282(3), 803–822.
10. J. Gardeyn, G. Vanden Berghe, T. Wauters (2025). Decoupling geometry from optimization in 2D irregular cutting and packing problems: an open-source collision detection engine. arXiv:2508.08341. Bài báo của jagua-rs.
11. J. Gardeyn, G. Vanden Berghe, T. Wauters (2025). An open-source heuristic to reboot 2D nesting research. arXiv:2509.13329. Bài báo của Sparrow, cơ sở của pha 3.

### Mã nguồn và thư viện

- Sparrow, https://github.com/JeroenGar/sparrow, commit `6186a79`, giấy phép MIT. Chuyển thể thành `rust/src/sparrow_sep.rs`.
- jagua-rs, https://github.com/JeroenGar/jagua-rs, bản 2.0.0, giấy phép MPL-2.0. Chuyển thể thành `rust/src/jagua_cd.rs` (hazard index, edge boxes, pole, surrogate).
- Shapely, https://shapely.readthedocs.io. Hình học trong bộ chấm, bộ giải lưới, ghép cặp và `polylabel`.
- polylabel (Mapbox), https://github.com/mapbox/polylabel. Thuật toán tìm hình tròn nội tiếp lớn nhất, dùng qua `shapely.ops.polylabel`.
- rstar, https://crates.io/crates/rstar. R-tree trong Rust cho kiểm va chạm pha 1.
- serde, serde_json. Đọc và ghi JSON trong Rust.

Chi tiết giấy phép nằm ở `THIRD_PARTY.md`.

### Công cụ AI

- Claude (Anthropic), qua Claude Code: viết mã, chạy đo, tổng hợp số liệu, soạn tài liệu.
- Gemini qua công cụ agy (các mô hình Gemini, Hydrogen, Neon, Helium): gợi ý ý tưởng. Nhóm đo từng ý trước khi dùng (mục 11).
- Bộ giải nộp không gọi AI và không dùng mạng khi chạy.
