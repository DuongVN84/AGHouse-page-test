# Hướng dẫn sử dụng phân hệ CSKH qua Telegram

Telegram là kênh chăm sóc khách hàng thứ hai, bên cạnh Zalo OA. **Mỗi lúc chỉ dùng một kênh**: quản trị chọn kênh ở trang Kết nối và cài đặt.

Làm theo thứ tự:

- Phần A: chuẩn bị, do quản trị làm một lần.
- Phần B: tập dùng với bot **giả lập**. Không ai nhận được tin.
- Phần C: việc hằng ngày của nhân viên.
- Phần D: chuyển sang bot Telegram thật.
- Phần E: xử lý sự cố.

Tài liệu kỹ thuật: [telegram-integration.md](telegram-integration.md). Hướng dẫn kênh Zalo: [zalo-huong-dan-su-dung.md](zalo-huong-dan-su-dung.md).

> Telegram và Zalo khác nhau ở mấy điểm sau:
>
> - Telegram **miễn phí** và **không cần duyệt mẫu tin**: quản trị tự soạn nội dung.
> - Telegram không giới hạn thời gian trả lời như mốc 48 giờ / 7 ngày của Zalo.
> - Khách phải **tự mở bot và bấm Start** thì mới nhận được tin. Bot không nhắn trước cho ai được, kể cả khi biết số điện thoại.

---

## A. Chuẩn bị (quản trị, làm một lần)

### Bước 1. Khởi động

1. Chạy **start-database.cmd** như mọi ngày.
2. Chạy **start-zalo.cmd**. Worker này chạy chung cho cả Zalo và Telegram.
   - Cửa sổ có dòng "Telegram: che do MOCK" là phần Telegram đang chạy ở chế độ giả lập.
   - Để nguyên cửa sổ đó, không đóng.
3. Mở http://localhost:8088 và đăng nhập bằng tài khoản quản trị.
   - Menu bên trái có mục **💬 CSKH (Zalo/Telegram)**, gồm 4 mục con: Hộp thư, Thông báo tự động, Liên kết khách, Kết nối và cài đặt.
   - Menu này chỉ có khi chạy qua máy chủ. Bản trên GitHub Pages không có.

### Bước 2. Kiểm tra bot

Vào **CSKH → Kết nối và cài đặt**, xem thẻ **Kết nối Telegram Bot**:

- **Bot** phải hiện tên bot, dạng `@AGHouseMockBot` (bot giả lập).
- **Nhận tin** phải là "đang nhận".

Nếu hiện cảnh báo, xem phần E.

### Bước 3. Soạn nội dung tin Telegram

Bảng **Nội dung tin Telegram** có mỗi dòng là một loại thông báo, như hoá đơn mới, nhắc thanh toán, quá hạn hay hợp đồng sắp hết hạn. Hệ thống đã điền sẵn nội dung mẫu. Muốn sửa dòng nào:

1. Sửa chữ trong ô **Nội dung**.
2. Chèn số liệu bằng **biến trong ngoặc nhọn**. Ví dụ:

   ```text
   An Gia House gửi {customer_name}
   Hoá đơn tháng {billing_month} - phòng {room_code}
   Tổng cộng: {total_amount}
   Hạn thanh toán: {due_date}
   Chuyển khoản: {bank_info}
   ```

   - Danh sách biến có sẵn nằm ngay trên bảng.
   - Gõ sai tên biến thì hệ thống báo lỗi và không lưu.
   - Nội dung dài tối đa 4.000 ký tự.
3. Bấm **Lưu** ở dòng đó.

Cách hệ thống điền biến:

- Biến được điền bằng **số liệu mới nhất ngay trước khi gửi**. Khách đã trả bớt thì tin nhắc ghi đúng số còn lại.
- Thiếu số liệu, ví dụ hoá đơn chưa có hạn thanh toán: tin **không được gửi** và hiện lỗi "Thiếu số liệu".

### Bước 4. Quy tắc và giờ gửi

Bảng **Quy tắc thông báo** và khung **Thông báo tự động** dùng chung cho cả hai kênh. Cách đặt giống bước 4 của hướng dẫn Zalo:

