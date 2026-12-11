# Hướng dẫn sử dụng module Zalo & CSKH

Làm theo thứ tự:

- Phần A–B: chế độ **giả lập**, để tập dùng. Không tốn tiền, không ai nhận được tin.
- Phần C: việc hằng ngày của nhân viên.
- Phần D: chuyển sang Zalo OA thật.

Tài liệu kỹ thuật: [zalo-integration.md](zalo-integration.md). Bản rút gọn cho nhân viên: [zalo-huong-dan-nhan-vien.md](zalo-huong-dan-nhan-vien.md).

> **Kênh Telegram:** menu nay tên là **CSKH (Zalo/Telegram)**. Quản trị chọn một trong hai kênh ở trang Kết nối và cài đặt. Hướng dẫn cho Telegram nằm ở [telegram-huong-dan-su-dung.md](telegram-huong-dan-su-dung.md). Khi Zalo là kênh đang dùng, mọi bước dưới đây giữ nguyên.

---

## A. Chuẩn bị (quản trị, làm một lần)

### Bước 1. Khởi động

1. Chạy **start-database.cmd** như mọi ngày.
2. Chạy **start-zalo.cmd**.
   - Cửa sổ hiện dòng "Zalo worker: che do MOCK" là đã chạy.
   - Để nguyên cửa sổ đó, không đóng.
3. Mở http://localhost:8088 và đăng nhập bằng tài khoản quản trị.
   - Menu bên trái có thêm **💬 Zalo & CSKH** với 4 mục con.
   - Menu này chỉ có khi chạy qua máy chủ. Bản trên GitHub Pages không có.

### Bước 2. Kết nối OA (giả lập)

1. Vào **Zalo & CSKH → Kết nối và cài đặt**.
2. Bấm **Kết nối Zalo OA**, rồi bấm **Mở trang Zalo**.
3. Tab mới hiện trang "Zalo GIA LAP – Cap quyen". Bấm **Cho phep**.
4. Quay lại trang cài đặt. Sau vài giây:
   - **Trạng thái** chuyển thành **Đã kết nối**;
   - **Worker** hiện "✅ đang chạy".

### Bước 3. Nhập mẫu tin ZBS

Bảng **Mẫu tin ZBS** có mỗi dòng là một loại thông báo. Làm lần lượt từng dòng:

1. **Mã mẫu**
   - Chế độ giả lập: nhập số bất kỳ, ví dụ `1001`.
   - Mã bắt đầu bằng `9` sẽ giả làm mẫu "Zalo đang duyệt".
2. **Tham số**: mỗi dòng một tham số, dạng `tên_trên_Zalo = biến`. Ví dụ cho "Thông báo hoá đơn":

   ```text
   ten_khach = customer_name
   phong = room_code
   thang = billing_month
   so_tien = total_amount
   han = due_date
   ```

   - Các biến có sẵn được liệt kê ngay trên bảng.
   - Giá trị không phải tên biến được gửi nguyên văn, như một hằng số.
   - Thiếu số liệu cho một biến (ví dụ hoá đơn chưa có hạn thanh toán): tin bị giữ lại với lỗi "Thiếu số liệu", không gửi.
3. **Gửi qua Zalo đã liên kết**: chỉ tích khi mẫu đó được Zalo cho gửi theo UID. Gửi theo UID rẻ hơn gửi theo SĐT.
4. Bấm **Lưu** ở dòng đó. Vài giây sau, cột **Trạng thái trên Zalo** hiện "Đã duyệt" kèm đơn giá.

### Bước 4. Quy tắc và giờ gửi

1. Bảng **Quy tắc thông báo**:
   - **Số ngày**: số âm là trước hạn, số dương là sau hạn. Ví dụ −3 là nhắc 3 ngày trước hạn.
   - **Cách nhau**, **Tối đa**: dùng cho tin nhắc quá hạn.
   - **Cần duyệt**: nên **giữ tích ở mọi dòng**. Bỏ tích thì tin tự gửi, không qua nhân viên.
2. Khung **Thông báo tự động**:
   - Đặt giờ gửi, trong khoảng 7–22 giờ (Zalo chặn tin ban đêm).
   - Đặt **Ngân sách/tháng**.
   - Sửa **Tên OA** và các câu **Trả lời nhanh**, mỗi dòng một câu.
3. Tích **Bật thông báo tự động**, rồi bấm **Lưu cài đặt**.

Hệ thống chỉ lập thông báo cho hoá đơn và hợp đồng phát sinh **sau** lúc bật. Các tháng cũ không được gửi lại.

### Bước 5. Gửi thử

Trong khung **Gửi thử**:

1. Nhập số điện thoại.
2. Chọn mẫu.
3. Bấm **Gửi thử**. Kết quả hiện ngay bên dưới.

Gửi thử chỉ tới được **quản trị viên OA**, vì đó là quy định của Zalo. Nếu gặp lỗi **−127**:

