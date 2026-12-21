# Mô tả kỹ thuật hai chế độ: "Deep + Sparrow nhanh" và "v4 + tròn chính xác"

Tài liệu này mô tả từng bước của hai chế độ trong ô "Chế độ" của web (ngôn ngữ Rust). Mọi số lấy từ code thật:
`rust/src/packer.rs`, `rust/src/sparrow_sep.rs`, `rust/src/main.rs`, `tools/giai_v4.py`, `tools/lattice_v2.py`,
`results/fast_density_config.json`, `results/v4_config.json`, `python/kiem_tra.py`.
Ghi chú ngắn hơn nằm ở `docs/giai_thich_thuat_toan.md`.

## 0. Tóm tắt: hai chế độ khác nhau ở đâu

Cả hai chế độ dùng **cùng một bộ giải Rust** (`xep_rust --mode deep`). Chế độ v4 là bản nâng cấp: nó bọc bộ giải Rust bằng một chương trình Python.

| Mục | Deep + Sparrow nhanh | v4 + tròn chính xác |
|---|---|---|
| Lệnh chạy | `xep_rust IN OUT --mode deep --config results/fast_density_config.json` | `python tools/giai_v4.py IN OUT` (gọi `xep_rust` bên trong) |
| Tệp cấu hình | `fast_density_config.json` | `v4_config.json` (do `giai_v4.py` chép ra rồi thêm khóa) |
| Tỉ lệ thời gian pha tham lam `rust_phase_budget_ratio` | 0,25 (đến giây 20,5) | 0,10 (đến giây 8,2) |
| Luồng của pha Sparrow `sep_threads` | 1 (mặc định) | 0 = tự chọn, $\mathrm{clamp}(\lfloor \text{CPU}/2 \rfloor, 1, 4)$ |
| Ngưỡng mật độ `max_density` | 0,8478 | 0,8478 |
| Thời gian cho mục tiêu vượt ngưỡng `over_cap_seconds` | 0 (bỏ luôn) | 15 giây |
| Cận trên chuồng bồ câu `max_sets` | không (web thêm, mục 8) | có, tính bằng `pigeonhole_ub` |
| Bộ giải lưới cho mảnh rất nhỏ | không | có, khi ước lượng $\ge 150$ bộ |
| Hình tròn chính xác (`XEP_EXACT_CIRCLE`) | không | bật khi đề có hình tròn |
| Khởi đầu hai tầng (`two_tier_every = 3`) | không | bật khi đề có hình tròn |
| Chấm lại và chọn bố cục tốt nhất | không (một bố cục từ Rust) | có (`validate_layout`, chọn nhiều bộ nhất) |

Ví dụ đo trên `set_000000` (cùng máy, cùng ngày): Deep + Sparrow nhanh ra 29 bộ trong 82 giây. v4 ra 30 bộ trong 40 giây.
Phần lớn khác biệt đến từ số luồng của Sparrow (1 so với 4) và luật dừng.

Câu hỏi "v4 có phải bản nâng cấp của Deep + Sparrow không": **có**. v4 giữ nguyên ba pha của Rust, rồi thêm song song, cận trên, bộ giải lưới, hình tròn chính xác và bước chấm lại.

## 1. Bài toán, đầu vào, đầu ra, luật chấm

Tấm vải dài $L = 6000$ mm, rộng $W = 1500$ mm. Một "bộ" gồm nhiều loại mảnh. Loại $i$ có $q_i$ mảnh mỗi bộ. Mảnh là đa giác hoặc hình tròn.
Phải đặt nhiều bộ đủ mảnh nhất có thể. Hai mảnh bất kỳ cách nhau ít nhất $g = 1$ mm. Mảnh xoay tự do, không lật, không cần cách mép tấm.
Một file phải xong dưới 2 phút.

Đầu vào JSON: `{"L", "W", "pieces": [{"id", "quantity", "vertices" | "radius"}]}`.
Đầu ra JSON: `{"placements": [{"set_id", "piece_id", "vertices" | "center"}]}`. Đa giác ghi mọi đỉnh sau khi xoay và dời. Hình tròn ghi tâm.

Bộ chấm `python/kiem_tra.py`:

