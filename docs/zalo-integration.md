# Tích hợp Zalo Official Account — phân tích và kế hoạch

Trạng thái: **bản đề xuất, chưa triển khai**. Kiểm tra tài liệu Zalo ngày 09/12/2026.
Tài liệu này nằm trong kho công khai: không ghi App ID, khoá bí mật, token, số điện thoại hay tên khách thuê.

## 1. Hiện trạng website (đã đọc mã nguồn)

| Thành phần | Hiện trạng | Khả năng tích hợp | Thay đổi cần làm | Rủi ro |
|---|---|---|---|---|
| Ngôn ngữ, giao diện | HTML + CSS + JavaScript thuần, không build, không thư viện ngoài | Tốt: thêm trang như các phân hệ trước | Trang mới dưới `pages/zalo-*.html` | Thấp |
| Máy chủ | `server/server.ps1`: PowerShell `HttpListener`, **chỉ nghe localhost:8088**, xử lý tuần tự từng request, mỗi truy vấn gọi `psql.exe` | Không nhận được webhook từ Internet; một request chậm chặn các request khác | Tiến trình riêng `server/zalo-worker.ps1` cho webhook, gửi tin, lịch gửi, làm mới token | Trung bình: máy tắt thì Zalo không gửi được sự kiện |
| Bản GitHub Pages | Tĩnh, dữ liệu trong localStorage, không có máy chủ | **Không gọi Zalo được** (không giữ được khoá bí mật) | Chỉ có chế độ mô phỏng để xem giao diện | Không ảnh hưởng bản đang chạy |
| CSDL | PostgreSQL, schema `web` do `schema.sql` quản lý, idempotent, không sửa 26 bảng `public` | Tốt | Bảng mới `web.zalo_*` | Thấp, có sao lưu `pg_dump` trước |
| Xác thực, phân quyền | Cookie phiên HttpOnly, quyền `module:action` kiểm tra trong `web.can()` | Tốt | Module mới `zalo` với các quyền view/reply/send/config | Thấp |
| Khách thuê | `tenants` có số điện thoại; `tenantRows()` suy ra trạng thái đang ở/đã rời | Dùng làm hồ sơ gốc để liên kết | Bảng liên kết riêng, không thêm cột vào `tenants` | Số điện thoại có thể không phải số Zalo |
| Hợp đồng | `contracts` (tính tiền hằng tháng), `contract_docs` (bản nháp, đặt cọc) | Đọc ngày hết hạn để nhắc gia hạn | Không sửa | — |
| Hoá đơn | `invoices` có `total`, `paid`, kiểm duyệt (`review_total`), ảnh PNG | Gửi thông báo sau khi hoá đơn đã kiểm duyệt | Không sửa luồng duyệt; chỉ đọc | Gửi nhầm số tiền nếu bỏ qua bước duyệt |
| Sự cố, sửa chữa | `issues` | Tạo yêu cầu từ hội thoại | Gọi route có sẵn | Thấp |
| Thông báo | Có mục `notifications` trong menu, chưa có kênh gửi ra ngoài | Zalo là kênh gửi đầu tiên | — | — |
| Hạ tầng | Máy Windows của anh, không có tên miền, không có HTTPS | Webhook bắt buộc HTTPS công khai | Cloudflare Tunnel (miễn phí) hoặc máy chủ đám mây | Xem mục 4 |
| Thư viện ngoài | Không có (trừ jsQR) | Gọi Zalo bằng `Invoke-RestMethod` của PowerShell | Không cần cài thêm | — |

**Không thay đổi:** 26 bảng `public`, luồng tạo và duyệt hoá đơn, `web.commit()` hiện có, bản GitHub Pages, các trang đang chạy.

## 2. Zalo API đã kiểm chứng trên tài liệu chính thức

Nguồn: developers.zalo.me (đọc bản hiển thị đầy đủ), zalo.solutions (bảng giá).