- **Ở chế độ giả lập:** chỉ số **0900000000** được coi là quản trị viên. Có hai cách:
  - nhập số 0900000000; hoặc
  - thêm dòng `"mock_admin_phone": "849xxxxxxxx"` (số của mình, viết dạng 84…) vào mục `"zalo"` của `server\config.local.json`, rồi chạy lại start-zalo.cmd.

  Đây vẫn là giả lập: điện thoại **không nhận được tin**.
- **Với OA thật:** thêm tài khoản Zalo của số đó làm quản trị viên hoặc người thử nghiệm của ứng dụng trên developers.zalo.me.

### Bước 6. Cấp quyền cho nhân viên

Vào **Phân quyền**, sửa vai trò hoặc từng người, ở dòng **Zalo & CSKH**:

| Quyền | Được làm |
|---|---|
| Xem | Đọc hộp thư, danh sách thông báo, liên kết |
| Thêm | Trả lời khách, tạo mã liên kết, ghép hội thoại với khách |
| Sửa | Phân công, gắn nhãn, đóng hội thoại; duyệt và gửi lại thông báo; xác nhận liên kết |
| Xoá | Huỷ thông báo chưa gửi, gỡ liên kết |

Kết nối OA, mẫu tin, quy tắc, ngân sách và gửi thử luôn chỉ quản trị làm được.

---

## B. Tập dùng với khách giả lập

Ở chế độ giả lập không có khách thật nhắn tới. Để giả một khách nhắn cho OA, mở PowerShell và chạy:

```powershell
$b = [Text.Encoding]::UTF8.GetBytes('{"uid":"khach01","text":"Chào shop, phòng còn trống không?"}')
Invoke-RestMethod http://localhost:8091/mock/user-message -Method POST -ContentType 'application/json; charset=utf-8' -Body $b
```

- Tin hiện trong **Hộp thư** sau vài giây.
- Muốn giả nhiều khách: đổi `khach01` thành tên khác.
- Muốn thử liên kết: đổi `text` thành `#AG 123456`, trong đó `123456` là mã tạo ở Bước 8.

---

## C. Sử dụng hằng ngày (nhân viên)

### Bước 7. Hộp thư (Zalo & CSKH → Hộp thư)

1. **Cột trái** là danh sách hội thoại.
   - Lọc được theo **Đang mở / Chưa đọc / Của tôi / Đã đóng**, có ô tìm kiếm.
   - Trang tự cập nhật mỗi 5 giây.
2. **Bấm vào một hội thoại.**
   - Cột giữa: tin nhắn.
   - Cột phải: khách thuê phòng nào, còn nợ bao nhiêu, sự cố đang mở.
3. **Nhãn màu** trên đầu hội thoại cho biết còn trả lời được không:
   - **Xanh:** khách nhắn trong 48 giờ qua, trả lời miễn phí.
   - **Vàng:** vẫn trả lời được đến hết ngày thứ 7 kể từ lần cuối khách nhắn.
   - **Xám:** quá 7 ngày, Zalo không cho trả lời. Chờ khách nhắn lại.
4. **Gửi trả lời:** gõ nội dung hoặc bấm một câu trả lời nhanh, rồi bấm **Gửi** (hoặc Ctrl+Enter).
   - ⏳ là đang gửi.
   - ✓ là Zalo đã nhận.
   - ✓✓ là khách đã xem.
5. **Theo dõi hội thoại:**
   - Chọn người phụ trách.
   - Gắn **Nhãn**, cách nhau bằng dấu phẩy.
   - Xong việc thì bấm **Đóng hội thoại**. Khách nhắn lại thì hội thoại tự mở lại.

### Bước 8. Liên kết khách (Zalo & CSKH → Liên kết khách)

Khách đã liên kết thì nhận thông báo qua Zalo (rẻ hơn gửi theo SĐT), và nhân viên thấy ngay hồ sơ khi khách nhắn. Có 3 cách liên kết:

1. **Mã liên kết (khuyên dùng)**
   1. Mở tab **Chưa liên kết**, chọn khách, bấm **Tạo mã**, rồi **Sao chép**.
   2. Gửi nội dung đó cho khách: qua SMS, in trên phiếu thu, hoặc đọc trực tiếp.
   3. Khách quan tâm OA và nhắn `#AG 123456`. Hệ thống tự liên kết và trả lời khách.
   4. Mã chỉ dùng một lần, hết hạn sau 7 ngày.
2. **Khách chia sẻ số điện thoại với OA**
   - Nếu số trùng hồ sơ, liên kết nằm ở tab **Chờ xác nhận**.
   - Kiểm tra đúng người rồi mới bấm **Xác nhận**: thông báo công nợ sẽ đi tới tài khoản đó.
3. **Ghép tay trong Hộp thư**
   - Dùng ô "Tìm và ghép tay" ở cột phải.
   - Chỉ làm khi chắc chắn đúng người.