$$a_i = \begin{cases} \pi r_i^2 & \text{hình tròn} \\ \tfrac12\left|\sum_k (x_k y_{k+1} - x_{k+1} y_k)\right| & \text{đa giác (công thức dây giày)} \end{cases}$$

$$A = \sum_i q_i\, a_i \qquad n = \#\{\text{set\_id}\}\ (\text{bằng } 0 \text{ nếu có một lỗi}) \qquad \mathrm{WA} = L W - n A \qquad \mathrm{util} = \frac{nA}{LW}$$

Lỗi là: $d(P_1, P_2) < 1 - 10^{-6}$ mm với hai mảnh bất kỳ, thiếu hoặc thừa mảnh trong một bộ, hoặc mảnh nằm ngoài tấm. $A$ cố định theo đề, nên tăng $\mathrm{util}$ nghĩa là tăng $n$.
Khoảng cách với hình tròn đo đúng: $d(\text{tâm}, P) - r$ cho tròn với đa giác, $\|c_1 - c_2\| - r_1 - r_2$ cho hai tròn.

## 2. Công thức dùng chung

### 2.1 Diện tích nới theo khe (công thức Steiner)

Nới mảnh ra $t = g/2$ về mọi phía thì hai mảnh nới không chồng nhau tương đương hai mảnh gốc cách nhau $\ge g$.
Với chu vi $P$:

$$A'_i = a_i + P_i \frac{g}{2} + \pi \frac{g^2}{4} \qquad A'_{\text{set}} = \sum_i q_i A'_i$$

Với mảnh lõm, diện tích nới thật nhỏ hơn hoặc bằng giá trị này. Code: `packer.rs` (`set_area_infl`) và `giai_v4.py` (`est_sets`).

### 2.2 Ước lượng số bộ và mật độ

$$\hat n = \frac{L W}{A'_{\text{set}}} \qquad d(n) = \frac{n\, A'_{\text{set}}}{L W}$$

$\hat n$ quyết định có chạy bộ giải lưới hay không (ngưỡng 150). $d(n)$ là mật độ cần có để xếp $n$ bộ.

### 2.3 Ngưỡng mật độ mềm

Pha Sparrow thử mục tiêu $n+1$ khi $d(n+1) \le \delta$ với $\delta = 0{,}8478$ (`max_density`). Số $0{,}8478$ lấy từ thống kê mật độ cuối cùng trên dữ liệu.
Trong code:

$$(n+1)\, A'_{\text{set}} \le \delta\, L W$$

Nếu mục tiêu vượt ngưỡng:
- Deep + Sparrow nhanh: `over_cap_seconds = 0`, bỏ mục tiêu ngay, pha 3 dừng.
- v4: `over_cap_seconds = 15`, mục tiêu đó chỉ được thử tối đa 15 giây.

### 2.4 Cận trên chuồng bồ câu (v4 và web)

Code `giai_v4.py`, hàm `pigeonhole_ub`. Mỗi mảnh $i$ chứa một hình tròn bán kính $\rho_i$:
- hình tròn: $\rho_i = r_i$;
- đa giác: $\rho_i = 0{,}999 \cdot \max_{p \in P_i} d(p, \partial P_i)$ (tâm hình tròn nội tiếp tìm bằng `polylabel`, dung sai 0,5 mm).

Với một ngưỡng $r_0$, đặt $m(r_0) = \sum_{\rho_i \ge r_0} q_i$ (số mảnh mỗi bộ có hình tròn nội tiếp đủ lớn).
Tâm các hình tròn đó nằm trong $[r_0, L - r_0] \times [r_0, W - r_0]$ và cách nhau ít nhất $d = 2 r_0 + g$.
Đặt $H = W - 2 r_0$. Với số nguyên $k$ thỏa $k d > H$, chia chiều rộng thành $k$ dải. Hai tâm cùng dải lệch nhau theo $y$ tối đa $H/k$, nên theo $x$ lệch ít nhất

$$\Delta x_k = \sqrt{d^2 - (H/k)^2}$$