- **Số ngày**: số âm là trước hạn, số dương là sau hạn.
- **Cần duyệt**: nên **giữ tích ở mọi dòng**.
- Tin chỉ được gửi trong khung giờ cho phép (7–22 giờ).
- Ngân sách không ảnh hưởng tới Telegram vì Telegram miễn phí.

### Bước 5. Chọn kênh Telegram

1. Ở thẻ **Kênh chăm sóc khách hàng đang dùng**, chọn **Telegram**.
2. Bấm **Đổi kênh**. Hộp xác nhận cho biết số khách **chưa liên kết Telegram**.
3. Bấm **Đổi kênh** lần nữa để xác nhận.

Khi đổi kênh:

| Việc | Kết quả |
|---|---|
| Thông báo Zalo đang chờ duyệt hoặc chờ gửi | Bị huỷ (lý do "Đổi kênh"), rồi được lập lại cho Telegram |
| Tin đã gửi qua Zalo | Giữ nguyên, không gửi trùng qua Telegram |
| Hội thoại Zalo cũ | Vẫn xem được nhưng **chỉ xem**, không trả lời được |
| Liên kết Zalo của khách | Được giữ, đổi lại Zalo là dùng tiếp |
| Tin khách nhắn qua kênh đang tắt | Vẫn được lưu, không mất |

**Nên đổi kênh khi phần lớn khách đã liên kết Telegram (bước 8).** Khách chưa liên kết sẽ không nhận được thông báo tự động. Họ được liệt kê để nhân viên báo trực tiếp (bước 10).

Muốn quay lại Zalo: chọn **Zalo** rồi bấm **Đổi kênh**.

### Bước 6. Gửi thử

1. Trên điện thoại của mình, mở bot và nhắn `/start`. Hội thoại của mình sẽ hiện trong Hộp thư.
   - Với bot giả lập, làm theo phần B để tạo hội thoại.
2. Ở thẻ **Gửi thử tin Telegram**:
   1. **Gửi tới hội thoại**: chọn hội thoại của mình.
   2. **Nội dung**: chọn loại thông báo muốn thử.
   3. Bấm **Gửi thử**. Kết quả hiện ngay bên dưới.

Biến chưa có số liệu hiện dạng `[ten_bien]` trong tin thử. **Không chọn hội thoại của khách thật để gửi thử.**

### Bước 7. Cấp quyền cho nhân viên

Telegram dùng chung dòng quyền **CSKH (Zalo/Telegram)** trong trang **Phân quyền**:

| Quyền | Được làm |
|---|---|
| Xem | Đọc hộp thư, danh sách thông báo, liên kết |
| Thêm | Trả lời khách, tạo mã liên kết, ghép hội thoại với khách |
| Sửa | Phân công, gắn nhãn, đóng hội thoại; duyệt và gửi lại thông báo; **đánh dấu đã báo trực tiếp**; xác nhận liên kết |
| Xoá | Huỷ thông báo chưa gửi, gỡ liên kết |

Chỉ quản trị làm được: đổi kênh, soạn nội dung tin Telegram, quy tắc, gửi thử.

---

## B. Tập dùng với bot giả lập

Ở chế độ giả lập không có khách thật nhắn tới. Để giả một khách, mở **PowerShell** và chạy các lệnh dưới đây. `chat_id` là mã của khách giả; mỗi khách dùng một số khác nhau.

**Khách nhắn tin cho bot:**

```powershell
$b = [Text.Encoding]::UTF8.GetBytes('{"chat_id":"100001","first_name":"Khach thu","text":"Chào shop, cho hỏi tiền điện tháng này?"}')
Invoke-RestMethod http://localhost:8094/mock/user-message -Method POST -ContentType 'application/json; charset=utf-8' -Body $b
```

Tin hiện trong **Hộp thư** sau vài giây.

**Khách bấm link liên kết:** tạo mã ở bước 8, rồi đổi `text` thành `/start AG123456`, trong đó `123456` là mã vừa tạo.

**Khách bấm nút chia sẻ số điện thoại:** thay số bằng số của một khách đang thuê trong hệ thống.

