# Kênh CSKH Telegram — thiết kế, vận hành, hướng dẫn sử dụng

Tài liệu này bổ sung cho [zalo-integration.md](zalo-integration.md). Module CSKH có **hai kênh**: Zalo OA và Telegram Bot. Quản trị chọn **một** kênh hoạt động. Mọi thứ chạy ở chế độ PostgreSQL (`start-database.cmd` + `start-zalo.cmd`).

## 1. Căn cứ kỹ thuật (Telegram Bot API, tài liệu chính thức)

Chỉ dùng các phương thức có trong tài liệu chính thức tại core.telegram.org/bots/api:

| Phương thức | Dùng để |
|---|---|
| `getMe` | Kiểm tra token, lấy username của bot |
| `getWebhookInfo`, `deleteWebhook` | Gỡ webhook cũ (nếu có), vì `getUpdates` không chạy khi bot đang đặt webhook |
| `getUpdates` (`offset`, `limit` 1–100, `timeout`, `allowed_updates`) | Nhận tin bằng long polling. Một update được xác nhận khi lần gọi sau có `offset` lớn hơn `update_id` của nó. Telegram giữ update tối đa 24 giờ. |
| `sendMessage` (`chat_id`, `text` 1–4096 ký tự, `reply_markup`) | Gửi tin. Gửi văn bản thường (không `parse_mode`). |

Các điểm đã kiểm chứng trong tài liệu:

- **Deep link:** `https://t.me/<bot>?start=<tham_số>`, với tham số tối đa 64 ký tự trong tập `A-Z a-z 0-9 _ -`. Khách bấm Start thì bot nhận tin `/start <tham_số>`.
- **Nút `request_contact`** (KeyboardButton) chỉ dùng được trong chat riêng. Tin trả về có `contact.phone_number` và `contact.user_id`.
  - Hệ thống chỉ chấp nhận số khi `contact.user_id` trùng với người gửi.
  - Liên kết tạo ra từ số này vẫn phải chờ nhân viên xác nhận.
- **Update `my_chat_member`:** bot nhận khi khách chặn bot (`kicked`) hoặc mở lại (`member`).
- **Giới hạn gửi:** khoảng 1 tin/giây cho mỗi chat và khoảng 30 tin/giây cho toàn bot.
  - Khi gửi quá nhanh, Telegram trả lỗi 429 kèm `parameters.retry_after`; hệ thống chờ đúng số giây đó rồi gửi lại.
- **Chi phí:** bot gửi tin cho người dùng **không mất phí**.
- **Gửi theo số điện thoại:** bot **không** nhắn được theo số điện thoại. Chỉ gửi được cho khách đã mở bot và đã liên kết.

Điều chưa xác nhận được: nội dung chính xác của lỗi 403 khi khách chặn bot. Hệ thống chỉ dựa vào **mã 403**, không dựa vào câu chữ.

## 2. Quyết định của chủ nhà (đã chốt)

1. **Khách chưa liên kết Telegram:** khi Telegram là kênh hoạt động, hệ thống không gửi cho những khách này. Thông báo nằm ở tab **"Cần báo trực tiếp"** (trang Thông báo), kèm nội dung đã điền sẵn số liệu để nhân viên sao chép và báo bằng cách khác.
2. **Khi đổi kênh:** hội thoại kênh cũ vẫn xem được (chỉ đọc), liên kết khách của kênh cũ được giữ để đổi lại sau. Nhân viên chỉ trả lời được trên kênh đang dùng.
3. **Làm giả lập trước:** bot thật chỉ dùng khi chủ nhà nhập token.

## 3. Thiết kế

### Dữ liệu (schema `web`, dùng chung bảng với Zalo)

- `zalo_conversations.channel`, `zalo_links.channel`: `zalo` | `telegram`.
  - Với Telegram, cột `zalo_uid` chứa **chat id**.
  - Mỗi khách có tối đa một liên kết hiệu lực **trên mỗi kênh**.
- `zalo_jobs.channel = 'tg'` cho mọi lệnh gửi Telegram.
  - Trạng thái mới `skipped`: không gửi, chờ nhân viên báo trực tiếp.
  - Mã lỗi `NO_LINK`: khách chưa liên kết Telegram.
  - Mã lỗi `BLOCKED`: khách đã chặn bot.
- `zalo_templates.tg_text`: nội dung tin Telegram do quản trị soạn, có biến dạng `{customer_name}`. Biến được điền bằng số liệu mới nhất ngay trước khi gửi. Thiếu số liệu thì không gửi (`MISSING_VAR`).
- `zalo_kv`:
  - `settings.active_channel`: kênh đang hoạt động.
  - `tg_bot`: kết quả `getMe`.
  - `tg_poll`: `offset` đã xác nhận và lần nhận gần nhất.