$$N(r_0) = \min_k\; k\left(1 + \left\lfloor \frac{L - 2 r_0}{\Delta x_k} \right\rfloor\right) \qquad n \le \left\lfloor \frac{N(r_0)}{m(r_0)} \right\rfloor \qquad n_{\max} = \min_{r_0} \left\lfloor \frac{N(r_0)}{m(r_0)} \right\rfloor$$

Cận này đã được chứng minh và không file nào trong 244 file vượt cận. Cận khá lỏng. Ví dụ `set_000000` có cận 144 bộ trong khi kết quả tốt nhất là 30 bộ.
Vì vậy cận trên hầu như không làm dừng sớm với đề thường. Nó chỉ có ích với đề có hình tròn đều.
Cận được đưa vào Rust qua khóa `sparrow_sep.max_sets`. Pha 3 không thử mục tiêu lớn hơn `max_sets`.

### 2.5 Xoay, hình tròn, khe

- Xoay góc $a$: $x' = x\cos a - y\sin a$, $y' = x \sin a + y \cos a$. Sau đó dời để góc dưới trái của hộp bao về $(0,0)$.
- Góc thử: 8 góc cách 45° (mặc định), 16 góc (một số cấu hình), 24 góc (pha 2). Thêm góc của hình chữ nhật bao nhỏ nhất (MBR) và góc của cạnh dài nhất.
- Hình tròn bán kính $r$ khi sinh điểm neo được thay bằng đa giác 128 cạnh ngoại tiếp: $R = r / \cos(\pi/128)$.
- Kiểm va chạm với hình tròn thật (khi `XEP_EXACT_CIRCLE=1`): hai tròn $\|c_1 - c_2\| \ge r_1 + r_2 + g$. Tròn với đa giác: tâm nằm ngoài đa giác và cách mọi cạnh $\ge r + g$.
- Khe khi đặt $g_{\text{đặt}} = 1{,}003$ mm (`DEFAULT_GAP`), khe khi kiểm cuối $1{,}001$ đến $1{,}0005$ mm. Phần dư $0{,}003$ mm chống sai số làm tròn. Bộ chấm yêu cầu $\ge 1 - 10^{-6}$.

### 2.6 Lọc nhanh bằng pole

Mỗi mảnh có vài hình tròn nội tiếp ("pole"). Nếu hai pole gần hơn $r_a + r_b + g$ thì hai mảnh chắc chắn vướng. Bước này chạy trước khi tính khoảng cách đoạn với đoạn.
Chỉ mục không gian R-tree (hazard index kiểu jagua-rs) giới hạn số cặp phải kiểm.

## 3. Chế độ A: Deep + Sparrow nhanh

Lệnh: `xep_rust IN OUT --mode deep --config results/fast_density_config.json --time-limit 85 --safety-margin 3`.

Tham số chính (`fast_density_config.json`): `seed 42`, `threads 1`, `rust_phase_budget_ratio 0,25`, `enable_sparrow_sep true`, `sep_gap 1,003`, `iter_no_imprv_limit 120`, `strike_limit 3`,
`n_container_samples 50`, `n_focussed_samples 25`, `n_coord_descents 3`, `sampler_angles 4`, `lbf_restart_every 3`, `solution_pool_stddev 0,25`, `large_item_ch_percentile 0,75`, `max_density 0,8478`.
Các khóa không có lấy mặc định: `sep_threads 1`, `over_cap_seconds 0`, `stall_seconds 0`, `max_sets 0`.

Hạn thời gian:

$$T_{\text{han}} = 85 - 3 = 82\ \text{s} \qquad T_{\text{Rust}} = 0{,}25 \cdot 82 = 20{,}5\ \text{s} \qquad T_{\text{pha 1}} = T_{\text{Rust}} (1 - 0{,}5) = 10{,}25\ \text{s}$$

(`tail_budget_ratio = 0,5` mặc định.)

### Luồng từng bước