Khách nhắn `#AG TAT` để tắt thông báo, `#AG BAT` để bật lại. Nhân viên không bật lại thay khách được.

### Bước 9. Thông báo tự động (Zalo & CSKH → Thông báo tự động)

1. **Hệ thống tự lập danh sách mỗi phút:** hoá đơn mới, nhắc trước hạn, quá hạn, hợp đồng sắp hết hạn.
   - Mọi tin nằm ở tab **Chờ duyệt** và **chưa gửi cho ai**.
   - Muốn lập ngay: bấm **↻ Lập danh sách ngay**.
2. **Duyệt gửi:** xem kỹ khách, phòng, hoá đơn, số tiền còn nợ. Tích chọn rồi bấm **Duyệt gửi**. Hộp xác nhận cho biết số tin và chi phí ước tính.
3. **Khi nào tin được gửi:** chỉ trong khung giờ cho phép. Ngay trước khi gửi, hệ thống kiểm tra lại:
   - hoá đơn đã thu đủ hoặc đã huỷ thì tin nhắc tự huỷ;
   - số tiền trong tin luôn là số mới nhất.
4. **Tab Lỗi:** đọc lý do lỗi. Tin "Không rõ kết quả" có thể khách đã nhận rồi, nên kiểm tra trên Zalo trước khi bấm **Gửi lại**.
5. **Huỷ:** chỉ dùng được cho tin chưa gửi.

### Khi có dải vàng hoặc đỏ ở đầu trang

| Thông báo | Cách xử lý |
|---|---|
| Worker chưa chạy | Chạy lại **start-zalo.cmd** |
| Chưa kết nối OA / Zalo đã thu hồi quyền | Quản trị vào Kết nối và cài đặt, bấm **Kết nối lại OA** |
| Đã chạm ngân sách | Tăng ngân sách hoặc chờ sang tháng mới |

Website vẫn dùng bình thường khi Zalo lỗi. Tin chờ trong hàng đợi và gửi khi khắc phục xong.

---

## D. Chuyển sang Zalo OA thật

1. **Trên developers.zalo.me**
   - Tạo ứng dụng, liên kết với OA đã xác thực.
   - Lấy **App ID**, **App Secret**, **OA Secret Key**.
   - Bật các quyền: gửi tin, quản lý tin nhắn, thông tin người dùng, webhook.
2. **Địa chỉ HTTPS công khai**
   - Cần một địa chỉ trỏ về máy chạy worker, ví dụ Cloudflare Tunnel tới cổng 8090.
   - Khai trên trang Developers:
     - Webhook: `https://<địa-chỉ>/zalo/webhook`
     - Callback: `https://<địa-chỉ>/zalo/oauth/callback`
   - Trang Kết nối và cài đặt hiện sẵn hai địa chỉ này.
3. **Mẫu ZBS:** tạo trên **Zalo Cloud Account** và chờ Zalo duyệt.
4. **Dọn dữ liệu tập dùng.** Bỏ qua bước này thì tin tập dùng có thể bị gửi thật.
   - Huỷ hết tin ở tab Chờ duyệt và Chờ gửi.
   - Gỡ các liên kết tạo bằng khách giả lập.
5. **Sửa cấu hình:** mở `server\config.local.json`, sửa mục `"zalo"`:

   ```json
   "mode": "live",
   "app_id": "...",
   "app_secret": "...",
   "oa_secret_key": "...",
   "public_url": "https://<địa-chỉ>"
   ```

   - **Không đổi `token_key`.**
   - Không gửi file này cho ai và không đưa lên GitHub.
6. **Kết nối OA thật**
   1. Khởi động lại start-database.cmd và start-zalo.cmd.
   2. Vào Kết nối và cài đặt, bấm **Kết nối Zalo OA**.
   3. Đăng nhập bằng tài khoản quản trị OA và bấm **Cho phép**.
7. **Gửi thử với OA thật**
   1. Nhập mã mẫu thật và tham số.
   2. Gửi thử tới số của quản trị viên OA.
   3. Khi ổn mới bật thông báo tự động. Giữ "Cần duyệt" trong vài tuần đầu.
8. **Máy chạy worker phải luôn cắm điện, không gập nắp.**
   - Trong Cài đặt → Hệ thống → Nguồn, khi cắm sạc: tắt màn hình **Không bao giờ**, cho máy ngủ **Không bao giờ**.
   - Nếu máy ngủ quá khoảng 2 giờ, Zalo sẽ tắt webhook và phải bật lại trên trang Developers.

---

## Gỡ module

Làm theo hướng dẫn ở đầu file `server\zalo-rollback.sql`:

1. Sao lưu CSDL.
2. Tắt worker.
3. Đặt `"enabled": false` trong mục `"zalo"` của config.local.json.
4. Chạy file `server\zalo-rollback.sql`.
