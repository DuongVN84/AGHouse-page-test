# AG^House.vn — Website Demo (Static HTML + CSS + JS)

Website quản lý căn hộ dịch vụ **AG^House.vn**, đóng gói dạng **HTML/CSS/JS thuần**, không cần backend, deploy trực tiếp lên **GitHub Pages**.

Dữ liệu demo lưu ở `localStorage` trình duyệt (MockDB), nên mọi thao tác CRUD đều chạy ngay mà không cần server.

## 🚀 Deploy lên GitHub Pages (3 bước)

1. **Push repo lên GitHub**:
   ```bash
   cd aghouse_static
   git init
   git add .
   git commit -m "AG^House.vn — initial"
   git branch -M main
   git remote add origin https://github.com/<username>/aghouse.git
   git push -u origin main
   ```

2. **Bật GitHub Pages**:
   - Vào repo trên GitHub → Settings → Pages
   - Source: **Deploy from a branch**
   - Branch: **main** / `/` (root)
   - Save

3. **Chờ 1–2 phút** → GitHub cấp URL dạng `https://<username>.github.io/aghouse/`

Mở link đó sẽ ra trang **Login**. Đăng nhập với `admin@aghouse.vn` / mật khẩu bất kỳ (demo).

## 📁 Cấu trúc file

```
aghouse_static/
├── index.html                   Trang chủ (Dashboard)
├── login.html                   Trang đăng nhập
├── pages/                       14 trang chức năng
│   ├── buildings.html           Danh sách toà nhà
│   ├── building-form.html       Form thêm/sửa toà (có preview phòng real-time; ?id= để sửa)
│   ├── rooms.html               Danh sách phòng theo toà — thêm/sửa/xoá phòng
│   ├── tenants.html             Danh sách khách thuê
│   ├── tenant-form.html         Form thêm khách gộp 3 phần
│   ├── contracts.html           Hợp đồng — 3 tabs
│   ├── contract-templates.html  Mẫu HĐ Word + chip ô tự điền
│   ├── tamtru.html              Tạm trú — 3 tabs
│   ├── invoices.html            Hoá đơn tháng — empty state + tạo hàng loạt
│   ├── utilities.html           Ghi chỉ số điện nước
│   ├── issues.html              Sự cố & báo hỏng
│   ├── vehicles.html            Phương tiện
│   ├── finance.html             Thu chi (sổ quỹ)
│   ├── permissions.html         Phân quyền — Users/Roles/Ma trận
│   └── settings.html            Cài đặt hệ thống
├── assets/
│   ├── styles.css               Theme Blue + Pink + White (~1,000 dòng)
│   ├── aghouse.js               API wrapper + fmt + toast + modal
│   ├── mock-db.js               Giả lập REST API bằng localStorage
│   ├── layout.js                Inject sidebar + topbar vào mọi trang
│   └── logo.svg                 Logo AG^House (gradient blue→pink)
├── .nojekyll                    Yêu cầu GitHub Pages không áp Jekyll
└── README.md                    File này
```

Tổng **16 HTML + 4 JS + 1 CSS + 1 SVG = 22 file, ~500 KB**.

## 🧪 Chạy thử local (không cần backend)

Cách 1 — Open trực tiếp:
```bash
# Mở index.html → sẽ redirect sang login.html nếu chưa đăng nhập
open index.html   # mac
start index.html  # windows
xdg-open index.html  # linux
```

Cách 2 — Serve với HTTP local server (tránh CORS với một số trình duyệt):
```bash
# Python 3
python3 -m http.server 8000
# → mở http://localhost:8000
```

```bash
# Hoặc Node
npx serve .
# → mở URL show ra
```

## 🧩 Dữ liệu demo seeded sẵn

Lần đầu mở, MockDB tự tạo:
- 3 user (admin / manager / accountant)
- 6 vai trò × 65 permissions
- 1 chủ nhà (owner)
- 3 toà × 25 phòng
- 15 khách thuê × 15 hợp đồng đang hiệu lực
- 10–12 phương tiện (xe máy)
- 15 bản ghi tạm trú (pending/done)
- 15 hoá đơn tháng hiện tại (draft/sent/paid)

