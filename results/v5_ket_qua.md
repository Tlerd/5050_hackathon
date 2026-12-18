# Kết quả v5: các ý còn lại và công thức mới từ agy

Mọi phép đo dùng cùng 44 file: 36 file trong `tests/cuc_doan`, 6 file trong `tests/test_tron`, `set_000000` và `set_000005`.
Đối chứng là bản ngưỡng mềm 3 luồng (`results/v4_base_softcap.txt`).
Mọi kết quả đều hợp lệ theo `python/kiem_tra.py`. Mỗi lần đo chạy tối đa 2 file song song, để không quá 7 nhân.

## 1. Hai ý còn chưa làm

| Ý | Cách làm | Kết quả | Quyết định |
|---|---|---|---|
| Tách tầng mảnh lớn và nhỏ | Mỗi 3 vòng: tách riêng các mảnh lớn của mọi bộ, rồi chèn lại toàn bộ mảnh nhỏ | File tròn nhiều cỡ: +2 bộ ở cả 3 seed. File lõm L/T: −1 bộ ở 1/3 seed | Bật, nhưng chỉ khi file có hình tròn |
| Phá và dựng lại theo vùng | Mỗi 2 vòng: xóa mảnh trong một cửa sổ chiếm 20% tấm, rồi chèn lại | Ngang bằng đối chứng (+1 và −1) | Tắt (giữ như cũ) |

Số bộ cộng qua 3 seed trên các file có thay đổi:

| File | Đối chứng | Tách tầng | Phá và dựng lại |
|---|---|---|---|
| cd_lom_1 | 18 | 17 | 18 |
| cd_tron_deu_2 | 74 | 73 | 75 |
| cd_tron_tron_0 | 309 | 315 | 309 |
| cd_tron_tron_3 | 275 | 277 | 274 |

Lần chạy đầu trên 44 file: tách tầng đổi kết quả ở 6 file, và phá và dựng lại chỉ đổi ở 1 file. Mọi file khác giữ nguyên số bộ.

## 2. Công thức mới từ 3 model agy

Câu hỏi nằm ở `results/agy_cau_hoi_v5.txt`. Câu trả lời đầy đủ nằm ở `results/agy_tra_loi_v5.md`.

| Ý | Model nào nêu | Đã thử | Kết quả | Quyết định |
|---|---|---|---|---|
| Hạ ngưỡng bật lát lưới từ 150 xuống 6 | Gemini, Hydrogen, Neon | Có, bằng số liệu đo v4 | Dưới 150 bộ, lát lưới chỉ thắng 1/36 file (+1). Chạy song song còn làm mất 1 bộ ở cd_lom_1, vì chia CPU | Giữ 150 |
| Lưới k hàng giãn đều sát hai mép | Hydrogen, Neon | Có | Không tăng ở hình tròn r = 150–740 (ví dụ r = 300: 18 so với 22 bộ của Rust) | Bỏ |
| Trần mật độ theo độ lồi và bề rộng | Gemini, Neon | Có, đánh giá offline | Số file mà mật độ đạt được vượt trần: cố định 0.8478 có 1/200 và 15/44. Gemini có 0/200 và 17/44. Neon có 35/200 và 20/44 | Giữ 0.8478 |
| Dừng sớm theo tốc độ giảm chồng lấn | Gemini, Hydrogen, Neon | Chưa | Cần ghi lại đường giảm chồng lấn của các lần chạy trước | Để sau |
| Điểm số đặt mảnh theo khoảng trống bị nhốt sau biên phải | Hydrogen, Neon | Chưa | Pha 1/2 chỉ chiếm 10% thời gian, nên lợi ích dự kiến nhỏ | Để sau |
| Ghép cặp mảnh lõm thành khối | Gemini, Hydrogen, Neon | Chưa | — | Để sau |
| Khởi tạo bằng tấm kéo dài rồi co lại | Neon | Chưa | — | Để sau |
| Điểm neo tiếp tuyến cho hình tròn, neo ở đỉnh lõm | Hydrogen, Neon | Chưa | — | Để sau |

## 3. Bản giải hiện tại

`tools/giai_v4.py` chạy:

- **Rust + Sparrow:** ngưỡng mềm 0.8478 và 15 s. Số luồng tự chọn theo CPU.
- **Tách tầng:** chỉ bật khi file có hình tròn.
- **Lát lưới:** chạy song song khi số bộ ước tính từ 150 trở lên.

Chương trình giữ kết quả hợp lệ có nhiều bộ hơn.
