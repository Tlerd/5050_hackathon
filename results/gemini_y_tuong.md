# Ý tưởng từ 3 model qua agy -p (cùng một câu hỏi)

## Gemini (mặc định của agy)
Dưới đây là 8 cải tiến cụ thể, xếp theo thứ tự **hiệu quả kỳ vọng trên công sức cài đặt** giảm dần.

---

### 1. Bỏ ngưỡng dừng cứng `0.8478`, chuyển sang ngưỡng thích ứng theo hình học
* **Cách làm:** Không dừng hẳn khi `d(n+1) > 0.8478`. Hãy dùng ngưỡng này để **cắt giảm ngân sách thời gian** cho lần thử `n+1` (ví dụ chỉ cho tối đa 10–15% thời gian còn lại), hoặc chỉ dừng cứng khi vượt ngưỡng lý thuyết chặt hơn (như `0.907` với hình tròn).
* **Tác dụng trên test ẩn:** Xếp hình tròn đồng nhất đạt mật độ tối đa $\pi / (2\sqrt{3}) \approx 0.9069$. Các mảnh gần chữ nhật hoặc khớp răng cưa cũng dễ vượt `0.8478`. Ngưỡng cứng từ tập training sẽ làm bạn bỏ lỡ bộ hợp lệ trên test ẩn.
* **Rủi ro:** Tốn thêm vài giây vô ích ở cuối mỗi file nếu không đặt giới hạn thời gian phụ cho lần thử `n+1`.
* **Nguồn tham khảo:** Định lý xếp đĩa chặt của Thue / Fejes Tóth (mật độ tối đa $\approx 0.9069$ trên mặt phẳng).

### 2. Hỗ trợ hình tròn nguyên bản (native Circle) và đơn giản hóa đa giác 2 tầng
* **Cách làm:** Biểu diễn hình tròn bằng tâm và bán kính thay vì đa giác 96 cạnh. Hình tròn chỉ cần 1 góc xoay và kiểm tra va chạm $O(1)$ qua `dist^2 < (r1 + r2 + g)^2`. Với đa giác 4–96 đỉnh, dựng thêm một **đa giác bao ngoài bảo toàn** (conservative outer polygon, tối đa 12–16 đỉnh) để lọc nhanh trước khi kiểm tra chính xác 96 đỉnh.
* **Tác dụng trên test ẩn:** Tránh bùng nổ chi phí tính toán khi gặp hình tròn hoặc đa giác 96 đỉnh. Phép đẩy tách (push-out) trong Phase 3 với hình tròn cũng trơn tru và chính xác tuyệt đối.
* **Rủi ro:** Nếu đa giác đơn giản hóa không bao trọn hoàn toàn đa giác gốc, bộ giải sẽ bỏ sót va chạm.
* **Nguồn tham khảo:** `jagua-rs` (Jeroen Gardeyn) — kiến trúc surrogate phân cấp cho kiểm tra va chạm 2D.

### 3. Bổ sung góc xoay theo cạnh (Rotating Calipers) và tinh chỉnh góc liên tục
* **Cách làm:** Ngoài 16 góc cố định (bước $22.5^\circ$), thêm các góc xoay đưa cạnh dài nhất hoặc cạnh của hình chữ nhật bao nhỏ nhất (Minimum-Area Bounding Box) về $0^\circ$ và $90^\circ$. Trong Phase 3 (GLS), cho phép nhiễu góc nhỏ liên tục ($\pm 1^\circ \dots \pm 5^\circ$) khi tối ưu cục bộ.
* **Tác dụng trên test ẩn:** Với mảnh khổng lồ cao gần 1500 mm, 16 góc cố định rất dễ trượt qua góc khả thi duy nhất vừa chiều cao tấm. Căn cạnh giúp các mảnh lớn nằm sát mép tấm và sát nhau hơn.
* **Rủi ro:** Làm vô hiệu hóa bảng tra (cache) tiền tính toán theo 16 góc; cần tính xoay trực tiếp trên tập góc động hoặc tinh chỉnh góc ở bước hậu xử lý.
* **Nguồn tham khảo:** Toussaint (1983), *Solving geometric problems with the rotating calipers*; `sparrow` (Jeroen Gardeyn & Greet Vanden Berghe) cho bước tinh chỉnh xoay trong GLS.

### 4. Nén ngang (Compaction) trước khi chèn bộ `n+1` và chạy đủ 8 luồng đa dạng
* **Cách làm:** Trước khi chèn bộ `n+1`, chạy một bước nén toàn bộ layout `n` về bên trái (giảm chiều dài chiếm dụng thực tế) để gom các khoảng trống nhỏ thành vùng trống lớn ở bên phải. Đồng thời tăng từ 3 luồng lên 8 luồng, mỗi luồng dùng thứ tự sắp xếp mảnh khác nhau (diện tích giảm dần, chiều cao giảm dần, độ lõm, ngẫu nhiên).
* **Tác dụng trên test ẩn:** Khi có mảnh lớn hoặc nhiều mảnh nhỏ phân tán, việc nén layout giúp mở khóa không gian cho bộ `n+1`. Chạy 8 chiến lược song song giảm rủi ro kẹt vào bẫy cục bộ trên cấu trúc hình học lạ.
* **Rủi ro:** Tăng tranh chấp băng thông bộ nhớ nếu các luồng đọc/ghi chung cấu trúc dữ liệu lớn.
* **Nguồn tham khảo:** Gomes & Oliveira (2006), *Solving irregular strip packing problems by hybridising simulated annealing and linear programming* (kỹ thuật compaction).