**Reset data**: vào `/pages/settings.html` → "🔄 Reset dữ liệu demo" hoặc chạy trong console: `MockDB.reset()`.

## ✨ Tính năng đã có

✅ Login với 3 vai trò (Chủ nhà / Quản lý / Kế toán)
✅ Dashboard với 6 KPI card + chart doanh thu 6 tháng + feed cần làm hôm nay
✅ CRUD toà nhà với form phức tạp: 3 kiểu đánh số, tầng khác (hầm/trệt/lửng), preview grid phòng real-time, bảng chỉnh số phòng mỗi tầng
✅ Form thêm khách gộp 3 section (Khách + HĐ gắn kèm + Phương tiện dynamic +/-), toggle khai tạm trú tự động
✅ Hợp đồng — 3 tabs (Đang HL / Sắp hết / Đã KT) + export Word (mock) + kết thúc HĐ
✅ Mẫu hợp đồng — 11 chip ô tự điền click-to-copy, upload .docx
✅ Tạm trú — 3 tabs, copy link Zalo cho khách tự khai
✅ Hoá đơn — empty state tháng mới + tạo hàng loạt tự động (prorata + điện + nước + xe)
✅ Ghi điện nước batch cho cả toà, tự tính "Số dùng", chỉ số đầu lấy từ cuối tháng trước
✅ Hoá đơn tính điện/nước từ chỉ số đã ghi + giá trong Cài đặt + phí gửi xe
✅ Sự cố — tạo/sửa/chuyển trạng thái, ghi chi phí sửa
✅ Thu chi — ghi khoản thu/chi, KPI tháng = tiền hoá đơn đã thu + thu khác − chi
✅ Cài đặt — lưu giá điện nước, hạn hoá đơn, bảo mật (localStorage)
✅ Phân quyền — 3 tab: Users / Roles chi tiết / Ma trận quyền
✅ Phân quyền ẩn menu tự động theo role (RBAC client-side)
✅ Responsive 3 breakpoint (1100px / 820px / 560px)

## ⚠️ Giới hạn của bản static demo

- Dữ liệu chỉ lưu local trong 1 trình duyệt. Mở trình duyệt/máy khác là không thấy.
- Không có bảo mật thật (mật khẩu bất kỳ cũng đăng nhập được — chỉ demo UI).
- Export Word chỉ trả về link mock.
- Không có upload ảnh CCCD thật (chỉ UI).
- Không gửi Zalo/SMS/Email thật.
- Không có webhook ngân hàng.

Để có đầy đủ các tính năng thật (bảo mật, tích hợp VN ngân hàng, OCR CCCD, Zalo OA), dùng bản **`aghouse_backend/`** (PHP Laravel 10 + MySQL 8) cùng repo.

## 🔄 Thay MockDB bằng backend thật

Khi backend Laravel đã deploy ở `https://api.aghouse.vn/v1`, chỉ cần sửa 1 file `assets/aghouse.js`:

```javascript
async function api(path, opts = {}) {
    const res = await fetch('https://api.aghouse.vn/v1' + path, {
        ...opts,
        headers: {
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + localStorage.getItem('aghouse_token'),
            ...(opts.headers || {}),
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const json = await res.json();
    if (!res.ok) throw json;
    return json;
}
```

Và xoá file `mock-db.js` (hoặc đổi `<script src="mock-db.js">` thành không include). Toàn bộ 16 trang vẫn chạy nguyên.

## 🎨 Thiết kế brand

- **Logo**: Mái nhà `^` gradient Blue→Pink, chữ "AG" ở giữa
- **Palette**: Primary `#4F6DF5` + Accent `#EC4899` + White + Navy `#0F1E3C`
- **Typography**: Calibri / Segoe UI / Inter
- **Icon**: Emoji + inline SVG (zero dependencies)

---

**Tác giả:** AG^House team. **License:** Proprietary. **Demo:** https://\<username>.github.io/aghouse/
