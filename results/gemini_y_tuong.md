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