### 5. Đặt mảnh bằng tiếp xúc trượt (Sliding-contact / Ray-cast) thay cho neo Bounding Box
* **Cách làm:** Trong Phase 1/2, thay vì đặt mảnh tại góc hộp bao (bbox anchor), hãy chiếu tia hoặc tìm kiếm nhị phân (binary search) dọc theo hướng trái/dưới để trượt mảnh sát vào biên các mảnh đã đặt (hoặc cạnh của đa giác bao lồi).
* **Tác dụng trên test ẩn:** Điểm neo hộp bao tạo khoảng chết rất lớn quanh các mảnh chữ L, hình tam giác hoặc mảnh dài nằm chéo. Trượt tiếp xúc giúp Phase 1 đạt mật độ cao ngay từ đầu, giảm áp lực cho Phase 3.
* **Rủi ro:** Tốn thời gian hơn neo hộp bao ở Phase 1; cần giới hạn số hướng trượt và lọc trước bằng AABB.
* **Nguồn tham khảo:** Bennell & Oliveira (2008), *The geometry of nesting problems: A tutorial* (EJOR).

### 6. LNS (Ruin-and-Recreate) và chèn phân cấp theo bản đồ khoảng trống (Void-map)
* **Cách làm:** Khi Phase 3 bị kẹt chồng lấn quá lâu, hãy phá hủy cục bộ: gỡ bỏ 1–2 mảnh lớn đang chồng lấn cùng các mảnh nhỏ xung quanh. Đặt lại mảnh lớn trước vào các vùng trống lớn nhất (tìm bằng lưới khoảng cách hoặc Pole of Inaccessibility của vùng trống), rồi mới nhồi mảnh nhỏ vào khe hở.
* **Tác dụng trên test ẩn:** Rất hiệu quả khi bộ dữ liệu trộn lẫn vài mảnh cực lớn và rất nhiều mảnh tí hon. GLS thông thường hay làm mảnh nhỏ bị kẹt giữa các mảnh lớn và chặn đường thoát.
* **Rủi ro:** Nếu vùng phá hủy quá rộng, thời gian tái tạo sẽ chậm tương đương chạy lại từ đầu.
* **Nguồn tham khảo:** Egeblad, Nielsen & Odgaard (2007), *Fast neighborhood search for two- and three-dimensional nesting problems* (EJOR).

### 7. Xếp khối tuần hoàn (Periodic Super-block Tiling) khi `n` lớn
* **Cách làm:** Nếu ước lượng số bộ `n` lớn (ví dụ $n \ge 6$ hoặc mỗi bộ có nhiều mảnh nhỏ), hãy dùng Phase 3 để tối ưu một **khối lặp gồm 1 hoặc 2 bộ** trên chiều dài ngắn nhất có thể (với chiều cao 1500 mm). Sau đó nhân bản khối này dọc theo 6000 mm, rồi chỉ chạy Phase 1/3 cho phần dư ở cuối tấm.
* **Tác dụng trên test ẩn:** Khi có hàng trăm mảnh nhỏ (ví dụ 40 mảnh $\times$ 15 bộ = 600 mảnh), GLS trên toàn tấm sẽ hội tụ rất chậm. Tối ưu 1–2 bộ (40–80 mảnh) nhanh và chặt hơn nhiều.
* **Rủi ro:** Chu kỳ lặp có thể không khớp đẹp với chiều dài 6000 mm, gây lãng phí ở mép cuối nếu không mở khóa tối ưu lại phần đuôi.
* **Nguồn tham khảo:** Phương pháp xếp dải tuần hoàn (Periodic Strip Packing) trong bài toán cắt gọt 2D công nghiệp.

### 8. Ghép cặp mảnh bù trừ (Pairwise Clustering) trước Phase 1
* **Cách làm:** Trước khi xếp, thử ghép 2 mảnh (cùng loại xoay $180^\circ$ hoặc khác loại) sao cho tỷ lệ `tổng diện tích / diện tích bao lồi (hoặc bbox)` đạt mức cao nhất. Coi cặp này là một khối cứng trong Phase 1/2, rồi tách ra thành từng mảnh độc lập khi vào Phase 3.
* **Tác dụng trên test ẩn:** Các mảnh lõm sâu hoặc vát chéo khi đứng riêng lẻ rất khó xếp ở Phase 1, nhưng khi ghép đôi sẽ tạo thành khối gần chữ nhật dễ lấp đầy.
* **Rủi ro:** Có thể tạo ra khối ghép quá dài hoặc quá cao gần 1500 mm, làm giảm độ linh hoạt.
* **Nguồn tham khảo:** Bennell & Oliveira (2008) — phần kỹ thuật *clustering / pairwise nesting*.

---

### Có nên huấn luyện mô hình ML (Machine Learning) thay cho tinh chỉnh tham số?

