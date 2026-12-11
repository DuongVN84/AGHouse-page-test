# Phân hệ Phân tích kinh doanh

Tài liệu cho người vận hành và lập trình viên của AG^House. Kho mã này công khai, nên tài liệu không chứa số liệu kinh doanh thật.

## 1. Phạm vi và yêu cầu nghiệp vụ

| Trang | Chức năng |
|---|---|
| Hiệu quả kinh doanh (`analytics.html`) | 5 tab: Điều hành, Toà nhà (xem được từng căn), Tài chính, Khách hàng, Đầu tư. Lọc theo kỳ, toà, khu vực, phân khúc |
| Thị trường (`analytics-market.html`) | 10 chỉ tiêu World Bank từ 2014, số liệu lẻ có nguồn, mẫu giá căn tương đồng, chỉ số giá thuê |
| Dự báo và đầu tư (`analytics-plan.html`) | Dự báo 3, 6, 12, 36 tháng; ba kịch bản; độ nhạy; NPV, IRR, DSCR, hoàn vốn |
| Khuyến nghị (`analytics-advice.html`) | Hỏi đáp, danh sách khuyến nghị, kế hoạch hành động có duyệt |
| Báo cáo định kỳ (`analytics-report.html`) | Báo cáo 15 mục theo tháng, quý, năm; in hoặc lưu PDF; Excel 8 trang tính |
| Dữ liệu và mục tiêu (`analytics-setup.html`) | Độ đầy đủ, hồ sơ toà nhà, ngân sách, marketing, khảo sát, mục tiêu, ngưỡng, từ điển KPI |

Quy tắc bắt buộc:

1. Đơn vị đếm là căn-tháng. Căn có hoá đơn tiền phòng trong tháng thì coi là có khách.
2. Toà chưa có hoá đơn của tháng là *chưa có dữ liệu*, không phải phòng trống.
3. So sánh hai kỳ chỉ dùng các toà có đủ dữ liệu ở cả hai kỳ.
4. Toà thiếu một loại chi phí bắt buộc (mặc định: thuê mặt bằng, điện, nước, nhân công) thì không tính lợi nhuận. Chi phí thiếu không được coi là 0.
5. Doanh thu theo hoá đơn, dòng tiền theo tiền đã thu. Tiền cọc không phải doanh thu.
6. Chi chung chia cho các toà theo số căn.
7. Mục tiêu và thang điểm là mức nội bộ, không phải chuẩn ngành.
8. Số liệu thị trường nhóm D (chưa kiểm chứng hoặc không có đường dẫn) không được dùng để tính.
9. Hệ thống chỉ đề xuất. Việc mới luôn ở trạng thái Chờ duyệt; duyệt cần quyền `analytics:edit`.

Công thức, nguồn, người phụ trách và cách xử lý khi thiếu dữ liệu của từng chỉ số nằm trong mảng `K` của `assets/analytics.js` và hiện ở tab Từ điển KPI.

## 2. Luồng dữ liệu

```mermaid
flowchart LR
  A[Hoá đơn, hợp đồng, phòng, điện nước, sổ thu chi] --> D[GET /analytics/data]
  B[bi_records: hồ sơ, ngân sách, marketing, mục tiêu] --> D
  D --> P[BI.prepare: ô dữ liệu toà × tháng]
  P --> K[KPI, điểm, cảnh báo]
  P --> F[Dự báo, kịch bản]
  P --> R[Khuyến nghị, hỏi đáp]
  M[market-data.js và API World Bank] --> U
  K --> U[Trang, báo cáo, Excel]
  F --> U
  R --> U
  R --> X[Kế hoạch hành động] --> B
```

`/analytics/data` không chứa tên, số điện thoại hay giấy tờ của khách thuê.

## 3. Cơ sở dữ liệu

Chỉ thêm một bảng. Các bảng khác dùng lại bảng có sẵn.

```mermaid
erDiagram
  buildings ||--o{ rooms : "có"
  rooms ||--o{ contracts : "cho thuê"
  contracts ||--o{ invoices : "lập"
  rooms ||--o{ utility_readings : "ghi số"
  buildings ||--o{ finance_entries : "thu chi"
  buildings ||--o{ bi_records : "bổ sung"
  bi_records { bigint id PK
    text kind
    bigint building_id FK
    jsonb data
    bigint created_by
    timestamptz created_at
    timestamptz updated_at }
```

| Nhóm dữ liệu | Nơi lưu |
|---|---|
| Toà, căn, khách, hợp đồng, doanh thu, chi phí, nhật ký | Bảng `public` có sẵn |
| Tài sản đầu tư, khoản vay, thuê toà | `bi_records`, kind `profile` |
| Ngân sách, marketing, khảo sát | `budget`, `marketing`, `survey` |
| Số liệu thị trường tự nhập và nguồn | `market` |
| Mục tiêu, ngưỡng, trọng số | `config` |
| Phương án đầu tư, kế hoạch hành động | `scenario`, `action` |
| Kết quả KPI, dự báo | Không lưu, tính lại mỗi lần mở để không lệch với số gốc |

## 4. API