```text
IN.json
 │
 ├─ B0. Đọc đề, tính diện tích, chu vi, A'_set, hộp bao, pole, góc MBR      (xong trong vài trăm ms)
 │
 ├─ B1. Đường tắt lưới: nếu MỌI loại mảnh nhét vừa một "viên gạch" nhỏ
 │      (hop_bao_nho) và không đặt XEP_NO_GRID -> xep_luoi(), trả luôn      (chỉ với mảnh rất nhỏ)
 │
 ├─ B2. Baseline: một lần xếp mặc định                                      (~0,2 s)
 │      8 góc 45°, khóa diện tích giảm dần, khe 1,003 / 1,001, late-reduce 25%
 │      -> bố cục an toàn đầu tiên, ghi ngay vào kết quả tốt nhất
 │
 ├─ B3. Pha 1 (đến giây 10,25): portfolio nhiều cấu hình + khởi đầu ngẫu nhiên
 │      Mỗi cấu hình đổi: khóa sắp xếp, số góc, kiểu điểm neo, điểm số, hạt giống
 │      Giữ bố cục nhiều bộ nhất, giữ một "pool" các bố cục tốt
 │
 ├─ B4. Pha 2 (giây 10,25 đến 20,5): ép đuôi
 │      Lấy các bố cục tốt nhất trong pool, gỡ bộ cuối, xếp lại phần đuôi
 │      24 góc, khe 1,001 / 1,0004
 │
 ├─ B5. Pha 3 (giây 20,5 đến 82): Sparrow thử n+1, n+2, ...
 │      điều kiện vào: d(n+1) <= 0,8478 và (n+1)A <= LW
 │      mỗi mục tiêu: đặt n+1 bộ cho phép chồng, rồi tách (mục 5)
 │      thành công -> ghi bố cục, thử tiếp n+2
 │      mục tiêu vượt ngưỡng 0,8478 -> dừng cả pha 3
 │      thất bại -> chạy tới hạn 82 s (không có stall_seconds)
 │
 └─ B6. Ghi OUT.json (bố cục hợp lệ tốt nhất)
```

Điều kiện chuyển pha là **thời gian**, không phải kết quả. Ví dụ `set_000000` (đo thật): 25 bộ ở giây 0,2. 26 bộ ở giây 0,5. 27 bộ ở giây 6,6.
Pha 2 chạy từ giây 10,25. Sparrow bắt đầu giây 20,5, ra 28 bộ ở giây 20,8 và 29 bộ ở giây 24,8, rồi tìm 30 bộ đến hết hạn 82 s mà không được.
Vì vậy 57 giây cuối là Sparrow cố ép thêm bộ thứ 30 (mục tiêu 30 bộ có $d(30) \le 0{,}8478$, chưa vượt ngưỡng nên pha 3 không dừng).

## 4. Chế độ B: v4 + tròn chính xác

Lệnh: `python tools/giai_v4.py IN OUT` với `XEP_TIME_LIMIT=85`, `XEP_SAFETY=3`, `XEP_SEP_THREADS=0`.

### Luồng từng bước

```text
IN.json
 │
 ├─ V0. Đọc đề, nếu có hình tròn: đặt XEP_EXACT_CIRCLE=1
 │
 ├─ V1. Ước lượng n^ = LW / A'_set
 │      n^ >= 150  -> chạy THÊM bộ giải lưới trong một luồng riêng (budget 5..45 s)
 │
 ├─ V2. Cận trên chuồng bồ câu ub = pigeonhole_ub(đề)  -> ghi sparrow_sep.max_sets = ub
 │      Có hình tròn -> two_tier_every = 3
 │      Chép v4_config.json ra thư mục tạm rồi sửa
 │
 ├─ V3. Chạy xep_rust --mode deep --config (đã sửa) --time-limit (85 - đã dùng) --safety-margin 3
 │      Bên trong là ba pha như chế độ A, nhưng:
 │        rust_phase_budget_ratio = 0,10 -> Rust tham lam đến 8,2 s (pha 1 đến 4,1 s)
 │        sep_threads = 0 -> clamp(CPU/2, 1, 4) luồng Sparrow, mỗi luồng một hạt giống
 │        over_cap_seconds = 15 -> mục tiêu vượt 0,8478 được thử 15 s rồi dừng
 │        max_sets = ub -> không thử mục tiêu lớn hơn ub
 │
 ├─ V4. Chấm lại mỗi bố cục bằng validate_layout (kiem_tra.py), bỏ bố cục không hợp lệ
 │
 └─ V5. Giữ bố cục nhiều bộ nhất. Bằng nhau thì chọn Rust. Ghi OUT.json
```