* **Không nên dùng ML để đặt mảnh trực tiếp (như RL hay GNN).** Bài toán đòi hỏi độ chính xác hình học tuyệt đối (khe hở 1 mm, đa giác 96 đỉnh) trong ngân sách 82 giây. Mô hình ML huấn luyện trên 1000 file rất dễ gặp lỗi **ngoài phân bố (out-of-distribution)** khi gặp hình tròn, mảnh cực lớn hay số lượng đỉnh khác lạ. Thời gian chạy mô hình cũng làm giảm ngân sách của thuật toán tìm kiếm chính xác.
* **Nên dùng tinh chỉnh tham số tự động (Automated Algorithm Configuration)** như `irace` hoặc `SMAC`/Optuna trên 1000 file training cho các tham số mềm (trọng số phạt GLS, tỷ lệ thời gian Phase 1/3, kích thước cửa sổ LNS). **Tuyệt đối không** dùng kết quả tuning để đặt ngưỡng dừng cứng như `0.8478`.
* **Giải pháp trung dung hiệu quả nhất là chọn chiến lược theo đặc trưng đầu vào (instance-aware dispatch):** Dùng vài quy tắc đơn giản dựa trên kích thước mảnh lớn nhất so với 1500 mm, số lượng mảnh mỗi bộ, độ lồi trung bình và sự hiện diện của hình tròn để tự động bật/tắt tiling, LNS hoặc tinh chỉnh góc ngay lúc chạy.

## Gemini 4 Hydrogen (High)
Dưới đây là 8 cải tiến cụ thể, xếp theo tỷ lệ **hiệu quả kỳ vọng / công sức lập trình**, kèm đánh giá về việc huấn luyện ML.

---

### 8 ý tưởng cải tiến (xếp theo lợi ích / công sức)