- `zalo_messages.zalo_msg_id = 'tg:<chat>:<message_id>'`. `message_id` của Telegram chỉ duy nhất trong một chat, nên phải thêm chat id.

### Luồng

```
Khách ──Telegram──► getUpdates (worker, luồng riêng, timeout 25s)
                      └─► web.tg_w_updates: ghi web.zalo_events (khoá tg:<bot>:<update_id>, chống trùng) + lưu offset
                      └─► web.zalo_w_process → web._tg_update: hội thoại, lệnh /start, mã, #AG TAT/BAT, chia sẻ SĐT, chặn/mở bot
Website ──web.zalo()──► web.zalo_jobs (channel 'tg')
Worker (mỗi 3s) ──► web.tg_w_claim (kiểm tra lại mọi điều kiện) ──► sendMessage ──► web.tg_w_result
```

- **Nhận tin bằng getUpdates:** không cần địa chỉ HTTPS công khai hay Cloudflare Tunnel. Offset chỉ tăng sau khi ghi vào CSDL thành công, nên worker dừng giữa chừng cũng không mất tin.
- **Luồng nhận tin chạy cả khi Telegram không phải kênh hoạt động:** tin khách nhắn vẫn được lưu (chỉ đọc), không bị mất sau 24 giờ.
- **Đổi kênh:**
  - Các thông báo `draft`/`approved`/`skipped` của kênh cũ bị huỷ với mã `CHANNEL`.
  - Mã chống trùng của chúng được giải phóng, nên kỳ hiện tại được lập lại cho kênh mới.
  - Tin đã gửi vẫn chặn gửi trùng.
- **Tin trả lời tự động** (chào khi `/start`, xác nhận liên kết, báo mã sai) gửi trên chính kênh khách vừa nhắn. Đó là phản hồi cho thao tác của khách.

### Xử lý lỗi `sendMessage`

| Kết quả | Xử lý |
|---|---|
| 429 | Chờ đúng `retry_after` rồi gửi lại (không tính là một lần thử) |
| 5xx, lỗi mạng | Thử lại sau 1, 5, 30 phút (tối đa 4 lần) |
| 403 | Liên kết chuyển `blocked`, tin `failed BLOCKED`, các thông báo đang chờ của khách đó chuyển sang **Cần báo trực tiếp** |
| 401/404 | Bot token sai: giữ tin, cảnh báo `TG_TOKEN` trên mọi trang CSKH |
| 400 | Thất bại, không thử lại (ví dụ chat không tồn tại) |
| Kẹt "đang gửi" quá 10 phút | `failed UNKNOWN`, không tự gửi lại |

### Bảo mật

- Bot token nằm trong `server\config.local.json` (git-ignore), mục `telegram.bot_token`.
  - Chỉ worker đọc token.
  - Website, `web.zalo()` và trình duyệt không bao giờ thấy token.
  - Token nằm trong URL gọi API, nên worker **không bao giờ ghi URL** ra log. Lỗi mạng được che token trước khi ghi.
- Số điện thoại khách chia sẻ được che trong bảng sự kiện.
- Liên kết từ số điện thoại khách chia sẻ luôn chờ nhân viên xác nhận.
- Chống dò mã: tối đa 5 lần nhập sai mỗi ngày trên mỗi hội thoại. Mã có 6 chữ số, dùng một lần, hết hạn sau 7 ngày.
- Tin trong nhóm hoặc kênh bị bỏ qua; chỉ xử lý chat riêng.
- Quyền: dùng chung module `zalo:*`.
  - Đổi kênh, soạn nội dung Telegram và gửi thử chỉ quản trị làm được.

## 4. Cấu hình

```json
"telegram": {
  "enabled": true,
  "mode": "mock",
  "bot_token": "",
  "mock_port": 8094
}
```

| Khoá | Ý nghĩa |
|---|---|
| `mode` | `mock` (mặc định): bot giả lập `server\telegram-mock.ps1`, không gửi gì ra Internet. `live`: api.telegram.org |
| `bot_token` | Token BotFather cấp. Bắt buộc khi `live` |
| `mock_port` | Cổng bot giả lập |
| `enabled` | `false` = worker không chạy phần Telegram |

Thiếu mục `telegram` thì hệ thống chạy ở chế độ giả lập.

## 5. Hướng dẫn sử dụng

Bản chi tiết từng bước, kèm cách tập dùng với bot giả lập và xử lý sự cố: [telegram-huong-dan-su-dung.md](telegram-huong-dan-su-dung.md).

### A. Quản trị: chuyển sang bot thật (khi đã sẵn sàng)