```powershell
$b = [Text.Encoding]::UTF8.GetBytes('{"chat_id":"100001","phone":"0901234567","own":true}')
Invoke-RestMethod http://localhost:8094/mock/contact -Method POST -ContentType 'application/json; charset=utf-8' -Body $b
```

**Khách chặn bot / mở lại bot:**

```powershell
$b = [Text.Encoding]::UTF8.GetBytes('{"chat_id":"100001","blocked":true}')
Invoke-RestMethod http://localhost:8094/mock/block -Method POST -ContentType 'application/json; charset=utf-8' -Body $b
```

Đổi `true` thành `false` để mở lại bot.

**Xem các tin bot đã "gửi":**

```powershell
(Invoke-RestMethod http://localhost:8094/mock/sent).items | Format-List
```

Đây chỉ là giả lập: không điện thoại nào nhận được tin.

---

## C. Sử dụng hằng ngày (nhân viên)

### Bước 8. Liên kết khách với Telegram (CSKH → Liên kết khách)

Khách phải liên kết thì mới nhận được thông báo qua Telegram, và nhân viên mới thấy hồ sơ khách khi họ nhắn.

1. Ở hàng tab kênh trên cùng, chọn **✈️ Telegram**.
2. Tab **Chưa liên kết** liệt kê khách đang thuê chưa có Telegram.

Có 3 cách liên kết:

1. **Gửi link cho khách (khuyên dùng)**
   1. Bấm **Tạo mã** ở dòng khách. Hộp mã hiện:
      - link dạng `https://t.me/<tên-bot>?start=AG123456`;
      - đoạn tin nhắn soạn sẵn.
   2. Bấm **Sao chép**, rồi gửi cho khách qua SMS, Zalo cá nhân, hoặc in lên phiếu thu.
   3. Khách bấm link, Telegram mở bot, khách bấm **Start**. Liên kết tự hoàn tất và bot gửi tin xác nhận cho khách.
   4. Mã chỉ dùng một lần và hết hạn sau 7 ngày.

   Nếu link không mở được, khách tự tìm bot và nhắn `AG 123456`.
2. **Khách chia sẻ số điện thoại**
   1. Khi khách nhắn `/start` mà không có mã, bot hiện nút **📱 Chia sẻ số điện thoại**.
   2. Nếu số trùng đúng một khách đang thuê, liên kết nằm ở tab **Chờ xác nhận**.
   3. Kiểm tra đúng người rồi mới bấm **Xác nhận**: thông báo công nợ sẽ đi tới tài khoản đó.
3. **Ghép tay trong Hộp thư**
   - Mở hội thoại, dùng ô "Tìm và ghép tay" ở cột phải.
   - Chỉ làm khi chắc chắn đúng người.

Trạng thái liên kết:

| Nhãn | Ý nghĩa |
|---|---|
| Đã liên kết | Nhận thông báo bình thường |
| Chờ xác nhận | Khách đã chia sẻ số, chờ nhân viên xác nhận |
| Khách chặn bot | Không gửi được. Tự trở lại bình thường khi khách mở lại bot |
| Khách tự tắt | Khách đã nhắn `#AG TAT`. Chỉ khách bật lại được |

### Bước 9. Hộp thư (CSKH → Hộp thư)

1. Ô lọc phía trên danh sách: **Mọi kênh / 💬 Zalo / ✈️ Telegram**. Hội thoại Telegram có biểu tượng ✈️.
2. **Bấm vào một hội thoại.**
   - Cột giữa: tin nhắn.
   - Cột phải: khách thuê phòng nào, còn nợ bao nhiêu, sự cố đang mở.
3. **Trả lời:** gõ nội dung hoặc bấm một câu trả lời nhanh, rồi bấm **Gửi** (hoặc Ctrl+Enter).
   - Tối đa 4.096 ký tự mỗi tin.
   - Telegram không có giới hạn 48 giờ / 7 ngày: trả lời lúc nào cũng được.
   - Khách gửi ảnh thì Hộp thư hiện chữ `[Ảnh]`. Mở Telegram trên điện thoại của bot để xem ảnh khi cần.
