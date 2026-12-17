# glob tìm file đề, subprocess chạy 2 script có sẵn, sys lấy đúng python đang dùng, time đo giờ chạy
import glob, subprocess, sys, time

# Dataset nằm ở thư mục cha của scripts, nên đi lên một cấp bằng ".."
files = sorted(glob.glob("../ITHackathon/**/set_*.json", recursive=True))[:20]
# In số file để chắc chắn tìm thấy đủ 20
print("Chay", len(files), "file")

# Duyệt từng file đề, i là số thứ tự để đặt tên file kết quả
for i, de in enumerate(files):
    # Mỗi file đề có một file kết quả riêng, để xem lại được khi cần
    kq = f"kq_{i:03d}.json"
    # Ghi lại thời điểm bắt đầu, vì đề giới hạn 2 phút mỗi bộ test
    t0 = time.time()
    # Chạy bản xếp như gõ tay trên dòng lệnh. capture_output để lấy chữ in ra, text=True để nhận về dạng chuỗi
    subprocess.run([sys.executable, "xep_hinh.py", de, kq], capture_output=True, text=True)
    # Thời gian xếp tính bằng giây
    giay = time.time() - t0
    # Chạy bộ kiểm tra trên kết quả vừa xếp
    ra = subprocess.run([sys.executable, "kiem_tra.py", de, kq], capture_output=True, text=True)
    # strip() bỏ dấu xuống dòng thừa. In tên file, thời gian và dòng kết quả của bộ kiểm tra
    print(de.split("set_")[-1], f"| {giay:.2f}s |", ra.stdout.strip())