| API | Chức năng | Endpoint | Method | Điểm chính | Tài liệu |
|---|---|---|---|---|---|
| OAuth v4 — lấy token | Đổi authorization code lấy token | `https://oauth.zaloapp.com/v4/oa/access_token` | POST form | Header `secret_key`; body `code`, `app_id`, `grant_type=authorization_code`, `code_verifier` (PKCE). Code dùng 1 lần, hiệu lực 10 phút | [link](https://developers.zalo.me/docs/official-account/bat-dau/xac-thuc-va-uy-quyen-cho-ung-dung-new) |
| OAuth v4 — làm mới | Lấy access token mới | cùng URL | POST form | `grant_type=refresh_token`. Access token 25 giờ; refresh token 3 tháng, **chỉ dùng 1 lần**, token cũ hết hiệu lực ngay | như trên |
| Callback OAuth | Zalo trả code về website | URL do mình đăng ký | GET | `?code=...&oa_id=...`; dùng `state` để khớp code_verifier | như trên |
| Tin Tư vấn | Trả lời khách | `https://openapi.zalo.me/v3.0/oa/message/cs` | POST JSON | Header `access_token`; `recipient.user_id`, `message.text` ≤ 2.000 ký tự. Chỉ gửi khi khách tương tác trong 7 ngày. Miễn phí trong 48 giờ từ tương tác cuối | [link](https://developers.zalo.me/docs/official-account/tin-nhan/tin-tu-van/gui-tin-tu-van-dang-van-ban), [điều kiện](https://developers.zalo.me/docs/official-account/tin-nhan/tin-tu-van/dieu-kien-gui-tin-tu-van) |
| ZBS Template qua SĐT | Thông báo hoá đơn, nhắc thanh toán | `https://business.openapi.zalo.me/message/template` | POST JSON | `phone` dạng `84...`, `template_id`, `template_data`, `tracking_id` (≤ 48 ký tự). Mẫu phải được Zalo duyệt | [link](https://developers.zalo.me/docs/zbs-template-message/gui-tin-template-qua-sdt/api-gui-tin-qua-sdt/api-gui-tin) |
| ZBS chế độ thử | Gửi thử không tính phí khách | cùng URL, thêm `"mode":"development"` | POST JSON | Chỉ gửi tới quản trị viên ứng dụng hoặc OA | [link](https://developers.zalo.me/docs/zbs-template-message/gui-tin-template-qua-sdt/api-gui-tin-qua-sdt/api-gui-tin-su-dung-development-mode) |
| ZBS Template qua UID | Như trên nhưng theo UID, rẻ hơn | `https://openapi.zalo.me/v3.0/oa/message/template` | POST JSON | `user_id`, `template_id`, `template_data` | [link](https://developers.zalo.me/docs/zbs-template-message/gui-tin-template-qua-uid/api-gui-tin-qua-uid) |
| Chi tiết người dùng | Tên hiển thị, trạng thái quan tâm, thông tin khách tự chia sẻ | `https://openapi.zalo.me/v3.0/oa/user/detail?data={"user_id":"..."}` | GET | Cần quyền quản lý thông tin người dùng. Có `user_external_id` (mã của doanh nghiệp) | [link](https://developers.zalo.me/docs/official-account/quan-ly/quan-ly-thong-tin-nguoi-dung/truy-xuat-chi-tiet-nguoi-dung) |
| Webhook | Nhận sự kiện | URL HTTPS của mình | POST JSON | **Trả 200 trong tối đa 2 giây**. Gửi lại sau 30 giây, 5, 15, 30 phút, 1 giờ với header `num_retry`; sau đó Zalo tắt webhook | [link](https://developers.zalo.me/docs/official-account/webhook/tong-quan) |
| Xác thực webhook | Chống giả mạo | header `X-ZEvent-Signature` | — | `mac = sha256(appId + data + timeStamp + OAsecretKey)` | [link](https://developers.zalo.me/docs/official-account/webhook/tin-nhan/su-kien-nguoi-dung-gui-tin-nhan) |
| Giới hạn tốc độ | — | — | — | 4.000 request/phút mỗi ứng dụng; lỗi `-32` khi vượt; header `X-RateLimit-Remain` | [link](https://developers.zalo.me/docs/official-account/phu-luc/gioi-han-toc-do-api) |

Sự kiện webhook sẽ dùng: `user_send_text`, `user_send_image`, `user_send_file` và các `user_send_*` khác; `follow`, `unfollow`; `widget_interaction_accepted` (khách đồng ý cấp tương tác, có `user_external_id`); `user_submit_info` (khách tự gửi tên, SĐT); `user_received_message` (tin ZBS qua SĐT đã đến máy, header `X-ZEvent-Server: ZNS`).

**Chưa kiểm chứng, sẽ xác nhận bằng sự kiện thật ở giai đoạn 2:**
- Định dạng chính xác của giá trị header chữ ký (có tiền tố `mac=` hay không).
- Vị trí lấy "OA secret key" dùng cho chữ ký.
- Đường dẫn cấp quyền: tài liệu yêu cầu tạo trên trang Zalo for Developers rồi sao chép, website sẽ không tự ghép.

**Zalo không cho phép hoặc không hỗ trợ:**
- Tự động hoá tài khoản Zalo cá nhân.
- Tra UID từ số điện thoại.
- Gửi tin Tư vấn cho người chưa tương tác trong 7 ngày.
- Dùng mẫu chưa được duyệt.

Tin truyền thông có hạn mức nhận theo gói OA.

## 3. Việc anh phải tự làm trên Zalo (em không làm thay được)

| # | Việc | Nơi làm | Điều kiện | Kết quả |
|---|---|---|---|---|
| 1 | Tạo hoặc dùng OA An Gia House | oa.zalo.me | Tài khoản Zalo của người đại diện | Có OA |
| 2 | Xác thực OA doanh nghiệp | oa.zalo.me → Xác thực | Giấy phép kinh doanh. Tin giao dịch và ZBS cần OA đã xác thực | OA có dấu xác thực |
| 3 | Mua gói OA | zalo.solutions/oa/pricing | Gói Tiêu chuẩn đủ cho MVP | Có hạn mức API |
| 4 | Tạo ứng dụng, liên kết với OA | developers.zalo.me → Quản lý ứng dụng | — | Có App ID, khoá bí mật (copy ở mục Cài đặt) |
| 5 | Đăng ký Callback URL, chọn nhóm quyền, tạo đường dẫn cấp quyền | developers.zalo.me → ứng dụng → Official Account | Đã có địa chỉ HTTPS (mục 4) | Đường dẫn cấp quyền |
| 6 | Bật webhook, chọn sự kiện | developers.zalo.me → ứng dụng → Webhook | Địa chỉ HTTPS trả 200 | Webhook "đang hoạt động" |
| 7 | Tạo tài khoản ZBS, nạp tiền, liên kết với ứng dụng | Zalo Business Solutions | OA đã xác thực | Có thể gửi ZBS |
| 8 | Gửi mẫu tin để Zalo duyệt | Công cụ tạo mẫu ZBS | Nội dung theo quy chuẩn ZBS | `template_id` đã duyệt |
| 9 | Nhập App ID, khoá bí mật vào `server/config.local.json` | Máy của anh | — | Website kết nối được |
| 10 | Bấm "Kết nối OA" trên trang cài đặt Zalo, đăng nhập Zalo quản trị, chọn "Cho phép" | Website | — | Website giữ token đã mã hoá |

Bước 6 và 8 thường mất vài ngày chờ Zalo duyệt. Em có thể soạn sẵn nội dung 9 mẫu tin để anh dán vào.

## 4. Kiến trúc đề xuất

```mermaid
flowchart LR
  subgraph PC["Máy Windows của anh"]
    W["Website :8088<br/>server.ps1 (giữ nguyên)"]
    Z["zalo-worker.ps1 (mới)<br/>webhook · hàng đợi · lịch gửi · token"]
    DB[("PostgreSQL<br/>web.zalo_*")]
    W -- "ghi lệnh gửi, đọc hội thoại" --> DB
    Z -- "đọc/ghi" --> DB
  end
  T["Cloudflare Tunnel<br/>chỉ mở /zalo/webhook và /zalo/oauth"] --> Z
  ZA["Zalo OpenAPI"] -- "webhook HTTPS" --> T
  Z -- "gửi tin, làm mới token" --> ZA
  U["Nhân viên (trình duyệt)"] --> W
```

**Website → Zalo:**
1. Nhân viên bấm gửi, hoặc lịch nhắc đến hạn.
2. Một dòng được ghi vào hàng đợi `web.zalo_jobs`. Website trả lời ngay, không chờ Zalo.
3. `zalo-worker` lấy việc.
4. Ngay trước khi gửi, worker kiểm tra lại điều kiện: hoá đơn còn nợ, khách còn đồng ý nhận tin, mẫu đã duyệt, còn ngân sách, trong giờ được gửi.
5. Worker gọi Zalo, ghi kết quả. Nếu lỗi tạm thời thì thử lại sau 1, 5, 30 phút.

**Zalo → website:**
1. Zalo gọi webhook. Worker kiểm tra chữ ký, ghi nguyên sự kiện vào `web.zalo_events` (khoá chống trùng là hash của nội dung) và trả 200 ngay (yêu cầu ≤ 2 giây).
2. Một vòng lặp khác xử lý sự kiện thành hội thoại và tin nhắn.

**Vì sao chọn tiến trình riêng:**
- `server.ps1` xử lý tuần tự, nên một request chậm có thể làm webhook quá 2 giây.
- Nếu Zalo lỗi hoặc worker dừng, website và hoá đơn vẫn chạy bình thường.
- Không cần Redis hay message queue: bảng `web.zalo_jobs` với `FOR UPDATE SKIP LOCKED` là đủ ở quy mô 200–1.000 căn.

**Giới hạn của phương án chạy trên máy anh:** máy tắt hơn khoảng 2 giờ thì Zalo ngừng gửi sự kiện, và anh phải bật lại webhook trên trang Zalo. Muốn chạy 24/7 cần máy luôn bật, hoặc chuyển worker và CSDL lên máy chủ thuê (giai đoạn 5).

**Bí mật:**
- App secret, OA secret key và khoá mã hoá nằm trong `server/config.local.json` (đã git-ignore). Kho có `config.example.json` làm mẫu, tương đương `.env.example`.
- Token lưu trong CSDL, mã hoá bằng pgcrypto như CCCD. Token không bao giờ gửi xuống trình duyệt hay localStorage.

## 5. Cơ sở dữ liệu (schema `web`, không đụng bảng `public`)

Gộp 13 bảng trong yêu cầu thành 9 bảng, vì các cặp gộp luôn được đọc cùng nhau:

| Bảng | Thay cho | Trường chính | Khoá, ràng buộc |
|---|---|---|---|
| `zalo_account` | zalo_accounts + zalo_tokens | oa_id, tên OA, access/refresh token (bytea, mã hoá), hạn token, trạng thái, `refresh_lock_until` | PK oa_id |
| `zalo_links` | customer_mapping + customer_consents | tenant_id, zalo_uid, phone_verified, cách xác minh (mã/widget/nhân viên), nhận thông báo (bật/tắt), thời điểm đồng ý, từ chối | UNIQUE (oa_id, zalo_uid); chỉ một liên kết hiệu lực trên mỗi (tenant_id, oa_id) |
| `zalo_conversations` | zalo_conversations | zalo_uid, tenant_id (có thể rỗng), nhân viên phụ trách, nhãn, trạng thái mở/đóng, `last_user_at` (tính khung 48 giờ và 7 ngày) | UNIQUE (oa_id, zalo_uid) |
| `zalo_messages` | zalo_messages | conversation_id, chiều gửi, loại, nội dung, msg_id Zalo, người gửi (nhân viên/bot) | UNIQUE msg_id |
| `zalo_templates` | zalo_templates | template_id, tên nghiệp vụ, danh sách biến, trạng thái duyệt, đơn giá | PK template_id |
| `zalo_events` | webhook_events | hash nội dung, event_name, thân sự kiện (đã che SĐT), trạng thái xử lý, số lần thử | UNIQUE hash; xoá sau 90 ngày |
| `zalo_jobs` | notification_jobs + delivery_logs | loại, khoá chống trùng (vd. `invoice:123:due`), người nhận, mẫu, dữ liệu, lịch gửi, trạng thái, mã lỗi, msg_id, đã nhận lúc | UNIQUE dedup_key |
| `zalo_rules` | automation_rules | sự kiện, độ lệch ngày, giờ gửi, mẫu, bật/tắt, giới hạn tần suất | — |
| `zalo_api_log` | api_logs + usage_costs | endpoint, mã lỗi, thời gian, chi phí ước tính (không ghi token, không ghi nội dung) | xoá sau 180 ngày |

Migration nằm trong `schema.sql` (idempotent, `CREATE TABLE IF NOT EXISTS`). Rollback bằng `server/zalo-rollback.sql`: `DROP TABLE web.zalo_*` và xoá quyền `zalo:*`, không đụng dữ liệu khác. Trước khi áp dụng trên CSDL thật luôn chạy `pg_dump`, như các lần trước.

## 6. Liên kết khách thuê với Zalo

Không tự liên kết theo tên hiển thị hoặc theo số điện thoại chưa xác minh. Ba cách được chấp nhận:

1. **Mã liên kết (chính):**
   - Nhân viên bấm "Tạo mã Zalo" trên hồ sơ khách và được mã 6 chữ số, hạn 7 ngày, dùng một lần.
   - Mã được in trên hoá đơn PNG hoặc đọc cho khách.
   - Khách nhắn `#AG 123456` tới OA. Webhook nhận UID kèm mã thì liên kết.
   - Nhân viên thấy kết quả và có thể huỷ.
2. **Khách tự chia sẻ thông tin** (`user_submit_info`): số điện thoại khớp hồ sơ thì chỉ đưa vào hàng "chờ xác nhận", nhân viên phải bấm duyệt.
3. **Nhân viên ghép tay** trong hộp thư, có ghi nhật ký.

Thông báo hoá đơn qua ZBS theo **số điện thoại** không cần UID. Tin đến máy khách được xác nhận bằng sự kiện `user_received_message`.

## 7. Thông báo tự động

| Sự kiện | Mặc định | Điều kiện huỷ | Kênh |
|---|---|---|---|
| Hoá đơn mới | Khi hoá đơn **đã kiểm duyệt** (`review_total = total`) | Hoá đơn bị sửa hoặc huỷ | ZBS |
| Nhắc thanh toán | Trước hạn 3 ngày | Đã thu đủ (kiểm tra lại ngay trước khi gửi) | ZBS |
| Đến hạn | Ngày đến hạn | Như trên | ZBS |
| Quá hạn | Sau hạn 3 ngày, tối đa 1 lần mỗi 3 ngày | Như trên | ZBS |
| Xác nhận thanh toán | Khi `paid` tăng | — | ZBS |
| Hợp đồng sắp hết hạn | Trước 30 ngày | Đã gia hạn hoặc kết thúc | ZBS |
| Nhắc gia hạn | Trước 15 ngày | Như trên | ZBS |
| Nhận yêu cầu sửa chữa | Khi tạo `issues` | — | Tin Tư vấn nếu trong 7 ngày, ngược lại ZBS |
| Hoàn thành sửa chữa | Khi chuyển trạng thái xong | — | Như trên |
| Bàn giao, bảo trì | Theo lịch đã duyệt | — | ZBS |

**Quy định chung khi gửi:**
- Mỗi tin có khoá chống trùng `loại:đối tượng:mốc`.
- Giờ gửi 8:00–20:00.
- Có ngân sách tháng; khi gần hết thì dừng và báo.
- **Giai đoạn đầu, mọi lô tin cần quản lý bấm duyệt trước khi gửi.** Chỉ bật tự gửi khi anh cho phép.

## 8. Phân quyền

Dùng chung 4 thao tác của website (ô "Zalo & CSKH" trên trang Phân quyền). Mặc định chỉ quản trị có quyền; quản trị cấp thêm cho từng vai trò hoặc từng người.

| Quyền | Được làm |
|---|---|
| `zalo:view` (Xem) | Đọc hộp thư, danh sách thông báo, danh sách liên kết, trạng thái kết nối |
| `zalo:create` (Thêm) | Trả lời khách, tạo mã liên kết, ghép hội thoại với khách thuê |
| `zalo:edit` (Sửa) | Phân công, gắn nhãn, đóng hội thoại; duyệt và gửi lại thông báo; xác nhận liên kết; tắt thông báo của khách; lập danh sách ngay |
| `zalo:delete` (Xoá) | Huỷ thông báo chưa gửi, gỡ liên kết |
| Chỉ quản trị | Kết nối/ngắt OA, mẫu tin, quy tắc, giờ gửi, ngân sách, gửi thử, nhật ký kỹ thuật |

Trong hộp thư, công nợ chỉ hiện với người có `invoices:view`, phòng đang thuê chỉ hiện với người có `tenants:view` hoặc `contracts:view`. Mọi kiểm tra quyền nằm trong `web.zalo()` trên PostgreSQL.

**Giới hạn hiện có:** website chưa giới hạn nhân viên theo toà nhà (`scope_type` chưa được thi hành ở đâu cả). Muốn mỗi người chỉ thấy khách toà mình thì phải làm thêm phần này cho toàn website, không riêng Zalo.

## 9. Chatbot

- **Giai đoạn đầu dùng luật từ khoá**, giống `BI.ask`, không dùng mô hình AI. Bot trả lời giờ làm việc, cách thanh toán, phòng trống và giá niêm yết.
- Thông tin công khai lấy từ `roomList()`. Không có dữ liệu thì bot nói "nhân viên sẽ trả lời".
- Bot chỉ cho xem hoá đơn và hợp đồng khi UID đã liên kết, và chỉ của chính khách đó. Bot không bao giờ sửa dữ liệu.
- Khách gõ "gặp nhân viên" hoặc bot không hiểu thì chuyển cho người.
- **Dùng mô hình ngôn ngữ (LLM) là lựa chọn sau này.** Khi đó phát sinh phí theo token và phải đưa nội dung hội thoại ra nhà cung cấp bên ngoài, nên cần anh quyết định riêng.

## 10. Chi phí (giá chưa VAT, theo zalo.solutions ngày 09/12/2026)

**Gói OA:**
- Tiêu chuẩn: 1.000.000 đ/năm (tối đa 5 nhân sự).
- Tăng trưởng: 2.500.000 đ/năm, có chatbot và tự động hoá của Zalo, 15 nhân sự.
- Toàn diện: 6.000.000 đ/năm.

**Tin ZBS mẫu tuỳ chỉnh:** 300 đ/tin qua SĐT, 210 đ/tin qua UID. Nút thao tác đầu tiên miễn phí, mỗi nút thêm 100 đ.

**Tin Tư vấn:** miễn phí trong 48 giờ từ tương tác cuối.

**Giả định số tin ZBS mỗi căn mỗi tháng:**
- Thấp: 1 tin (chỉ thông báo hoá đơn).
- Trung bình: 2,5 tin (thêm nhắc và xác nhận thanh toán).
- Cao: 4 tin (thêm quá hạn, hợp đồng, sửa chữa).

**Chi phí tin ZBS mỗi tháng (giá qua SĐT):**

| Quy mô | Thấp | Trung bình | Cao |
|---|---|---|---|
| 200 căn | 60.000 đ | 150.000 đ | 240.000 đ |
| 500 căn | 150.000 đ | 375.000 đ | 600.000 đ |
| 1.000 căn | 300.000 đ | 750.000 đ | 1.200.000 đ |

Gửi qua UID cho khách đã liên kết giảm khoảng 30%.

**Chi phí khác:**
- Hosting: 0 đ khi chạy trên máy anh. Cloudflare Tunnel miễn phí nhưng cần một tên miền trỏ về Cloudflare.
- Máy chủ thuê, nếu cần chạy 24/7: chưa tính, sẽ báo giá ở giai đoạn 5.
- Chi phí AI: 0 đ khi dùng chatbot luật.

**Công thức:** tin/tháng = số căn × tin/căn; chi phí = Σ(số tin × đơn giá mẫu) + gói OA/12.

## 11. Giai đoạn

| GĐ | Mục tiêu | Cần tài khoản Zalo? | Nghiệm thu |
|---|---|---|---|
| 0 | Bảng CSDL, `zalo-worker.ps1`, **Zalo giả lập** chạy trên máy (đúng endpoint, đúng định dạng), trang cài đặt, hộp thư, liên kết khách, hàng đợi thông báo, kiểm thử tự động | Không | Toàn bộ kịch bản kiểm thử ở mục 12 chạy đạt trên bản sao CSDL |
| 1 | Kết nối OA thật: OAuth PKCE, lưu token mã hoá, tự làm mới (có khoá chống làm mới đồng thời), cảnh báo token | Có (bước 1–5, 9–10) | Token tự làm mới qua 2 chu kỳ 25 giờ |
| 2 | Webhook thật qua Cloudflare Tunnel, hộp thư hai chiều, trả lời tin Tư vấn | Có (bước 6) | Nhắn từ Zalo của anh và thấy trên web trong vài giây |
| 3 | ZBS: 9 mẫu, gửi thử ở chế độ development, sau đó gửi thật có duyệt lô | Có (bước 7–8) | Tin đến điện thoại quản trị viên; số đếm và chi phí khớp |
| 4 | Quy tắc tự động, bảng thống kê, chatbot luật, khách tiềm năng và lịch xem phòng | — | Chạy thử 1 toà trong 2 tuần |
| 5 | Vận hành 24/7: máy luôn bật hoặc máy chủ thuê, sao lưu tự động | Tuỳ phương án | Theo kế hoạch riêng |

**MVP đề xuất: GĐ 0 + 1 + 2 + 3** (hộp thư, liên kết khách, thông báo hoá đơn và nhắc thanh toán có duyệt). Chatbot, khách tiềm năng và bảng thống kê để GĐ 4.

## 12. Kịch bản kiểm thử (chạy trên Zalo giả lập và bản sao CSDL)

1. Kết nối thành công.
2. Access token hết hạn → tự làm mới.
3. Refresh token sai hoặc hết hạn → báo "cần kết nối lại", ngừng gửi, không mất hàng đợi.
4. Hai tiến trình cùng làm mới token → chỉ một lần gọi Zalo.
5. Webhook gửi trùng (`num_retry`) → chỉ một tin trong hội thoại.
6. Chữ ký sai → 401, không ghi gì.
7. Khách chưa tương tác 7 ngày → nút trả lời bị khoá, kèm lý do.
8. Mẫu chưa duyệt → không cho gửi.
9. Lỗi `-32` (vượt giới hạn tốc độ) → thử lại có giãn cách.
10. Zalo lỗi 5xx hoặc mất mạng → website vẫn tạo và duyệt hoá đơn bình thường; tin chờ gửi lại.
11. Hoá đơn đã thu đủ trước giờ nhắc → lệnh nhắc tự huỷ.
12. Kế toán thử trả lời tin, CSKH thử đổi cấu hình → bị từ chối ở `web.can()`.
13. Khách A hỏi bot về hoá đơn của phòng B → từ chối.
14. 500 thông báo cùng lúc → không trùng, không vượt giới hạn tốc độ, đo thời gian.
15. Vượt ngân sách → dừng gửi và báo.
16. Hồi quy: mở lại 30 trang hiện có, kiểm tra không lỗi.

**Kết quả GĐ 0 (09/12/2026, trên bản sao CSDL và Zalo giả lập):**
- Kiểm thử máy chủ tự động: **64/64 đạt**, gồm các mục 1–3, 5–12, 14, 15 ở trên, cộng thêm các mục sau:
  - mã liên kết đúng, sai và dùng lại;
  - `#AG TAT`/`#AG BAT`, và nhân viên không bật lại được thông báo khách đã tự tắt;
  - khách chia sẻ SĐT → liên kết chờ xác nhận;
  - sự kiện cũ (phát lại) bị bỏ qua;
  - gửi thử chế độ development;
  - tin thiếu số liệu không được gửi.
- Mục 4: khoá làm mới token có trong mã, chưa có kịch bản kiểm thử riêng.
- Mục 13: chưa áp dụng (chatbot để GĐ 4).
- Mục 16: mới kiểm tra lại trang Hoá đơn và Phân quyền.
- 500 thông báo: gửi đủ, không trùng, khoảng 85 tin/phút trên máy này. Thời gian tổng bị kéo dài vì máy ngủ giữa chừng (xem mục 15).
- Giao diện, kiểm thử bằng Chrome headless:
  - 4 trang hoạt động; trả lời khách thì nội dung HTML được hiển thị dạng chữ, không bị chạy;
  - bố cục điện thoại 390 px đúng;
  - người không phải quản trị không thấy cấu hình;
  - bản không có máy chủ (GitHub Pages) ẩn menu Zalo và hiện lời giải thích.

## 13. File (GĐ 0 đã làm)

**Mới:**
- `server/zalo-schema.sql`: bảng, hàm, quyền `zalo:*`. Chạy lại mỗi lần khởi động, idempotent, chỉ trong schema `web`.
- `server/zalo-lib.ps1`: đọc cấu hình, chữ ký webhook, gọi HTTP.
- `server/zalo-worker.ps1`: webhook, OAuth, gửi tin, làm mới token, lập lịch. Chạy bằng `start-zalo.cmd`.
- `server/zalo-mock.ps1`: Zalo giả lập (cùng endpoint, cùng định dạng, có công tắc tạo lỗi).
- `server/zalo-rollback.sql`: gỡ module (chạy tay).
- `assets/zalo.js` và 4 trang `pages/zalo-inbox.html`, `zalo-notify.html`, `zalo-links.html`, `zalo-settings.html`.

**Sửa (không đổi chức năng cũ):**
- `server/server.ps1`: route `POST /api/zalo`; lỗi module Zalo chỉ tắt Zalo, không làm dừng website.
- `server/client.js`: `AG_DB.zalo(action, data)`.
- `server/config.example.json`: mục `zalo`.
- `assets/layout.js`: menu "Zalo & CSKH" (chỉ hiện khi chạy máy chủ PostgreSQL).
- `assets/mock-db.js`, `pages/permissions.html`: module `zalo`.
- `assets/styles.css`: mục "Zalo & CSKH".

**Chưa làm (để GĐ sau):** nút "Gửi Zalo" trên trang Hoá đơn, chatbot, khách tiềm năng, bảng thống kê, hướng dẫn Cloudflare Tunnel.

## 15. Vận hành

**Khởi động:** `start-database.cmd` (website) rồi `start-zalo.cmd` (worker). Website vẫn chạy bình thường khi worker tắt; tin chờ trong hàng đợi.

**Cấu hình** trong `server/config.local.json` (git-ignore), mục `zalo`. Lần đầu chạy, máy chủ tự thêm mục này ở chế độ giả lập và tự sinh `token_key`.

| Khoá | Tương đương biến môi trường | Ghi chú |
|---|---|---|
| `enabled` | `ZALO_ENABLED` | `false` thì tắt hẳn module (không tạo bảng, worker không chạy) |
| `mode` | `ZALO_MODE` | `mock` (mặc định, không gửi tin thật) hoặc `live` |
| `app_id` | `ZALO_APP_ID` | Trên trang Zalo for Developers |
| `app_secret` | `ZALO_APP_SECRET` | Bí mật. Chỉ worker dùng |
| `oa_secret_key` | `ZALO_OA_SECRET_KEY` | Bí mật. Kiểm tra chữ ký webhook |
| `public_url` | `ZALO_PUBLIC_URL` | Địa chỉ HTTPS công khai trỏ về worker (Cloudflare Tunnel). Webhook = `public_url/zalo/webhook`, callback = `public_url/zalo/oauth/callback` |
| `worker_port`, `mock_port` | | Mặc định 8090, 8091, chỉ nghe localhost |
| `token_key` | `ZALO_TOKEN_KEY` | Khoá mã hoá token trong CSDL. **Mất khoá thì phải kết nối lại OA** (không mất dữ liệu khác) |
| `keep_awake` | | Mặc định bật: worker giữ máy không tự ngủ |

**Máy chạy worker không được ngủ.** Khi kiểm thử, máy vào chế độ ngủ (Modern Standby) hai lần và worker đứng theo. Khi máy ngủ, webhook không trả lời; Zalo gửi lại 5 lần trong khoảng 2 giờ rồi **tắt webhook**, phải bật lại trên trang Developers. Worker có đăng ký với Windows để giữ máy thức (`keep_awake`, thấy trong `powercfg /requests`). Nhưng **trên laptop dùng Modern Standby (như máy hiện tại), máy vẫn ngủ khi màn hình tự tắt**: lúc kiểm thử, máy vẫn ngủ 5 lần dù đã bật `keep_awake`. Muốn vận hành thật thì máy chạy worker phải luôn cắm điện, không gập nắp, và đặt trong Cài đặt → Hệ thống → Nguồn: "Khi cắm sạc, tắt màn hình sau" và "cho máy ngủ sau" = **Không bao giờ**. Cách khác là dùng một máy để bàn hoặc máy chủ thuê (GĐ 5).

**An toàn khi gửi:**
- Tin đã gửi tới Zalo nhưng không ghi được kết quả (mất điện, máy ngủ) sẽ thành *Lỗi – không rõ kết quả* sau 10 phút, **không tự gửi lại** để tránh khách nhận hai lần.
- Khách nhắn `#AG TAT` thì nhân viên không bật lại thông báo thay khách được.
- Mọi thao tác duyệt, huỷ, liên kết, đổi cấu hình được ghi vào `public.audit_logs`.

**Gỡ module:** xem đầu file `server/zalo-rollback.sql` (sao lưu, tắt worker, đặt `enabled: false`, rồi chạy file).

## 14. Giới hạn còn lại

- Webhook phụ thuộc máy anh bật và có Internet, cho tới GĐ 5.
- Không có tin nhắn khi khách chưa từng tương tác với OA; ZBS qua SĐT chỉ đến được nếu số đó dùng Zalo.
- Website chưa có phạm vi theo toà nhà cho nhân viên (mục 8).
- Giá và chính sách Zalo thay đổi theo thời kỳ; trang cài đặt sẽ cho sửa đơn giá thay vì gắn cứng.