Thời gian: $T_{\text{han}} = 82$ s, $T_{\text{Rust}} = 0{,}10 \cdot 82 = 8{,}2$ s, pha 1 đến $4{,}1$ s. Sparrow bắt đầu sớm hơn chế độ A (giây 8,2 so với 20,5), nên có nhiều thời gian hơn.
Ví dụ `set_000000`: 30 bộ trong 40 giây. Mục tiêu 31 bộ có $d(31) > 0{,}8478$ nên chỉ được 15 giây rồi pha 3 dừng.

## 5. Sparrow: tìm kiếm chồng lấn (dùng ở cả hai chế độ)

Code `rust/src/sparrow_sep.rs`, chuyển thể từ Sparrow (Gardeyn và cộng sự, 2025). Từ bố cục $n$ bộ, đặt $n+1$ bộ lên tấm, **cho phép chồng**, rồi đẩy ra cho đến khi hết chồng.

### 5.1 Hàm phạt

Mỗi mảnh xấp xỉ bằng các pole (hình tròn bên trong). Với một cặp pole bán kính $r_1, r_2$, khoảng cách tâm $\ell$, độ xuyên:

$$\mathrm{pd} = (r_1 + r_2 + g) - \ell$$

Làm trơn với $\varepsilon = 0{,}01 \times \text{đường kính}$:

$$\mathrm{proxy}(\mathrm{pd}) = \begin{cases} \mathrm{pd} & \mathrm{pd} \ge \varepsilon \\ \dfrac{\varepsilon^2}{-\mathrm{pd} + 2\varepsilon} & \mathrm{pd} < \varepsilon \end{cases}$$

Phạt hai mảnh $a, b$ (với $S$ là diện tích bao lồi):

$$\mathrm{loss}_{ab} = \sqrt{\mathrm{proxy} + \varepsilon^2}\cdot\sqrt{\sqrt{S_a}\,\sqrt{S_b}}$$

Phạt ra ngoài tấm: $\mathrm{loss}_{\text{mép}} = 2\sqrt{\text{phần ngoài}}\cdot\sqrt{S_{\text{bao lồi}}}$.
Tổng phạt $\mathcal{L} = \sum_{a<b} w_{ab}\,\mathrm{loss}_{ab} + \sum_a w_a\, \mathrm{loss}_{\text{mép},a}$.

### 5.2 Trọng số GLS (Guided Local Search)

Sau mỗi vòng, với cặp còn chồng:

$$w_{ab} \leftarrow w_{ab}\left(1{,}2 + 0{,}8\,\frac{\mathrm{loss}_{ab}}{\max \mathrm{loss}}\right)$$

Cặp hết chồng: $w_{ab} \leftarrow 0{,}95\, w_{ab}$. Kẹp $w \in [1, 10^{10}]$.
(Cấu hình có `gls_additive` dùng $w \leftarrow w + \eta\,\mathrm{loss}/\max$, chỉ để thử.)

### 5.3 Vòng tách

1. Duyệt các mảnh còn chồng theo thứ tự ngẫu nhiên.
2. Mỗi mảnh: lấy `n_container_samples = 50` mẫu trên tấm và `n_focussed_samples = 25` mẫu quanh vị trí cũ, mỗi mẫu có `sampler_angles = 4` góc.
3. Tinh chỉnh `n_coord_descents = 3` lần bằng dò tọa độ. Bước xoay 5° giảm xuống 1°, rồi 0,5° giảm xuống 0,05°.
4. Một vòng chỉ tính là tiến bộ khi $\mathcal{L}$ giảm hơn 2%.
5. Sau `iter_no_imprv_limit = 120` vòng không tiến bộ thì xong một "lượt". Sau `strike_limit = 3` lượt liên tiếp không tiến bộ thì bỏ lần thử này.
6. Khi $\mathcal{L} = 0$, kiểm lại chính xác ở khe $1{,}003$ mm. Đạt thì mục tiêu được giải.

### 5.4 Khởi đầu mỗi vòng thử của một mục tiêu

