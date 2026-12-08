# CHANGELOG — style.css (giao diện AG^House.vn)

Mỗi phiên bản là một file cố định trong `assets/css/versions/style-vX.Y.Z.css`.
File đang dùng: `assets/styles.css`. Xem thử bản cũ: thêm `?css=1.0.0` vào URL bất kỳ trang nào,
hoặc chọn ở **Cài đặt → Giao diện**. Quay lại bản hiện hành: `?css=current`.

Quy trình: sửa `assets/styles.css` → chạy
`powershell -ExecutionPolicy Bypass -File tools\release-css.ps1 -Version X.Y.Z -Notes "mô tả"`.

Quy ước số phiên bản: `X.0.0` thiết kế lại / đổi bảng màu · `X.Y.0` thêm khối, thành phần · `X.Y.Z` sửa nhỏ.

<!-- releases -->

## [2.2.0] - 2026-12-08
- Thêm giao diện quản lý hợp đồng: soạn thảo kèm xem trước A4, mẫu hợp đồng, menu con; sửa cuộn ngang trên điện thoại


## [2.1.1] - 2026-12-05
- Thêm bảng đối chiếu "Dữ liệu trên phiếu" (.field-table) trong cửa sổ kiểm tra hoá đơn


## [2.1.0] - 2026-12-05
- Thêm khối Kiểm tra hoá đơn: cửa sổ rộng (.modal__dialog--wide), khung ảnh hoá đơn, danh sách kiểm tra theo mức lỗi/cảnh báo/thông tin, khối "Hoá đơn được lưu ở đâu"


## [2.0.1] - 2026-12-04
- Giảm cường độ hạt nhiễu & lỗ rỗ bê tông cho dễ đọc; nền trang dùng bê tông rất nhẹ (--wash-page); sơn tiêu đề bảng liền một dải trên cả hàng thead


## [2.0.0] - 2026-12-04
- Thiết kế lại chủ đề "Vật liệu": sơn hiệu ứng cam đất, bê tông sáng, xanh lá; màu theo khối dữ liệu (Tiền = cam đất, Con người = xanh lá, Tài sản/hệ thống = bê tông); sidebar sơn xanh lá; KPI xoay vòng 3 màu sơn


## [1.0.0] - 2026-11-30
- Thiết kế gốc: bảng màu Xanh dương `#4F6DF5` + Hồng `#EC4899` + Trắng.