| Đường dẫn | Quyền |
|---|---|
| `GET /analytics/data` | `analytics:view` |
| `POST /analytics/records` `{ kind, building_id, data }` | `analytics:create`; ghi đè hồ sơ, ngân sách, mục tiêu cần thêm `edit` |
| `PUT /analytics/records/:id` `{ data }` | `analytics:edit` |
| `DELETE /analytics/records/:id` | `analytics:delete` |

PostgreSQL kiểm tra quyền lần nữa trong `web.commit()`, và `web.snapshot()` không gửi `bi_records` cho người không có quyền xem.

## 5. Danh sách file

- Mới: `assets/analytics.js` (tính toán), `analytics-advisor.js` (hỏi đáp), `analytics-ui.js` (giao diện chung), `market-data.js` (số liệu có nguồn), 6 trang `pages/analytics*.html`.
- Sửa: `assets/mock-db.js` (API, 5 loại chi mới), `assets/layout.js` (menu), `assets/finance.js` (màu loại chi), `assets/styles.css`, `pages/permissions.html`, `server/schema.sql`, `server/client.js`.

## 6. Cài đặt và chuyển đổi CSDL

1. Sao lưu: `pg_dump -Fc` ra thư mục ngoài kho mã.
2. Chạy `start-database.cmd`. Khi khởi động, máy chủ áp dụng `server/schema.sql`: tạo `web.bi_records` và 5 quyền `analytics:*`. Chạy lại nhiều lần không sao.
3. Mở website, nhấn Ctrl+F5.
4. Vào Phân quyền, cấp mục Phân tích cho người cần xem. Lúc đầu chỉ quản trị viên có quyền.
5. Vào Dữ liệu và mục tiêu, nhập tiền thuê toà; ghi điện, nước, nhân công vào Sổ thu chi.

## 7. Quay lại bản cũ

1. Đưa mã nguồn về bản trước bằng git. Phân hệ chỉ đọc các bảng cũ, nên dữ liệu vận hành không bị ảnh hưởng.
2. Có thể giữ bảng `web.bi_records`: bản cũ không dùng tới.
3. Phiếu chi đã ghi bằng 5 loại mới (marketing, lãi vay, thuế, đầu tư, bất thường) cần đổi sang loại Khác trước khi dùng bản cũ.
4. Chỉ phục hồi từ bản sao lưu khi dữ liệu thật sự hỏng, vì sẽ mất các thay đổi sau lúc sao lưu.

## 8. Kiểm thử

Mọi lần thử ghi đều chạy trên bản sao CSDL, không chạy trên CSDL thật.

| Trường hợp | Kết quả mong đợi |
|---|---|
| Doanh thu, đã thu của một tháng | Bằng `SUM(total)`, `SUM(paid)` trong bảng `invoices`, trừ hoá đơn huỷ |
| Tách giá, lấp đầy, cơ cấu, số căn | Cộng lại bằng đúng thay đổi tiền phòng |
| Lợi nhuận từng toà, có chi chung | Cộng lại bằng lợi nhuận toàn doanh nghiệp |
| Chưa có chi phí | Chỉ số lợi nhuận hiện "Chưa đủ dữ liệu" kèm lý do |
| Mới nhập vốn chủ cho một phần số toà | ROE, ROIC không tính khi xem toàn doanh nghiệp |
| Kịch bản thu 100, chi đều, 12 tháng | NPV, IRR, hoàn vốn khớp tính tay |
| Vay ngắn hơn kỳ phân tích | Cuối kỳ không trừ lại dư nợ đã trả hết |
| Số liệu thị trường không có đường dẫn | Tự xếp nhóm D |
| Đường dẫn không phải http(s) | Từ chối |
| Tài khoản không có quyền | Không thấy menu, không nhận dữ liệu, CSDL từ chối ghi |
| Xoá bản ghi | Có hộp xác nhận; chọn không thì dữ liệu còn nguyên |
| Điện thoại rộng 390px | Trang không tràn ngang |

Tiêu chí nghiệm thu: mọi trường hợp trên đạt, các trang cũ vẫn mở bình thường, và số trên báo cáo khớp sổ của kế toán trong ít nhất một tháng đã khoá sổ.

## 9. Giới hạn hiện tại

- Hỏi đáp chạy theo luật, chưa kết nối mô hình ngôn ngữ.
- Cảnh báo chỉ hiện trên website, chưa gửi email hay tin nhắn. Báo cáo lập khi mở trang, chưa chạy theo lịch.
- Chưa dùng SARIMA, Prophet hay học máy: cần ít nhất 24 tháng dữ liệu để có mùa vụ.
- Chưa có tỷ lệ gia hạn, vì gia hạn đang ghi đè ngày kết thúc hợp đồng.
- Không lưu ngày khách trả tiền, nên dòng tiền tính theo kỳ hoá đơn.
- Chưa có loại căn hộ và diện tích, nên chưa lọc theo loại căn và chưa so giá theo m².
- Lõi tính toán đã thử với 5.000 căn và 24 tháng giả lập, mỗi phép tính dưới 1 giây. Việc tải toàn bộ CSDL về trình duyệt chưa thử ở quy mô này.