Mỗi mục tiêu chạy nhiều "round". Điểm bắt đầu của round $k$:
- $k \bmod 3 = 1$ (`lbf_restart_every = 3`): xếp mới bằng left-bottom-fill 16 góc.
- Có `two_tier_every` và $k \bmod 3 = 0$: xếp hai tầng (mảnh lớn trước, mảnh nhỏ sau). Chỉ v4 với đề có hình tròn.
- Còn lại: lấy một bố cục trong pool (16 bố cục tốt nhất, chọn lệch về bố cục tốt bằng $|N(0, 0{,}25)|$) và phá nhẹ (`disrupt_solution`).

### 5.5 Song song

`sep_threads` luồng cùng thử một mục tiêu với hạt giống khác. Luồng nào giải xong trước thì báo (`SEP_CANCEL`) các luồng khác dừng.
Chế độ A dùng 1 luồng. Chế độ B dùng $\mathrm{clamp}(\lfloor \text{CPU}/2 \rfloor, 1, 4)$ luồng (máy 16 luồng cho 4 luồng).

## 6. Bộ giải lưới (chỉ v4, khi $\hat n \ge 150$)

Code `tools/lattice_v2.py`. Dùng cho đề có hàng trăm bộ.

1. Rust xếp 1 hoặc 2 bộ vào một viên gạch chữ nhật nhỏ nhất. Thử nhiều chiều dài, giữ 6 viên dày nhất.
2. Lát viên gạch thành lưới so le. Các hàng lệch $0,\ \tfrac12,\ \tfrac14,\ \tfrac34,\ \tfrac13,\ \tfrac23$ bước.
3. Tìm bước ngang $\Delta_x$ và bước dọc $\Delta_y$ nhỏ nhất bằng chia đôi, trên khoảng cách hình học thật giữa các bản sao, với khe kiểm $g = 1{,}002$ mm.
4. Phần thừa bên phải và phía trên được Rust lấp thêm.
5. Ngân sách: $\mathrm{budget} = \max(5,\ \min(45,\ T - 3 - 10))$, thời gian lấp $\min(10, \mathrm{budget}/4)$.

Ví dụ: file mảnh rất nhỏ ra 3920 bộ thay vì 2588 bằng Rust thuần. Dưới khoảng 150 bộ, lưới thua Rust nên v4 không dùng.
Cuối cùng v4 so số bộ của lưới và của Rust, giữ bên nhiều hơn.

## 7. Hậu xử lý và đo cho trang BTC

- **Rung nhẹ** (nút "Rung nhẹ", `public/js/btc.js`, `tools/rung_nhe.py`): trang BTC dựng lại mảnh từ `rotation, x, y` nên cần dữ liệu đó. Mảnh thứ $k$ xoay thêm góc

$$\theta_k = s\,\bigl(1 + \{0{,}6180339887\cdot k\}\bigr)\ \text{(độ)}, \quad s = 10^{-5}$$

  ($\{\cdot\}$ là phần thập phân, tỉ lệ vàng) để không có hai mảnh cùng góc, vì hai cạnh gần song song bị trang BTC báo nhầm "khe dao" khi $|\text{tích có hướng}| \le 10^{-12}$ và hộp bao chồng nhau.
  Mảnh sát mép được kéo vào 0,0001 mm và mọi tọa độ làm tròn 10 chữ số thập phân.
- **Kiểm tra cuối** do trang web và `kiem_tra.py` làm lại bằng Shapely với ngưỡng $1 - 10^{-6}$ mm.

## 8. Lớp web (không đổi kết quả giải)

- **Stream**: Rust ghi tệp tiến độ khi có biến `XEP_PROGRESS` (mỗi bố cục tốt hơn, mỗi lần đổi pha, mỗi 0,15 giây cho bố cục Sparrow đang làm việc). Web đọc tệp đó. Không đặt biến thì kết quả y hệt.
- **Tự dừng** (ô "Tự dừng khi đủ"): dừng khi $n \ge$ cận trên diện tích, hoặc sau 30 giây không thêm bộ nào (và đã chạy ít nhất 5 giây). Đo trên 9 file: mất 2 trên 175 bộ (1,1%), tiết kiệm khoảng 45 giây tổng.
- **Luật dừng kiểu v4 cho Deep + Sparrow** (chế độ "Deep + Sparrow" thường, không phải "nhanh"): web thêm `max_density 0,8478`, `over_cap_seconds 15` và `max_sets` = cận chuồng bồ câu. Đo: `set_000000` 30 bộ trong 39,6 giây thay vì 82,1 giây. `set_000005` 21 bộ trong 24,4 giây thay vì 82,1 giây. `set_000015` 10 bộ trong 24,9 giây thay vì 82,1 giây. Không mất bộ nào.