1. Trên Telegram, mở **@BotFather**, gõ `/newbot`, đặt tên và username (phải kết thúc bằng `bot`). BotFather trả về token.
2. Mở `server\config.local.json` và sửa mục `telegram` thành `"mode": "live", "bot_token": "<token>"`. Không gửi token cho ai và không dán vào website.
3. Chạy lại `start-database.cmd` và `start-zalo.cmd`. Trang **CSKH → Kết nối và cài đặt** hiện `@<username>` của bot và dòng "Nhận tin: đang nhận".
4. Mở bot trên điện thoại của mình, nhắn `/start`, rồi dùng ô **Gửi thử tin Telegram** để kiểm tra.
5. Soạn **Nội dung tin Telegram** cho từng loại thông báo. Bấm Lưu từng dòng.
6. Ở thẻ **Kênh chăm sóc khách hàng đang dùng**, chọn **Telegram** rồi bấm **Đổi kênh**. Hộp xác nhận cho biết số khách chưa liên kết.

> Không nhắn thử tới khách thật trước khi chủ nhà đồng ý.

### B. Nhân viên: liên kết khách với Telegram

1. Vào **CSKH → Liên kết khách**, chọn tab kênh **✈️ Telegram**.
2. Bấm **Tạo mã** ở dòng khách. Hộp mã hiện link `t.me/<bot>?start=AG123456` và đoạn tin soạn sẵn; bấm **Sao chép** rồi gửi cho khách qua SMS hoặc Zalo cá nhân, hoặc in lên phiếu thu.
3. Khách bấm link rồi bấm **Start**. Liên kết tự hoàn tất, bot gửi tin xác nhận.
   - Cách khác: khách mở bot và nhắn `AG 123456`.
4. Nếu khách bấm **📱 Chia sẻ số điện thoại** trong bot và số trùng đúng một hồ sơ đang thuê, liên kết ở trạng thái **Chờ xác nhận**. Kiểm tra đúng người rồi bấm **Xác nhận**.

### C. Nhân viên: Hộp thư

- Ô lọc **Mọi kênh / Zalo / Telegram** ở trên danh sách.
- Hội thoại của kênh đang tắt có nhãn **chỉ xem**: xem được, không trả lời được.
- Telegram không có giới hạn 48 giờ hay 7 ngày như Zalo. Tin trả lời dài tối đa 4.096 ký tự.
- Khách chặn bot thì hội thoại hiện **Khách đã chặn bot** và không gửi được.

### D. Nhân viên: thông báo cho khách chưa liên kết

1. Vào **CSKH → Thông báo**, tab **Cần báo trực tiếp**.
2. Ở mỗi dòng, mở **Nội dung để báo khách**, bấm **Sao chép**, rồi báo khách qua điện thoại, SMS hoặc tận nơi. Số điện thoại hiện ở cột Khách thuê.
3. Chọn các dòng đã báo rồi bấm **Đã báo trực tiếp**.
4. Nếu khách vừa liên kết Telegram, chọn dòng đó rồi bấm **Gửi lại**. Hệ thống gửi qua Telegram.

### E. Khách tự tắt hoặc chặn bot

- Khách nhắn `#AG TAT` để tắt, `#AG BAT` để bật lại. Nhân viên không bật lại thay khách được.
- Khách chặn bot thì thông báo tự dừng, và tự bật lại khi khách mở lại bot.

## 6. Kiểm thử đã chạy

Kiểm thử chạy trên CSDL thử (bản sao dữ liệu, cổng 55432) với bot giả lập, không đụng CSDL thật. Bộ kiểm thử nằm trong scratchpad, không ở repo.

Nội dung đã kiểm:

- getMe, getUpdates và offset; update gửi lại không bị ghi trùng.
- Liên kết khách:
  - `/start` trả tin chào có nút chia sẻ số;
  - liên kết qua deep link và qua mã gõ tay;
  - mã sai;
  - chia sẻ số của mình và của người khác.
- Hội thoại:
  - tin trong nhóm bị bỏ qua;
  - ảnh;
  - trả lời giữ nguyên ký tự đặc biệt.
- Thông báo:
  - điền số liệu mới nhất; thiếu biến thì không gửi;
  - khách chưa liên kết vào tab "Cần báo trực tiếp", liên kết xong thì gửi lại được.
- Xử lý lỗi gửi: 429, 5xx, 403, 401.
- Tắt thông báo và chặn bot: `#AG TAT`/`BAT`; chặn và mở lại bot.
- Đổi kênh hai chiều, hội thoại chỉ đọc, không mất tin của kênh đang tắt.
- Phân quyền; token không lộ ra trang hay log.
- Toàn bộ kiểm thử Zalo cũ vẫn đạt.

## 7. Gỡ bỏ

`server\zalo-rollback.sql` gỡ cả Zalo và Telegram (bảng dùng chung, các hàm `tg_*`, `_tg_*`, `_cs_*`). Muốn chỉ tắt Telegram thì đặt `"telegram": { "enabled": false }` và chọn lại kênh Zalo.