4. **Không gửi được** khi:
   - hội thoại có nhãn **chỉ xem**: hội thoại của kênh đang tắt (ví dụ Zalo khi đang dùng Telegram);
   - hội thoại báo **Khách đã chặn bot**.
5. Phân công người phụ trách, gắn nhãn và **Đóng hội thoại**: giống kênh Zalo.

### Bước 10. Thông báo tự động (CSKH → Thông báo tự động)

1. **Chờ duyệt**
   - Hệ thống tự lập danh sách mỗi phút. Muốn lập ngay: bấm **↻ Lập danh sách ngay**.
   - Xem kỹ khách, phòng, hoá đơn, số tiền. Tích chọn rồi bấm **Duyệt gửi**.
2. **Chờ gửi**: đã duyệt, sẽ gửi trong khung giờ cho phép. Ngay trước khi gửi, hệ thống kiểm tra lại: hoá đơn đã thu đủ hoặc đã huỷ thì tin nhắc tự huỷ.
3. **Đã gửi**: tin đã tới Telegram của khách. Chi phí luôn là **0 đ**.
4. **Cần báo trực tiếp**: khách **chưa liên kết Telegram** hoặc **đã chặn bot**, nên hệ thống không gửi được. Cách xử lý:
   1. Ở mỗi dòng, mở **Nội dung để báo khách**. Nội dung đã điền sẵn số liệu.
   2. Bấm **Sao chép**, rồi báo khách bằng điện thoại, SMS hoặc tận nơi. Số điện thoại hiện ở cột khách thuê.
   3. Báo xong thì chọn các dòng đó và bấm **Đã báo trực tiếp**.
   4. Muốn khách tự nhận lần sau: bấm **Tạo mã liên kết** ngay trong dòng đó và gửi link cho khách (bước 8).
   5. Nếu khách vừa liên kết xong, chọn dòng đó rồi bấm **Gửi lại**: tin sẽ đi qua Telegram.
5. **Lỗi**: đọc lý do ở từng dòng (xem bảng ở phần E).
   - Tin "Không rõ kết quả" có thể khách đã nhận rồi. Hỏi khách trước khi bấm **Gửi lại**.
6. **Huỷ**: chỉ dùng được cho tin chưa gửi.

### Khách tự tắt hoặc chặn thông báo

- Khách nhắn `#AG TAT` cho bot để tắt thông báo, `#AG BAT` để bật lại. **Nhân viên không bật lại thay khách được.**
- Khách chặn bot thì thông báo tự dừng; các tin đang chờ chuyển sang **Cần báo trực tiếp**. Khách mở lại bot thì liên kết tự hoạt động lại.

---

## D. Chuyển sang bot Telegram thật

> **Không nhắn thử tới khách thật trước khi chủ nhà đồng ý.**

1. **Tạo bot**
   1. Trên Telegram, tìm **@BotFather** (có dấu tích xanh) và nhắn `/newbot`.
   2. Đặt **tên hiển thị**, ví dụ "An Gia House".
   3. Đặt **username**, phải kết thúc bằng `bot`, ví dụ `AnGiaHouseBot`.
   4. BotFather trả về **token**, dạng `123456789:ABC...`.
   - **Token là mật khẩu của bot:** không gửi cho ai, không dán vào website, không chụp màn hình gửi đi.
   - Nên đặt thêm ảnh đại diện và mô tả cho bot bằng `/setuserpic` và `/setdescription`.
2. **Sửa cấu hình:** mở `server\config.local.json` bằng Notepad. Thêm mục `telegram`, hoặc sửa nếu đã có:

   ```json
   "telegram": {
     "enabled": true,
     "mode": "live",
     "bot_token": "<token BotFather cấp>"
   }
   ```

   - Nhớ dấu phẩy ngăn cách với mục đứng trước.
   - Không đưa file này lên GitHub.
3. **Dọn dữ liệu tập dùng**: làm trước khi khởi động lại. Bỏ qua bước này thì tin tập dùng có thể bị gửi thật.
   - Huỷ hết tin Telegram ở tab **Chờ duyệt** và **Chờ gửi**.
   - Gỡ các liên kết Telegram tạo bằng khách giả lập.