## 9. Đường đi từ đề đến kết quả (so sánh)

```text
Deep + Sparrow nhanh:
  đề -> [B1 lưới nếu mảnh rất nhỏ] -> B2 baseline -> B3 portfolio (0..10,25 s) -> B4 ép đuôi (..20,5 s)
     -> B5 Sparrow 1 luồng, n+1, n+2 ... (đến 82 s, dừng nếu d(n+1) > 0,8478) -> JSON

v4 + tròn chính xác:
  đề -> V1 n^ -> V2 cận trên ub, hai tầng nếu có tròn
     -> [V1b bộ giải lưới, luồng riêng, nếu n^ >= 150]
     -> V3 Rust: baseline -> portfolio (..4,1 s) -> ép đuôi (..8,2 s)
              -> Sparrow 4 luồng, n+1 ... (mục tiêu d > 0,8478 chỉ 15 s, và n <= ub)
     -> V4 chấm lại hợp lệ -> V5 chọn nhiều bộ nhất -> JSON
```

## 10. Phụ thuộc phần cứng

Kết quả (số bộ) gần như không đổi theo phần cứng. Thời gian chạy và lúc dừng thì đổi.

| Chi tiết | Giá trị | Ảnh hưởng |
|---|---|---|
| Số lõi của máy | máy 16 luồng cho 4 luồng Sparrow | Chế độ B dùng $\mathrm{clamp}(\lfloor \text{CPU}/2 \rfloor, 1, 4)$ luồng (mục 5.5) |
| Vercel | 1 lõi (`os.cpu_count() = 1`) | Chế độ B tự rút còn 1 luồng. Chế độ A luôn 1 luồng |
| Số luồng pha 1 | biến `XEP_THREADS`, mặc định theo số lõi | Ít lõi thì portfolio thử được ít cách xếp hơn trong cùng thời gian |
| Giới hạn hàm Vercel | `maxDuration` 120 giây | Rust dừng ở 82 giây, cộng khởi động, tổng khoảng 85 đến 95 giây |
| Bộ nhớ hàm Vercel | 2 GB, đo tối đa khoảng 535 MB | Còn dư |

Số liệu trên `set_000000`, chế độ v4, mục tiêu 30 bộ (đo trên bản Vercel và trên máy 4 luồng):

| Nơi chạy | Luồng Sparrow | Bộ 30 ra lúc | Bộ 31 | Kết thúc |
|---|---|---|---|---|
| Máy local, 4 luồng | 4 | khoảng 25 giây | vượt ngưỡng 0,8478, thêm 15 giây rồi bỏ | khoảng 40 giây |
| Vercel, 1 lõi | 1 | giây 79,8 | không kịp thử | 85,4 giây (82 giây của Rust cộng khởi động) |

Vì sao khác: ở local, 4 luồng cùng thử một mục tiêu nên bộ 30 ra nhanh. Khi bộ 31 vượt ngưỡng mật độ, luật `over_cap_seconds = 15` cho thêm 15 giây rồi dừng. Trên Vercel chỉ có 1 lõi, nên bộ 30 ra sát hạn 82 giây. Luật "thêm 15 giây" không kịp dùng. Số bộ cuối vẫn là 30 ở cả hai nơi. Chỉ thời gian chạy khác nhau.

**Thử nghiệm Google Cloud Run** (nhánh `cloud-run-backend`, chưa gộp vào `main`). Trang web vẫn ở Vercel. Phần tính chạy ở Cloud Run, dịch vụ `ban-cat-solver`, vùng `asia-southeast1`:

