/* ============================================================
   AG^House.vn — Shared frontend helpers (vanilla JS, static mode)
   Dùng MockDB.api() để giả lập backend REST.
   ============================================================ */
(function (global) {
  'use strict';

  async function api(path, opts = {}) {
    try { return await MockDB.api(path, opts); }
    catch (err) { throw err; }
  }

  const fmt = {
    vnd(n) { return (Number(n) || 0).toLocaleString('vi-VN') + ' ₫'; },
    num(n) { return (Number(n) || 0).toLocaleString('vi-VN'); },
    date(iso) {
      if (!iso) return '—';
      const d = new Date(iso); if (isNaN(d)) return iso;
      return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
    },
    short(s, n = 40) { s = s || ''; return s.length > n ? s.substring(0, n) + '...' : s; },
  };

  function toast(msg, kind = '') {
    const t = document.createElement('div');
    t.className = 'toast ' + kind;
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2800);
  }

  function confirmAsync(msg) { return new Promise(r => r(window.confirm(msg))); }
  function openModal(id) { document.getElementById(id)?.classList.add('is-open'); }
  function closeModal(id) { document.getElementById(id)?.classList.remove('is-open'); }

  function qs(key, def = null) {
    return new URLSearchParams(location.search).get(key) ?? def;
  }

  // Escape HTML — dùng cho MỌI dữ liệu người dùng nhập khi render qua innerHTML / template string
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[&<>"']/g, c => ESC_MAP[c]);
  }

  global.AG = { api, fmt, toast, confirmAsync, openModal, closeModal, qs, esc };
})(window);
