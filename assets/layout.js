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
    { id: 'tenants',     icon: '👥', label: 'Khách thuê',       href: BASE + 'pages/tenants.html' },
    { id: 'tamtru',      icon: '🆔', label: 'Tạm trú',          href: BASE + 'pages/tamtru.html' },
    { id: 'invoices',    icon: '🧾', label: 'Hoá đơn',          href: BASE + 'pages/invoices.html' },
    { id: 'utilities',   icon: '⚡', label: 'Điện nước',        href: BASE + 'pages/utilities.html' },
    { id: 'issues',      icon: '🔧', label: 'Sự cố',            href: BASE + 'pages/issues.html' },
    { id: 'vehicles',    icon: '🚗', label: 'Phương tiện',       href: BASE + 'pages/vehicles.html' },
    { id: 'finance',     icon: '💰', label: 'Thu chi',          href: BASE + 'pages/finance.html' },
    { id: 'permissions', icon: '🛡️', label: 'Phân quyền',       href: BASE + 'pages/permissions.html' },
  ];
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
            <svg viewBox="0 0 48 48" width="36" height="36">
              <defs><linearGradient id="gSb" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" style="stop-color:var(--logo-from, #4F6DF5)"/><stop offset="100%" style="stop-color:var(--logo-to, #EC4899)"/>
              </linearGradient></defs>
              <rect width="48" height="48" rx="12" fill="url(#gSb)"/>
              <path d="M10 28 L24 12 L38 28" stroke="#FFF" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
              <circle cx="24" cy="12" r="2.2" fill="#FFF"/>
              <text x="24" y="39" text-anchor="middle" font-family="Arial" font-weight="800" font-size="12" fill="#FFF">AG</text>
            </svg>
          </span>
          <span class="logo-text">
            <span class="logo-ag">AG</span><span class="logo-roof">^</span><span class="logo-house">House</span><span class="logo-dot">.vn</span>
          </span>
        </div>
        <nav class="sidebar__nav">
          ${MENU.filter(m => MockDB.can(m.id, 'view')).map(m => `
            <a href="${m.href}" class="nav-item ${m.id === active ? 'is-active is-open' : ''}">
              <span class="nav-item__icon">${m.icon}</span>
              <span class="nav-item__label">${m.label}</span>
              ${m.sub ? '<span class="nav-item__chev" aria-hidden="true">&#9662;</span>' : ''}
            </a>
            ${m.sub ? `<div class="nav-sub">${m.sub.map(s => `<a href="${s.href}" class="nav-sub__item ${s.id === (document.body.dataset.sub || 'all') ? 'is-on' : ''}">${s.label}</a>`).join('')}</div>` : ''}
          `).join('')}
        </nav>
        <div class="sidebar__upgrade">
          <div class="upgrade-badge">GÓI</div>
          <div class="upgrade-title">Miễn phí</div>
          <a href="#" class="upgrade-link">Xem gói nâng cấp →</a>
        </div>
        <nav class="sidebar__footer">
          ${FOOTER.map(m => `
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
    shell.querySelector('.content').append(...pageNodes);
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