| Cài đặt | Giá trị |
|---|---|
| vCPU, bộ nhớ | 4 vCPU, 4 GiB |
| Đồng thời (`concurrency`) | 1 yêu cầu mỗi bản chạy |
| Thời gian tối đa | 300 giây (v4 cần khoảng 85 giây) |
| Số bản chạy | tối thiểu 0, tối đa 5 |
| Số lõi mà `os.cpu_count()` thấy | 8 (máy chủ thật), nhưng giới hạn là 4 vCPU |
| Gọi không cần đăng nhập | có, CORS mở cho trang Vercel |
| Bộ nhớ đo tối đa | khoảng 200 MB (v4, set_000000) |

Đo v4 trên `set_000000`: một lượt cho 29 bộ trong 82,5 giây (bộ 29 lúc 12,7 giây). Hai lượt cùng lúc cho 30 bộ trong khoảng 55 giây mỗi lượt. Một lượt khác cho 30 bộ trong 81,7 giây. Kết quả dao động theo hạt giống và tải. Chi phí ước tính theo giá công bố (chưa xem hóa đơn thật): khoảng 0,009 USD mỗi lượt 85 giây, và nằm trong mức miễn phí hàng tháng (khoảng 500 lượt).

**Đo 4 vCPU so với 8 vCPU trên Cloud Run** (v4, `set_000000`, mỗi cấu hình 4 đến 5 lượt):

| Cấu hình | Số bộ | Thời gian mỗi lượt | Ghi chú |
|---|---|---|---|
| 4 vCPU, 4 GiB | 30, 30, 29 | 53,8 / 58,3 / 82,5 giây | `set_000005`: 21 bộ trong khoảng 29 giây |
| 8 vCPU, 8 GiB (tự chọn luồng) | 30, 30, 30, 30, 30 | 41,7 / 51,2 / 52,9 / 53,5 / 58,1 giây | `set_000005`: 21 bộ trong khoảng 29 giây |
| 8 vCPU, `XEP_SEP_THREADS=8` | 30, 30, 29 | 58,3 / 71,4 / 82,7 giây | Không nhanh hơn, có phần chậm hơn |

`os.cpu_count()` báo 8 ở cả hai cấu hình, nên số luồng tự chọn $\mathrm{clamp}(\lfloor 8/2 \rfloor, 1, 4) = 4$ không đổi. 8 vCPU nhanh hơn không đáng kể, còn giá mỗi giây gấp đôi. Giữ **4 vCPU, 4 GiB**. Máy local (4 luồng, lõi nhanh) ra bộ 30 lúc khoảng 25 giây, Cloud Run lúc 28 đến 58 giây. Chênh nhau do tốc độ mỗi lõi và dao động hạt giống.

**Hạn mức và giới hạn chi phí** (vùng `asia-southeast1`): hạn mức CPU 200 vCPU, bộ nhớ 400 GiB cho cả vùng. 5 bản chạy × 4 vCPU = 20 vCPU (hoặc × 8 vCPU = 40 vCPU), đều đủ. Dịch vụ đặt `max-instances 5`, `concurrency 1`, nên tối đa 5 người chạy cùng lúc. Biến `RATE_LIMIT_PER_HOUR=20`: mỗi địa chỉ IP chạy tối đa 20 lượt mỗi giờ (đếm trong bộ nhớ của từng bản chạy, nên không chính xác tuyệt đối. Giới hạn cứng là `max-instances`). Quá giới hạn thì trả mã 429.

Trang web có ghi chú ngắn cạnh ô "Chế độ" khi chạy trên Vercel, cho các chế độ Rust nhiều luồng.

## 11. Nguồn

- Gardeyn, Vanden Berghe, Wauters, "Sparrow", 2025: tìm kiếm chồng lấn và hàm phạt (mục 5).
- Egeblad, Nielsen, Odgaard, 2007; Umetani và cộng sự, 2009: Guided Local Search cho xếp mảnh (mục 5.2).
- Gemini Helium: ý tưởng cận chuồng bồ câu (mục 2.4), nhóm chứng minh lại.
- Steiner: diện tích song song của tập lồi (mục 2.1).
- jagua-rs: chỉ mục va chạm (mục 2.6).