4. **Khởi động lại:** đóng cửa sổ start-database và start-zalo, rồi chạy lại cả hai.
   - Cửa sổ worker hiện "Telegram: che do LIVE".
   - Trang Kết nối và cài đặt hiện `@<username>` của bot thật và "Nhận tin: đang nhận".
5. **Gửi thử tới chính mình** theo bước 6.
6. **Liên kết khách** theo bước 8, rồi **đổi kênh** theo bước 5. Giữ "Cần duyệt" trong vài tuần đầu.
7. **Máy chạy worker phải luôn bật.**
   - Trong Cài đặt → Hệ thống → Nguồn, khi cắm sạc: cho máy ngủ **Không bao giờ**.
   - Telegram giữ tin chưa nhận **24 giờ**. Máy tắt lâu hơn thì tin khách nhắn trong thời gian đó bị mất.
   - Telegram không cần địa chỉ công khai hay Cloudflare Tunnel.

---

## E. Xử lý sự cố

### Dải cảnh báo ở đầu trang CSKH

| Thông báo | Cách xử lý |
|---|---|
| ⚠️ Worker CSKH chưa chạy | Chạy lại **start-zalo.cmd** |
| ⛔ Chưa nhập bot token Telegram | Quản trị thêm token theo phần D |
| 🔌 Worker chưa xác nhận được bot Telegram | Chờ 1 phút. Nếu vẫn còn, kiểm tra mạng Internet rồi chạy lại start-zalo.cmd |
| ⛔ TG_TOKEN: Telegram từ chối bot token | Token sai hoặc đã bị thu hồi. Lấy token mới từ @BotFather (`/token` hoặc `/revoke`), sửa config.local.json, chạy lại start-zalo.cmd |
| ⛔ TG_CONFLICT: có chương trình khác đang nhận tin của bot | Chỉ một chương trình được nhận tin của một bot. Tắt chương trình kia (hoặc worker thứ hai), hoặc dùng bot riêng cho AG House |

Website vẫn dùng bình thường khi Telegram lỗi. Tin chờ trong hàng đợi và gửi khi khắc phục xong.

### Lý do lỗi trên trang Thông báo

| Lý do | Ý nghĩa | Việc cần làm |
|---|---|---|
| Khách chưa liên kết Telegram | Khách chưa bấm Start bot | Báo trực tiếp; gửi link liên kết |
| Khách đã chặn bot Telegram | Khách bấm Block | Báo trực tiếp; nhờ khách mở lại bot |
| Thiếu số liệu để điền mẫu tin | Hoá đơn hoặc hợp đồng thiếu thông tin cho một biến | Bổ sung dữ liệu rồi bấm Gửi lại |
| Tin dài quá 4.096 ký tự | Nội dung sau khi điền số liệu quá dài | Quản trị rút gọn nội dung tin Telegram |
| Telegram: gửi quá nhanh, tự thử lại | Telegram yêu cầu chờ | Không cần làm gì |
| Telegram từ chối (chat không tồn tại…) | Khách đã xoá tài khoản hoặc liên kết sai | Gỡ liên kết, liên kết lại |
| Bot token sai | Xem bảng cảnh báo ở trên | Quản trị sửa token |
| Không rõ kết quả | Kẹt khi gửi quá 10 phút | Hỏi khách trước khi Gửi lại |
| Huỷ do đổi kênh CSKH | Bị huỷ khi đổi kênh | Không cần làm gì, đã lập lại cho kênh mới |
| Nhân viên đã báo trực tiếp | Đã bấm "Đã báo trực tiếp" | Không cần làm gì |

### Câu hỏi thường gặp

- **Sao khách không nhận được tin dù đã có số điện thoại?** Telegram không cho bot nhắn trước theo số điện thoại. Khách phải tự mở bot và bấm Start (bước 8).
- **Khách đổi điện thoại hoặc tài khoản Telegram?** Gỡ liên kết cũ ở trang Liên kết khách, rồi tạo mã mới.
- **Muốn tắt hẳn Telegram?** Chọn lại kênh Zalo. Sau đó đặt `"enabled": false` trong mục `telegram` của config.local.json và chạy lại start-zalo.cmd.
