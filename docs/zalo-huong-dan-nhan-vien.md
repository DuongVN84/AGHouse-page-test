# Hướng dẫn nhân viên: Zalo & CSKH

Menu **Zalo & CSKH** chỉ có khi mở website qua máy chủ (http://localhost:8088). Quyền do quản trị cấp ở trang Phân quyền.

## Hộp thư

- Danh sách bên trái: **Đang mở**, **Chưa đọc**, **Của tôi** (được phân công cho mình), **Đã đóng**. Trang tự cập nhật mỗi 5 giây.
- Bấm một hội thoại để đọc. Cột phải cho biết khách thuê phòng nào, còn nợ bao nhiêu, sự cố đang xử lý.
- Nhãn màu trên đầu hội thoại cho biết có trả lời được không (quy định của Zalo):
  - **Trong 48 giờ**: trả lời miễn phí.
  - **Quá 48 giờ**: vẫn trả lời được đến hết 7 ngày kể từ lần cuối khách nhắn.
  - **Quá 7 ngày**: không trả lời được; chờ khách nhắn lại hoặc gửi tin mẫu.
- Nút trả lời nhanh nằm trên ô soạn tin. **Ctrl+Enter** để gửi. Dấu ✓ là Zalo đã nhận, ✓✓ là khách đã xem.
- Phân công người phụ trách, gắn nhãn và **Đóng hội thoại** khi đã xong. Khách nhắn lại thì hội thoại tự mở lại.

## Liên kết khách với Zalo

Khách đã liên kết thì nhận hoá đơn qua Zalo (rẻ hơn) và khi khách nhắn, nhân viên thấy ngay hồ sơ.

1. Trang **Liên kết khách** → chọn khách → **Tạo mã**.
2. Bấm **Sao chép**, gửi nội dung cho khách (SMS, in trên phiếu thu, hoặc đọc trực tiếp).
3. Khách quan tâm OA và nhắn `#AG 123456`. Hệ thống tự liên kết và trả lời khách.

Nếu khách tự chia sẻ số điện thoại với OA và số đó trùng hồ sơ, liên kết ở trạng thái **Chờ xác nhận**. Kiểm tra đúng người rồi bấm **Xác nhận**. Không chắc chắn thì đừng xác nhận: thông báo công nợ sẽ đi tới tài khoản đó.

Khách nhắn `#AG TAT` để tắt thông báo, `#AG BAT` để bật lại. Nhân viên không bật lại thay khách được.

## Thông báo tự động

- Hệ thống tự lập danh sách: hoá đơn mới, nhắc trước hạn, quá hạn, hợp đồng sắp hết hạn… Mọi tin nằm ở tab **Chờ duyệt**, **chưa gửi cho khách**.
- Xem lại, tích chọn, bấm **Duyệt gửi**. Hộp xác nhận cho biết số tin và chi phí ước tính.
- Tin chỉ gửi trong khung giờ cho phép. Ngay trước khi gửi, hệ thống kiểm tra lại: hoá đơn đã thu đủ hay đã huỷ thì tin nhắc tự huỷ. Số tiền trong tin luôn là số mới nhất.
- Tab **Lỗi**: đọc lý do. Lỗi *không rõ kết quả* có thể khách đã nhận; kiểm tra trên Zalo trước khi bấm **Gửi lại**.
- **Huỷ** chỉ áp dụng cho tin chưa gửi.

## Khi có sự cố

- Dải vàng hoặc đỏ đầu trang cho biết: chưa kết nối OA, worker không chạy, Zalo thu hồi quyền, hết ngân sách. Báo quản trị.
- Website vẫn dùng bình thường khi Zalo lỗi; tin chờ trong hàng đợi và gửi khi khắc phục xong.