#### 1. Bỏ ngưỡng dừng mật độ cứng `0.8478`, thay bằng dừng theo thời gian/trì trệ
* **Việc cần làm:** Bỏ điều kiện dừng cứng ở `0.8478` (vốn chỉ phản ánh 200 file validation). Chỉ dừng sớm khi mật độ vượt trần hình học thực tế (ví dụ `> 0.94`) hoặc khi GLS của bước `n+1` không giảm được overlap sau một ngưỡng lặp/thời gian. Đồng thời kiểm tra lại công thức `A'_i`: phần bo tròn ở góc của phép giãn `g/2` là $\pi (g/2)^2 = \pi g^2 / 4$, không phải $\pi g^2 / 16$ (trên mảnh rất nhỏ, sai số này đáng kể hơn).
* **Lý do hiệu quả trên test ẩn:** Bộ hình tròn đều có thể đạt mật độ xếp khít lý thuyết tới $\pi / (2\sqrt{3}) \approx 0.9069$. Các bộ đa giác khớp nhau hoặc chữ nhật sát khổ cũng dễ vượt `0.85`. Hiện solver mới chỉ tốn 10–22s trên 82s cho phép, nên bạn đang bỏ phí ~60s có thể dùng để thử thêm bộ `n+1`.
* **Rủi ro:** Tốn thời gian thử các ca `n+1` thực sự bất khả thi nếu không có điều kiện dừng theo độ trì trệ (stagnation).
* **Nguồn:** Nguyên lý hình học đóng gói tròn (Thue's theorem) và cơ chế early-stopping theo độ hội tụ trong *Sparrow* (`sparrow` / `jagua-rs`).

#### 2. Hỗ trợ hình tròn nguyên bản (native circle primitive) thay vì rời rạc hóa thành đa giác
* **Việc cần làm:** Biểu diễn hình tròn bằng `(center, radius)` thay vì chuyển thành đa giác 64–96 đỉnh. Kiểm tra va chạm tròn–tròn bằng `dist^2 < (r1 + r2 + g)^2`, tròn–đa giác bằng khoảng cách từ tâm tới đa giác `< r + g`, và biên tấm bằng `[r, L-r] x [r, W-r]` (nhớ biên tấm cần gap = 0). Gán cho hình tròn đúng **1 góc xoay** (bất biến xoay) trong Phase 1/2/3.
* **Lý do hiệu quả trên test ẩn:** Đề bài gợi ý test ẩn có hình tròn. Việc rời rạc hóa thành nhiều đỉnh làm chậm kiểm tra va chạm gấp nhiều lần và làm Phase 1 thử vô ích 16 góc xoay giống hệt nhau.
* **Rủi ro:** Cần viết và kiểm thử riêng hàm khoảng cách + vector đẩy tách (push-out separation) cho cặp tròn–đa giác và tròn–tròn để không sai dấu hoặc sai gap ở biên tấm.
* **Nguồn:** Hình học tính toán chuẩn và kiến trúc primitive/surrogate của `jagua-rs` (Jeroen Gardeyn, KU Leuven).

#### 3. Chọn góc xoay thông minh cho mảnh lớn và xoay liên tục/mịn ở Phase 3
* **Việc cần làm:** Trong Phase 1/2, thay vì cố định 16 góc đều (bước 22.5°) cho mọi mảnh, hãy bổ sung tập góc ứng viên riêng cho 2–3 loại mảnh lớn nhất: các góc xoay theo cạnh dài nhất / bao lồi tối thiểu (rotating calipers), góc làm hình chiếu theo trục Y tối thiểu, và góc giới hạn $\arccos(W / \text{đường kính})$ nếu mảnh gần chạm 1500 mm. Trong Phase 3, thêm bước nhiễu/tinh chỉnh góc liên tục nhỏ ($\pm 0.5^\circ \dots \pm 5^\circ$) hoặc gradient xoay cục bộ khi đẩy tách overlap.
* **Lý do hiệu quả trên test ẩn:** Giải quyết trực tiếp trường hợp "vài mảnh khổng lồ cao gần bằng khổ 1500 mm". Với mảnh dài ~1490–1550 mm, bước nhảy 22.5° có thể bỏ lỡ hoàn toàn khe góc duy nhất đặt vừa tấm hoặc gây lãng phí lớn theo chiều ngang.
* **Rủi ro:** Thêm quá nhiều góc ở Phase 1 sẽ làm chậm bước tham lam; chỉ nên tăng mật độ góc cho vài mảnh lớn nhất và giữ xoay mịn ở Phase 3.
* **Nguồn:** Imamichi, Yagiura & Nagamochi (iterated local search + tối ưu xoay/tịnh tiến liên tục trong 2D irregular packing); cơ chế tối ưu đa góc trong `sparrow`.

#### 4. Khởi tạo nóng đa hạt giống, Ruin-and-Recreate và tận dụng đủ 8 nhân cho `n+1`
* **Việc cần làm:** Thay vì chỉ khởi tạo `n+1` từ một nghiệm `n` tốt nhất trên 3 luồng, hãy dùng đủ 6–8 luồng trên nhiều nghiệm `n` khác nhau (giữ cả nghiệm `n` có phần đuôi gọn hoặc có khoảng trống tập trung). Chèn bộ thứ `n+1` bằng **Ruin-and-Recreate**: chọn vùng thưa nhất hoặc ngẫu nhiên, tháo ~15–25% số mảnh ở vùng đó, chèn mảnh lớn của bộ `n+1` vào trước rồi xếp lại các mảnh đã tháo bằng tham lam + GLS.
* **Lý do hiệu quả trên test ẩn:** Khi có mảnh lớn, nghiệm `n` tối ưu cục bộ thường khóa chặt các mảnh lớn làm tắc hoàn toàn chỗ cho mảnh lớn thứ `n+1`. Ruin-and-Recreate giúp tái cấu trúc vùng khóa cứng, còn chạy 8 luồng giúp tận dụng trọn vẹn quỹ thời gian ~60s đang dư.
* **Rủi ro:** Nếu hết giờ trước khi hồi phục xong phần bị tháo, lời giải tạm bị mất tính hợp lệ; cần luôn lưu riêng nghiệm `n` hợp lệ tốt nhất làm chốt an toàn.
* **Nguồn:** Schrimpf et al. (nguyên lý *Ruin and Recreate*); chiến lược GLS kết hợp tái cấu trúc cục bộ trong `sparrow` (Gardeyn & Wauters).

#### 5. Xếp cụm trước (pre-nesting cặp/nhóm nhỏ) và lát tuần hoàn (periodic strip tiling)
* **Việc cần làm:** Ở bước tiền xử lý (1–3s đầu), thử ghép các cụm nhỏ gồm 2–3 mảnh khớp lõm vào nhau hoặc 1–2 bộ (ví dụ ghép 1 bộ với bản xoay 180° của chính nó) để tạo các "siêu mảnh" (cluster) có diện tích bao lồi/hình chữ nhật ít lãng phí nhất. Khi kích thước mảnh nhỏ (nhiều bộ `n`), tìm một khối tuần hoàn 1 bộ hoặc 2 bộ có chiều rộng ngang `dx` nhỏ nhất vừa khổ 1500 mm, lặp `floor(6000 / dx)` lần rồi dùng Phase 3 xếp nốt phần dư.
* **Lý do hiệu quả trên test ẩn:** Xử lý mạnh hai kịch bản khó: (a) "rất nhiều mảnh nhỏ" (hàng nghìn mảnh khiến GLS toàn cục hội tụ rất chậm), và (b) mảnh lớn có hốc lõm chứa vừa các mảnh nhỏ.
* **Rủi ro:** Khóa cứng thành siêu mảnh ở Phase 3 có thể cản trở việc lấp khe ở biên tấm; vì vậy chỉ dùng cụm/lát tuần hoàn làm một nhánh ứng viên trong portfolio, sau đó vẫn cho Phase 3 tách tự do từng mảnh nếu cần.
* **Nguồn:** Kỹ thuật clustering / meta-shapes và lặp khối (periodic nesting) trong Bennell & Oliveira (*EJOR* survey về 2D irregular packing).

#### 6. Điểm đặt tiếp xúc thực tế (ray-slide / NFP theo cặp loại) thay vì chỉ neo bounding-box ở Phase 1/2
* **Việc cần làm:** Điểm neo theo bounding-box không bao giờ đưa mảnh vào vùng lõm hay áp sát cạnh nghiêng. Bạn có 2 lựa chọn theo độ phức tạp:
  * *Nhẹ và ổn định:* Giữ neo từ bao lồi/hình chữ nhật nhưng thêm bước **ray-slide** (trượt theo X/Y bằng tìm kiếm nhị phân dựa trên hàm va chạm sẵn có cho tới khi chạm khoảng cách 1 mm).
  * *Mạnh hơn:* Vì mỗi bộ chỉ có 6–16 **loại** mảnh, có thể tính và cache **No-Fit Polygon (NFP)** (hoặc Minkowski sum đã giãn gap 1 mm) theo cặp `(type_i, angle_a, type_j, angle_b)` cho các góc phổ biến.
* **Lý do hiệu quả trên test ẩn:** Với đa giác lõm nhiều đỉnh hoặc mảnh lớn méo, placement ban đầu áp sát thực sự giúp giảm mạnh lượng overlap mà Phase 3 phải gỡ khi thêm bộ `n+1`.
* **Rủi ro:** Tự viết NFP tổng quát cho đa giác không lồi tới 96 đỉnh rất dễ gặp lỗi số thực (cạnh trùng, đỉnh suy biến). Nếu thời gian code có hạn, **ray-slide bằng tìm kiếm nhị phân** cho hiệu quả gần tương đương mà không có rủi ro sập hình học.
* **Nguồn:** Bennell & Oliveira (*The geometry of nesting problems: A tutorial*, EJOR); Burke et al. (*Complete and robust no-fit polygon generation*, EJOR).

#### 7. Chỉ mục không gian (spatial hash / BVH) và bao ngoài bảo thủ ít đỉnh cho đa giác 96 đỉnh
* **Việc cần làm:** Nếu Phase 3 vẫn duyệt nhiều cặp mảnh hoặc kiểm tra đa giác 96 đỉnh mỗi bước di chuyển:
  * Dùng **lưới không gian 2D động** (kích thước ô theo cỡ mảnh trung vị) hoặc BVH để truy vấn lân cận trong $O(1)$ khi số mảnh lên hàng nghìn.
  * Tạo trước **đa giác bao ngoài bảo thủ** (ít đỉnh hơn, khoảng 12–20 đỉnh, *chứa chặt* đa giác gốc đã giãn `g/2`) để chạy nhanh Phase 1/2 và giai đoạn đầu của Phase 3, rồi chuyển về đa giác 96 đỉnh chính xác ở giai đoạn tinh chỉnh cuối.
* **Lý do hiệu quả trên test ẩn:** Bảo vệ tốc độ (số bước lặp/giây) khi test ẩn kết hợp nhiều mảnh nhỏ với 96 đỉnh mỗi mảnh—nơi chi phí $O(N \cdot V)$ có thể làm solver chậm đi 10–50 lần.
* **Rủi ro:** Bao ngoài bảo thủ làm tăng nhẹ diện tích ảo, có thể khiến bộ `n+1` khó lọt nếu không chuyển về đa giác chính xác đủ sớm trước khi kết thúc.
* **Nguồn:** Kiến trúc Quadtree + đa phân giải surrogate của `jagua-rs`; kỹ thuật conservative outer polygon simplification (Daniels & Milenkovic).

#### 8. Co giãn tham số không thứ nguyên (dimensionless scaling) theo đặc trưng từng file tại runtime
* **Việc cần làm:** Tại `t = 0`, đo nhanh phân bố đầu vào: số mảnh/bộ, độ lệch kích thước $A_{\max}/A_{\min}$, tỷ lệ cạnh, số đỉnh, và tốc độ đánh giá thực tế (`evals/sec`). Tự động chuẩn hóa: (a) bán kính bước dịch chuyển của GLS theo $\sqrt{A_i}$ và kích thước vùng trống cục bộ, (b) chuyển ngân sách Phase 1 từ tỷ lệ thời gian cứng 10% sang điều kiện **số lần restart không cải thiện**, và (c) chừa ~1–2s cuối để chạy nén đuôi (tail squeeze) trên nghiệm hợp lệ lớn nhất.
* **Lý do hiệu quả trên test ẩn:** Các siêu tham số tinh chỉnh trên tập train dễ hỏng khi gặp phân phối mới (ví dụ bước dịch 20 mm quá lớn cho mảnh bé 15 mm, hoặc quá nhỏ cho mảnh lớn 1400 mm).
* **Rủi ro:** Logic nhánh phức tạp khó kiểm soát; chỉ nên chuẩn hóa tỷ lệ theo $\sqrt{A_i}$, $L, W$ và `evals/sec` thay vì đặt nhiều ngưỡng rời rạc.
* **Nguồn:** Chuẩn hóa bước tìm kiếm theo tỷ lệ mảnh trong `sparrow` và các thuật toán metaheuristic thích nghi theo bài toán (hyper-heuristics trong cắt/xếp 2D).

---

### Có nên huấn luyện mô hình ML thay cho tuning tham số không?

**Kết luận ngắn gọn: Không nên huấn luyện mô hình ML sinh lời giải (như RL, GNN hay mô hình đặt mảnh đầu-cuối); hãy tập trung vào hình học + metaheuristic + tuning tham số không thứ nguyên.**

Lý do cụ thể:
1. **Ràng buộc chính xác tuyệt đối & thời gian thực:** Trên PC 8 nhân CPU với giới hạn 82s và khe hở chính xác 1 mm, mạng nơ-ron không đảm bảo tính khả thi hình học và chi phí suy luận (inference) sẽ cướp trực tiếp ngân sách của hàng trăm nghìn bước GLS.
2. **Nhạy cảm với dịch chuyển phân phối (OOD) trên tập test ẩn:** Đề bài nêu rõ test ẩn có thể chứa hình tròn, nhiều mảnh nhỏ, mảnh khổng lồ, 96 đỉnh—khác với tập train. Chính sách đặt mảnh học từ 1000 file train rất dễ suy giảm mạnh khi gặp dạng hình/tỷ lệ mới, trong khi giải thuật hình học và GLS tổng quát tự nhiên hơn.
3. **Chi phí kỹ thuật:** Nhúng model vào Rust (không mạng lúc chạy) phức tạp, khó debug và khó đánh bại bộ `jagua-rs` + `sparrow` thuần túy.

**Nơi duy nhất dữ liệu 1000 file train có giá trị cao:**
* Dùng các công cụ **tuning tham số ngoại tuyến** (như Optuna, SMAC, irace) trên các **tham số đã chuẩn hóa theo kích thước mảnh** và chọn một **portfolio nhỏ gồm 3–4 cấu hình** bổ trợ nhau cho các chế độ khác nhau (nhiều mảnh nhỏ vs vài mảnh lớn vs nhiều đỉnh).
* Nếu muốn dùng ML rất nhẹ, chỉ nên dùng một bộ phân loại đơn giản (ví dụ cây quyết định nhỏ dựa trên vài đặc trưng hình học) để **phân bổ tỷ lệ luồng/ngân sách** giữa các chiến lược (như tiling vs GLS tự do), kèm cơ chế dự phòng an toàn để việc dự đoán sai chỉ ảnh hưởng nhẹ tới tốc độ chứ không làm mất nghiệm.

## Gemini 4 Neon (High)
Dưới đây là 8 ý tưởng cụ thể, xếp từ cao đến thấp theo tỷ lệ **lợi ích kỳ vọng trên công sức lập trình**. Phần cuối trả lời câu hỏi về huấn luyện mô hình ML so với tinh chỉnh tham số.

---

### 8 ý tưởng tăng số bộ hoàn chỉnh và độ ổn định trên test ẩn

#### 1. Bỏ ngưỡng dừng mật độ cứng `0.8478` và sửa công thức giãn diện tích
- **Cách làm**: Bỏ điều kiện dừng `d(n+1) > 0.8478`. Chỉ dừng sớm theo cận vật lý tuyệt đối $n \sum A_i > L \cdot W$. Kết thúc lượt thử `n+1` khi hết thời gian hoặc khi độ chồng lấn tốt nhất không giảm sau $K$ vòng lặp. Nếu vẫn dùng diện tích giãn để theo dõi, hãy sửa số hạng $\pi g^2/16$ thành $\pi g^2/4$ (bán kính giãn là $g/2$).
- **Tại sao giúp cho test ẩn**: Mật độ xếp lục giác của hình tròn đạt tới $\pi/(2\sqrt{3}) \approx 0.9069$. Tập chi tiết hình chữ nhật hoặc tập gồm chi tiết lớn kèm chi tiết nhỏ chèn khe dễ vượt $0.88$. Ngưỡng `0.8478` sẽ cắt nhầm các lời giải `n+1` hợp lệ trên test ẩn.
- **Rủi ro**: Tốn thêm thời gian ở lượt `n+1` thực sự vô nghiệm trên file bình thường. Hãy giới hạn bằng ngưỡng chững vòng lặp (stagnation timeout) thay vì ngưỡng mật độ cố định.
- **Nguồn tham khảo**: Định lý Thue về mật độ xếp đĩa cực đại ($\approx 0.9069$) và công thức Steiner cho diện tích hình giãn song song.

#### 2. Dùng toàn bộ 8 nhân CPU cho danh mục tìm kiếm đa dạng (parallel portfolio) ở Pha 3
- **Cách làm**: Tăng số luồng thử `n+1` từ 3 lên 7–8 luồng. Hủy ngay toàn bộ luồng khác khi có 1 luồng đạt chồng lấn bằng 0. Phân bổ chiến lược khác nhau cho từng luồng: 3 luồng khởi động nóng từ các bố cục `n` bộ tốt nhất, 2–3 luồng chèn mới hoàn toàn `n+1` bộ (ưu tiên chi tiết lớn trước), và 2 luồng dùng phá-dựng lại hoặc lát định kỳ.
- **Tại sao giúp cho test ẩn**: Khi tập test ẩn có chi tiết gần chạm khổ 1500 mm, bố cục `n+1` bộ thường cần cấu trúc toàn cục khác hẳn bố cục `n` bộ. Khởi động đa dạng giúp thoát bẫy cực trị cục bộ và giảm mạnh phương sai thời gian chạy.
- **Rủi ro**: Nghẽn bộ nhớ đệm L3 nếu các luồng sao chép quá nhiều dữ liệu hình học. Hãy chia sẻ dữ liệu đa giác chỉ đọc qua `Arc` và giữ trạng thái riêng mỗi luồng thật gọn.
- **Nguồn tham khảo**: Huberman, Lukose & Hogg (1997), *Science* (algorithm portfolios) và kiến trúc tìm kiếm song song của `JeroenGar/sparrow`.

#### 3. Hỗ trợ nguyên bản hình tròn và dùng kỹ thuật giãn `g/2` kết hợp nới khổ tấm
- **Cách làm**: Lưu hình tròn trực tiếp bằng `(tâm, bán kính)` thay vì xấp xỉ thành đa giác nhiều đỉnh. Cộng sẵn $g/2 = 0.5\text{ mm}$ vào bán kính hình tròn và giãn biên mọi đa giác ra ngoài $0.5\text{ mm}$ một lần lúc nạp file, đồng thời nới tấm ảo thành $(6000 + g) \times (1500 + g)$. Bỏ toàn bộ vòng lặp xoay cho hình tròn và dùng kiểm tra va chạm đường tròn $O(1)$ cùng điểm tiếp xúc tiếp tuyến trong Pha 1/2.
- **Tại sao giúp cho test ẩn**: Xấp xỉ hình tròn bằng đa giác 64–96 đỉnh làm chậm kiểm tra va chạm hàng chục lần và lãng phí 16 góc xoay vô ích. Kỹ thuật nới tấm ảo đảm bảo khe hở với mép tấm đúng bằng 0 mm, rất quan trọng khi chi tiết lớn cao gần 1500 mm.
- **Rủi ro**: Giãn đa giác ở góc nhọn bằng cách kéo dài cạnh (miter) có thể làm phồng quá mức. Hãy vát góc (bevel) hoặc bo cung ngắn ở đỉnh nhọn, rồi xác nhận lời giải cuối bằng khoảng cách chính xác.
- **Nguồn tham khảo**: `JeroenGar/jagua-rs` (xử lý hình học và vòng tròn đại diện) và Hifi & M'Hallah (2009), *Advances in Operations Research* (tổng quan xếp hình tròn).

#### 4. Thêm góc đặc trưng theo từng chi tiết (Pha 1/2) và xoay liên tục (Pha 3)
- **Cách làm**: Ở Pha 1/2, bổ sung vào 16 góc cố định các góc riêng của từng loại chi tiết: góc cho chiều cao hộp bao nhỏ nhất (rotating calipers), góc làm cạnh dài nhất song song trục $0^\circ/90^\circ/180^\circ/270^\circ$, và chia mịn hơn (36–72 góc) cho chi tiết có đường kính lớn hơn $0.65 \times 1500\text{ mm}$. Ở Pha 3, cho phép nhiễu góc xoay liên tục $\Delta\theta$ giảm dần theo thời gian kèm bước nhảy $90^\circ/180^\circ$.
- **Tại sao giúp cho test ẩn**: Một chi tiết dài 1495 mm đặt nghiêng $11^\circ$ trong file gốc có thể vượt quá 1500 mm ở cả 16 góc cố định (bước $22.5^\circ$) và không thể xếp được. Xoay liên tục ở Pha 3 còn giúp các cạnh nghiêng áp sát hoàn toàn vào nhau.
- **Rủi ro**: Tăng số góc làm chậm Pha 1/2 nếu áp dụng đại trà. Chỉ dùng tập góc mịn cho chi tiết lớn hoặc thuôn dài ở Pha 1/2, còn chi tiết nhỏ giao cho Pha 3 tinh chỉnh.
- **Nguồn tham khảo**: Freeman & Shapira (1975), *Communications of the ACM* (rotating calipers) và Gardeyn, Wauters & Vanden Berghe (2025), *Sparrow* (`JeroenGar/sparrow`).

#### 5. Lát dải tuần hoàn theo khối `k` bộ ($k = 1, 2$) rồi ép phần đuôi
- **Cách làm**: Tận dụng chính bộ giải Sparrow của bạn ở chế độ xếp dải (cao 1500 mm, nén chiều dài $L_k$) cho $k=1$ bộ và $k=2$ bộ, có thể bật điều kiện biên tuần hoàn theo trục $x$ ($x \bmod L_k$). Lặp khối tối ưu dọc theo chiều dài 6000 mm nhiều lần nhất có thể. Sau đó chạy Pha 3 trên toàn tấm (hoặc trên vùng đuôi) để ép thêm 1–2 bộ vào khoảng trống còn lại.
- **Tại sao giúp cho test ẩn**: Khi tập test có nhiều chi tiết nhỏ ($n = 30\text{--}150$ bộ, hàng nghìn mảnh), GLS toàn tấm quá chậm và khó hội tụ. Tối ưu một khối 1–2 bộ chỉ có 9–80 mảnh nên chạy nhanh hơn 50 lần và giữ mật độ cao đồng đều trên suốt 6000 mm. Cách này cũng tìm ra cặp gài khít tối ưu cho chi tiết lớn.
- **Rủi ro**: Khi tổng số bộ nhỏ ($n \le 5$), bố cục tối ưu thường không tuần hoàn do ảnh hưởng của hai đầu tấm. Hãy chạy lát khối như một nhánh trong danh mục song song thay vì thay thế tìm kiếm toàn tấm.
- **Nguồn tham khảo**: Elkeran (2013), *European Journal of Operational Research* (ghép cụm và xếp lồng) và chế độ nén chiều dài dải của `JeroenGar/sparrow`.

#### 6. Tách tầng theo kích thước: giải khung chi tiết lớn trước, chèn chi tiết nhỏ sau
- **Cách làm**: Khi tỷ lệ diện tích $A_{\max}/A_{\min}$ lớn (ví dụ $> 15$), chia mỗi bộ thành nhóm lớn (chiếm 70–80% diện tích bộ hoặc có kích thước gần khổ tấm) và nhóm nhỏ. Khi thử `n+1` bộ, tạm tháo nhóm nhỏ để Pha 3 tách va chạm toàn bộ khung chi tiết lớn trước. Sau đó chèn tham lam nhóm nhỏ vào các hốc trống và chỉ chạy GLS toàn bộ nếu vẫn còn chồng lấn.
- **Tại sao giúp cho test ẩn**: Nếu file ẩn trộn vài chi tiết khổng lồ với hàng chục chi tiết tí hon, GLS chuẩn sẽ lãng phí phần lớn bước dịch chuyển vào các mảnh nhỏ trong khi các mảnh lớn bị kẹt cứng. Giải khung lớn trước mở đường cho chi tiết lớn sắp xếp lại toàn cục.
- **Rủi ro**: Nếu cắt ngưỡng quá gắt, khung lớn có thể không chừa đủ hốc cho các chi tiết cỡ trung. Chỉ kích hoạt chế độ hai tầng khi độ chênh lệch kích thước thực sự cao và giữ lại một nhánh luồng chạy toàn bộ bình thường.
- **Nguồn tham khảo**: Bennell & Oliveira (2009), *Journal of the Operational Research Society* và Gomes & Oliveira (2006), *EJOR* (xếp thứ tự theo kích thước kết hợp tối ưu lai).

#### 7. Đơn giản hóa bao ngoài bảo toàn và cây BVH cạnh cho đa giác nhiều đỉnh
- **Cách làm**: Với đa giác có hơn 20 đỉnh, tính sẵn hai cấu trúc một lần cho mỗi loại chi tiết: một đa giác bao ngoài đơn giản hóa (12–16 đỉnh, chứa trọn đa giác gốc) làm tầng lọc trung gian giữa vòng tròn đại diện và kiểm tra chính xác, cùng một cây AABB/BVH cho các cạnh (hoặc phân rã lồi Hertel-Mehlhorn) để tính giao cắt chính xác.
- **Tại sao giúp cho test ẩn**: Đa giác 48–96 đỉnh đẩy chi phí kiểm tra va chạm và độ sâu xuyên thấu lên $O(V_1 V_2)$, làm giảm mạnh số vòng lặp Pha 3 trong ngân sách 82 giây. Tầng lọc trung gian và BVH giữ tốc độ vòng lặp ổn định ngay cả trên chi tiết cong nhiều đỉnh.
- **Rủi ro**: Đa giác bao ngoài quá thô sẽ lấp mất các hốc lõm và cản trở việc gài chi tiết. Hãy giới hạn phần diện tích phồng thêm tối đa 2–3% và luôn chuyển sang hình học chính xác ở giai đoạn tách cuối.
- **Nguồn tham khảo**: `JeroenGar/jagua-rs` (fail-fast CDE và đơn giản hóa bảo toàn) và Hertel & Mehlhorn (1983) (phân rã đa giác lồi nhanh).

#### 8. Thay neo hộp bao (bounding box) bằng lấy mẫu hốc trống QuadTree và di dời toàn cục
- **Cách làm**: Ở Pha 1/2, thay các điểm neo từ góc hộp bao bằng lưới chiếm chỗ hoặc `QuadTree` để lấy mẫu điểm trong các vùng trống (kể cả hốc lõm và khe tam giác), rồi trượt tìm tiếp xúc chính xác bằng tìm kiếm nhị phân hoặc hạ tọa độ. Ở Pha 3, thêm bước di dời toàn cục (chọn chi tiết đang chồng lấn, lấy mẫu các vị trí ít chồng lấn nhất trên toàn tấm rồi tinh chỉnh cục bộ) và bước phá-dựng lại một cụm nhỏ đang kẹt.
- **Tại sao giúp cho test ẩn**: Neo theo hộp bao chỉ tạo lưới vuông cho hình tròn (tối đa ~78.5% thay vì ~90.7%) và bỏ qua hoàn toàn khoảng trống bên trong hình lõm hoặc cạnh chéo. Di dời toàn cục giúp chi tiết lớn nhảy qua vật cản thay vì bị lực đẩy cục bộ khóa chặt.
- **Rủi ro**: Độ phức tạp lập trình cao nhất trong 8 mục và dễ làm chậm mỗi bước nếu lấy mẫu quá dày. Hãy giới hạn số điểm lấy mẫu mỗi bước và đo trực tiếp số vòng lặp trên giây sau khi sửa.
- **Nguồn tham khảo**: `JeroenGar/sparrow` (`sample_eval` và `zoom_eval`), `JeroenGar/jagua-rs` (`QuadTree`), và Burke, Hellier, Kendall & Whitwell (2006), *Operations Research*.

---

### Huấn luyện ML hay tinh chỉnh tham số (parameter tuning)?

**Kết luận ngắn: Không nên huấn luyện mô hình ML (RL, GNN, mạng chọn vị trí). Hãy đầu tư vào cải tiến hình học ở trên kèm tinh chỉnh tham số có hệ thống.**

- **Rủi ro lệch phân phối (OOD) quá lớn**: Bộ test ẩn cố tình khác bộ huấn luyện (hình tròn, nhiều chi tiết nhỏ, chi tiết gần bằng khổ tấm, nhiều đỉnh). Mô hình học máy dễ học tủ phân phối của 1000 file công khai và tụt chất lượng mạnh khi gặp trường hợp mới.
- **Hình học chính xác quyết định kết quả**: Mục tiêu đòi hỏi sai số khe hở 1 mm. Mạng nơ-ron không đảm bảo được tính khả thi hình học nên vẫn phải gọi bộ tìm kiếm hình học ở phía dưới.
- **Chi phí suy luận làm giảm số vòng lặp**: Trong Rust, một bước kiểm tra va chạm và dịch chuyển chỉ tốn vài micro giây. Chèn suy luận ML vào vòng lặp trong làm giảm tốc độ tìm kiếm nhiều lần, thường gây lỗ số bộ so với tìm kiếm nhanh thuần hình học.
- **Cách làm hiệu quả hơn nhiều**:
  1. Tự sinh thêm 30–50 file kiểm thử tổng hợp mô phỏng các ca cực đoan (toàn hình tròn, chi tiết cao 1495 mm, đa giác 96 đỉnh, bộ 40 chi tiết siêu nhỏ).
  2. Dùng công cụ tinh chỉnh tự động ngoại tuyến (như `irace` hoặc Optuna) tối ưu siêu tham số (tỷ lệ thời gian Pha 1/2, hệ số suy giảm trọng số GLS, xác suất bước nhảy) trên **cả** tập validation công khai lẫn tập tổng hợp cực đoan để tránh quá khớp.
  3. Dùng một bộ điều phối theo luật đơn giản (tính 4–5 đặc trưng hình học trong chưa tới 1 ms như $A_{\max}/A_{\min}$, đường kính cực đại, tỷ lệ hình tròn, ước lượng số bộ) để chia số luồng trong 8 nhân cho các chiến lược tương ứng (lát định kỳ, tách tầng lớn-nhỏ, hay GLS toàn tấm). Nguồn tham khảo cho tinh chỉnh tham số tự động: López-Ibáñez et al. (2016), *Operations Research Perspectives* (`irace`).
