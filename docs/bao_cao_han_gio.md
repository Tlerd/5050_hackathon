# Giảm rủi ro giới hạn giờ: kết quả đo

Nhóm đo: 30 file chậm nhất (theo `chay_1000_dung_log.jsonl`) cộng set 0, 8, 100. Tổng 33 file, 7 tiến trình, chạy CLI như máy chấm.
Thời gian wall tính từ lúc khởi động tiến trình (gồm import, đọc JSON, ghi file).
Giả lập máy chậm 1,5 và 2 lần bằng cách chia giới hạn giờ cho 1,5 và 2 (73,3 giây và 55 giây). Biên an toàn 5 giây không chia.

| Mức | Bản | Hợp lệ | Rỗng | % vải TB | Wall tối đa (giây) | File chạm hạn |
|---|---|---|---|---|---|---|
| x1.0 | trước | 33/33 | 0 | 74,47% | 110,5 | 1 |
| x1.0 | sau (giảm góc cuối) | 33/33 | 0 | 74,75% | 96,9 | 0 |
| x1.0 | sau (không giảm góc) | 33/33 | 0 | 74,47% | 105,2 | 1 |
| x1.5 | trước | 33/33 | 0 | 67,04% | 74,1 | 26 |
| x1.5 | sau (giảm góc cuối) | 33/33 | 0 | 72,46% | 68,5 | 10 |
| x1.5 | sau (không giảm góc) | 33/33 | 0 | 63,37% | 68,5 | 28 |
| x2.0 | trước | 33/33 | 0 | 52,13% | 55,7 | 30 |
| x2.0 | sau (giảm góc cuối) | 33/33 | 0 | 59,85% | 50,3 | 29 |
| x2.0 | sau (không giảm góc) | 33/33 | 0 | 48,52% | 50,2 | 30 |

Ở mức thường chỉ 2 file khác kết quả: set_000250 (73,8% lên 76,2%) và set_000749 (70,3% lên 77,3%). Các file còn lại giống hệt.
