/* ============================================================
   AG^House.vn — Shared Layout (sidebar + topbar)
   Inject vào mọi trang. Tự detect active menu từ <body data-active="...">.
   ============================================================ */
(function (global) {
  'use strict';

  const BASE = location.pathname.includes('/pages/') ? '../' : '';

  // Phiên bản giao diện (style.css): ?css=1.0.0 trên URL hoặc chọn ở trang Cài đặt.
  // Bản lưu nằm ở assets/css/versions/style-v<version>.css; lỗi tải → quay về assets/styles.css.
  (function applyCssVersion() {
    let v = null;
    try {
      const q = new URLSearchParams(location.search).get('css');
      if (q !== null) { if (q === '' || q === 'current') localStorage.removeItem('ag_css_version'); else localStorage.setItem('ag_css_version', q); }
      v = localStorage.getItem('ag_css_version');
    } catch (_) {}
    if (!v || !/^\d+\.\d+\.\d+$/.test(v)) return;
    const link = document.querySelector('link[rel="stylesheet"][href*="assets/styles.css"]');
    if (!link) return;
    const original = link.getAttribute('href');
    link.addEventListener('error', () => {
      link.setAttribute('href', original);
      try { localStorage.removeItem('ag_css_version'); } catch (_) {}
    }, { once: true });
    link.setAttribute('href', BASE + 'assets/css/versions/style-v' + v + '.css');
    document.documentElement.dataset.cssVersion = v;
  })();

  // Auth guard: chưa đăng nhập → về trang login (ẩn trang ngay để không nháy nội dung)
  if (!MockDB.currentUser()) {
    document.documentElement.style.display = 'none';
    location.replace(BASE + 'login.html');
    return;
  }
  const esc = (v) => (global.AG ? AG.esc(v) : String(v ?? ''));

  const MENU = [
    { id: 'dashboard',   icon: '📊', label: 'Tổng quan',       href: BASE + 'index.html' },
    { id: 'buildings',   icon: '🏢', label: 'Toà nhà & phòng', href: BASE + 'pages/buildings.html' },
    { id: 'contracts',   icon: '📄', label: 'Hợp đồng',        href: BASE + 'pages/contracts.html',
      sub: [{ id: 'all', label: 'Tất cả hợp đồng', href: BASE + 'pages/contracts.html' }, { id: 'templates', label: 'Mẫu hợp đồng', href: BASE + 'pages/contract-templates.html' }] },
    { id: 'tenants',     icon: '👥', label: 'Khách thuê',       href: BASE + 'pages/tenants.html',
      sub: [{ id: 'all', label: 'Danh sách khách', href: BASE + 'pages/tenants.html' }, { id: 'buildings', label: 'Theo toà nhà', href: BASE + 'pages/tenants-by-building.html' }, { id: 'tamtru', label: 'Tạm trú', href: BASE + 'pages/tamtru.html', need: 'tamtru' }] },
    { id: 'invoices',    icon: '🧾', label: 'Hoá đơn',          href: BASE + 'pages/invoices.html' },
    { id: 'utilities',   icon: '⚡', label: 'Điện nước',        href: BASE + 'pages/utilities.html' },
    { id: 'issues',      icon: '🔧', label: 'Sự cố',            href: BASE + 'pages/issues.html' },
    { id: 'vehicles',    icon: '🚗', label: 'Phương tiện',       href: BASE + 'pages/vehicles.html' },
    { id: 'finance',     icon: '💰', label: 'Thu chi',          href: BASE + 'pages/finance.html',
      sub: [{ id: 'all', label: 'Sổ thu chi', href: BASE + 'pages/finance.html' }, { id: 'report', label: 'Báo cáo', href: BASE + 'pages/finance-report.html' }, { id: 'tax', label: 'Thuế', soon: true }, { id: 'export', label: 'Xuất dữ liệu', href: BASE + 'pages/finance-export.html', need: 'finance:export' }] },
    { id: 'analytics',   icon: '📈', label: 'Phân tích',         href: BASE + 'pages/analytics.html',
      sub: [{ id: 'all', label: 'Hiệu quả kinh doanh', href: BASE + 'pages/analytics.html' }, { id: 'market', label: 'Thị trường', href: BASE + 'pages/analytics-market.html' }, { id: 'plan', label: 'Dự báo và đầu tư', href: BASE + 'pages/analytics-plan.html' },
        { id: 'advice', label: 'Khuyến nghị', href: BASE + 'pages/analytics-advice.html' }, { id: 'report', label: 'Báo cáo định kỳ', href: BASE + 'pages/analytics-report.html' }, { id: 'setup', label: 'Dữ liệu và mục tiêu', href: BASE + 'pages/analytics-setup.html' }] },
    // db: chỉ hiện khi chạy máy chủ PostgreSQL (Zalo cần worker và khoá bí mật trên máy chủ)
    { id: 'zalo',        icon: '💬', label: 'CSKH (Zalo/Telegram)', href: BASE + 'pages/zalo-inbox.html', db: true,
      sub: [{ id: 'all', label: 'Hộp thư', href: BASE + 'pages/zalo-inbox.html' }, { id: 'notify', label: 'Thông báo tự động', href: BASE + 'pages/zalo-notify.html' },
        { id: 'links', label: 'Liên kết khách', href: BASE + 'pages/zalo-links.html' }, { id: 'settings', label: 'Kết nối và cài đặt', href: BASE + 'pages/zalo-settings.html' }] },
    { id: 'permissions', icon: '🛡️', label: 'Phân quyền',       href: BASE + 'pages/permissions.html' },
  ];
  // Trang cần quyền gì: <body data-need="module:action">, mặc định là quyền xem mục đang mở
  // (Tạm trú nằm trong menu Khách thuê nhưng có quyền riêng)
  const need = document.body.dataset.need || (document.body.dataset.sub === 'tamtru' ? 'tamtru' : document.body.dataset.active || 'dashboard');
  const allowed = MockDB.can(...need.split(':'));
  if (!allowed && need === 'dashboard') { // không có quyền xem Tổng quan → vào thẳng mục đầu tiên được phép
    const first = MENU.find(x => MockDB.can(x.id, 'view') && (!x.db || global.AG_DB));
    if (first) { document.documentElement.style.display = 'none'; location.replace(first.href); return; }
  }
  const FOOTER = [
    { id: 'settings',  icon: '⚙️',  label: 'Cài đặt',  href: BASE + 'pages/settings.html' },
    { id: 'logout',    icon: '🚪',  label: 'Đăng xuất', href: '#', action: 'logout' },
  ];

  function render() {
    const active = document.body.dataset.active || 'dashboard';
    const user = MockDB.currentUser();
    const role = MockDB.currentRole();

    const sidebar = `
      <aside class="sidebar">
        <div class="sidebar__logo">
          <span class="logo-mark">
            <svg viewBox="0 0 48 48" width="38" height="38" aria-hidden="true">
              <defs><linearGradient id="gSb" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" style="stop-color:var(--logo-from, #209FBD)"/><stop offset="100%" style="stop-color:var(--logo-to, #135F73)"/>
              </linearGradient></defs>
              <rect width="48" height="48" rx="12" fill="url(#gSb)"/>
              <circle cx="36" cy="11" r="4.2" fill="#FFD467"/>
              <path d="M9 28 L24 12.5 L39 28" stroke="#FFF" stroke-width="3.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M17 28 h14" stroke="#FDB666" stroke-width="2.4" stroke-linecap="round"/>
              <text x="24" y="41" text-anchor="middle" font-family="'Segoe UI', Arial, sans-serif" font-weight="800" font-size="12" fill="#FFF" letter-spacing=".5">AG</text>
            </svg>
          </span>
          <span class="logo-text">
            <span class="logo-ag">AG</span><span class="logo-roof">^</span><span class="logo-house">House</span><span class="logo-dot">.vn</span>
          </span>
        </div>
        <nav class="sidebar__nav">
          ${MENU.filter(m => MockDB.can(m.id, 'view') && (!m.db || global.AG_DB)).map(m => `
            <a href="${m.href}" class="nav-item ${m.id === active ? 'is-active is-open' : ''}">
              <span class="nav-item__icon">${m.icon}</span>
              <span class="nav-item__label">${m.label}</span>
              ${m.sub ? '<span class="nav-item__chev" aria-hidden="true">&#9662;</span>' : ''}
            </a>
            ${m.sub ? `<div class="nav-sub">${m.sub.filter(s => !s.need || MockDB.can(...s.need.split(':'))).map(s => s.soon ? `<span class="nav-sub__item is-soon" aria-disabled="true">${s.label} <small>Đang phát triển</small></span>` : `<a href="${s.href}" class="nav-sub__item ${s.id === (document.body.dataset.sub || 'all') ? 'is-on' : ''}">${s.label}</a>`).join('')}</div>` : ''}
          `).join('')}
        </nav>
        <div class="sidebar__upgrade">
          <div class="upgrade-badge">GÓI</div>
          <div class="upgrade-title">Miễn phí</div>
          <a href="#" class="upgrade-link">Xem gói nâng cấp →</a>
        </div>
        <nav class="sidebar__footer">
          ${FOOTER.filter(m => m.action || MockDB.can(m.id, 'view')).map(m => `
            <a href="${m.href}" class="nav-item" ${m.action ? `data-action="${m.action}"` : ''}>
              <span class="nav-item__icon">${m.icon}</span>
              <span class="nav-item__label">${m.label}</span>
            </a>
          `).join('')}
        </nav>
      </aside>
    `;

    const topbar = `
      <header class="topbar">
        <button class="month-picker" id="monthBtn">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>
          <span>Tháng ${new Date().getMonth() + 1}</span>
        </button>
        <div class="search">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          <input type="text" placeholder="Tìm phòng, khách thuê, số điện thoại"/>
        </div>
        <div class="topbar__right">
          ${global.AG_DB ? `<span class="pill pill--green" title="Dữ liệu đọc/ghi trực tiếp vào PostgreSQL">🗄 PostgreSQL</span>` : ""}
          <span class="user-chip">
            <span class="user-chip__dot"></span>
            <span class="user-chip__name">${esc(user?.name || '—')}</span>
            <span class="user-chip__role">${esc(role?.name || '—')}</span>
          </span>
          <button class="icon-btn has-dot" title="Thông báo">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          </button>
          <button class="avatar">${esc((user?.name || 'U')[0].toUpperCase())}</button>
        </div>
      </header>
    `;

    // Wrap content vào main
    // DI CHUYỂN node gốc của trang vào .content (không dùng innerHTML) để giữ nguyên
    // element + event listener mà script của trang đã/ sẽ gắn.
    const pageNodes = Array.from(document.body.childNodes);
    const shell = document.createElement('div');
    shell.className = 'app';
    shell.innerHTML = `
        ${sidebar}
        <main class="main">
          ${topbar}
          <section class="content"></section>
        </main>
    `;
    const content = shell.querySelector('.content');
    if (allowed) content.append(...pageNodes);
    else { // giữ node của trang (ẩn) để script của trang không lỗi
      content.innerHTML = '<div class="card"><div class="empty-state"><div style="font-size:48px">🔒</div><div class="empty-state__title">Bạn chưa có quyền xem mục này</div><div>Liên hệ quản trị để được cấp quyền.</div></div></div><div style="display:none"></div>';
      content.lastElementChild.append(...pageNodes);
    }
    // data-can="module:action": ẩn nút khi không có quyền
    content.querySelectorAll('[data-can*=":"]').forEach(el => { if (!MockDB.can(...el.dataset.can.split(':'))) el.style.display = 'none'; });
    document.body.prepend(shell);

    // Event: logout
    document.querySelectorAll('[data-action="logout"]').forEach(el => el.addEventListener('click', (e) => {
      e.preventDefault();
      if (confirm('Đăng xuất khỏi hệ thống?')) {
        MockDB.api('/auth/logout', {method: 'POST'}).then(() => location.href = BASE + 'login.html');
      }
    }));

    document.getElementById('monthBtn')?.addEventListener('click', () => AG.toast('Bộ chọn tháng — tính năng GĐ 2'));
  }

  global.Layout = { render };

  // Render NGAY (layout.js được include cuối <body>, nội dung trang đã parse xong),
  // để script inline phía sau chạy trên DOM đã ở vị trí cuối cùng.
  if (document.body) render();
  else document.addEventListener('DOMContentLoaded', render);
})(window);
