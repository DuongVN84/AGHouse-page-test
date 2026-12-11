/* ============================================================
   AG^House.vn — Shared frontend helpers (vanilla JS, static mode)
   Dùng MockDB.api() để giả lập backend REST.
   ============================================================ */
(function (global) {
  'use strict';

  // Lệnh DELETE nào chưa qua hộp xác nhận (opts.confirmed) đều bị hỏi lại ở đây → không trang nào xoá thẳng được
  async function api(path, opts = {}) {
    if (String(opts.method || '').toUpperCase() === 'DELETE' && !opts.confirmed && !await confirmDelete({}))
      throw { error: { code: 'CANCELLED', message: 'Đã huỷ, dữ liệu chưa bị xoá' } };
    return MockDB.api(path, opts);
  }
  // Lỗi của lệnh mà trang không tự bắt (VD không có quyền) → vẫn báo cho người dùng
  global.addEventListener('unhandledrejection', (e) => { const m = e.reason?.error?.message; if (m) toast(m, 'error'); });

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

  /* Hộp xác nhận. Trả về true chỉ khi bấm nút đồng ý; Esc, bấm ra ngoài, nút Huỷ → false. Con trỏ đặt sẵn ở nút Huỷ. */
  function ask({ title, text = '', items = [], note = '', ok = 'Đồng ý', cancel = 'Huỷ', danger = false }) {
    return new Promise((resolve) => {
      const d = document.createElement('dialog'), list = items.filter(Boolean);
      d.className = 'ask' + (danger ? ' ask--danger' : ''); d.setAttribute('role', 'alertdialog'); d.setAttribute('aria-labelledby', 'askTitle'); d.setAttribute('aria-describedby', 'askText');
      d.innerHTML = `<div class="ask__in"><h3 id="askTitle">${esc(title)}</h3><div id="askText">${text ? `<p>${esc(text)}</p>` : ''}
        ${list.length ? `<ul>${list.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}${note ? `<p class="ask__note">${esc(note)}</p>` : ''}</div>
        <div class="form-actions"><button type="button" class="btn btn--ghost" data-v="" autofocus>${esc(cancel)}</button><button type="button" class="btn ${danger ? 'btn--danger' : 'btn--primary'}" data-v="1">${esc(ok)}</button></div></div>`;
      let yes = false;
      d.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { yes = !!b.dataset.v; d.close(); } else if (e.target === d) d.close(); });
      d.addEventListener('keydown', (e) => e.stopPropagation()); // Esc chỉ đóng hộp này, không đóng cửa sổ phía sau
      d.addEventListener('close', () => { d.remove(); resolve(yes); });
      document.body.appendChild(d); d.showModal();
    });
  }
  const confirmAsync = (msg) => ask({ title: 'Xác nhận', text: msg });
  // Dùng trước MỌI thao tác xoá: what = tên thứ bị xoá, items = chi tiết / hệ quả
  const confirmDelete = ({ what = 'dữ liệu này', title, text = '', items, note = 'Không thể khôi phục trên website sau khi xoá.', ok = 'Xoá' }) =>
    ask({ title: title || `Xoá ${what}?`, text, items, note, ok, cancel: 'Không, quay lại', danger: true });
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

  // Phân trang: ghi thông tin + nút vào #pgInfo, #pgNav; trả về các dòng của trang hiện tại. go(trang) được gọi khi bấm.
  function pager(rows, page, per, unit, go) {
    const pages = Math.max(1, Math.ceil(rows.length / per)); page = Math.min(page, pages);
    const from = (page - 1) * per, list = rows.slice(from, from + per), nav = document.getElementById('pgNav');
    document.getElementById('pgInfo').innerHTML = `Hiển thị <b>${rows.length ? from + 1 : 0} – ${from + list.length}</b> trong <b>${rows.length}</b> ${unit}`;
    const nums = [...new Set([1, page - 1, page, page + 1, pages])].filter(p => p >= 1 && p <= pages);
    const btn = (p, t, on, off) => `<button type="button" data-p="${p}" ${on ? 'class="is-on" aria-current="page"' : ''} ${off ? 'disabled' : ''}>${t}</button>`;
    nav.innerHTML = btn(page - 1, '‹', false, page === 1) + nums.map((p, i) => (i && p - nums[i - 1] > 1 ? '<span>…</span>' : '') + btn(p, p, p === page)).join('') + btn(page + 1, '›', false, page === pages);
    nav.onclick = (e) => { const b = e.target.closest('button[data-p]'); if (b) go(Number(b.dataset.p)); };
    return list;
  }

  /* Sau khi lưu dữ liệu dùng để tính tiền (phí phòng/toà, giá hợp đồng, chỉ số, xe, giá mặc định):
     tìm hoá đơn nháp bị lệch, cho xem số cũ → mới và chỉ cập nhật khi người dùng đồng ý.
     scope: { building_id | room_id | contract_id | tenant_id | invoice_id, month, year }; fields: ['service','rent','elec','water','vehicle']; reason: ghi vào lịch sử. */
  async function offerRecalc(scope, fields, reason) {
    try {
      const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(scope || {}).filter(([, v]) => v !== null && v !== undefined && v !== '')), fields: fields.join(',') });
      const { data } = await api('/invoices/recalc?' + q);
      const items = data.items || [], skipped = data.skipped || [];
      if (!items.length && !skipped.length) return 0;
      const can = typeof MockDB === 'undefined' || MockDB.can('invoices', 'edit');
      const line = (x) => `${x.building} / ${x.room}${x.tenant ? ' · ' + x.tenant : ''} (tháng ${x.month}/${x.year}): ${x.changes.map(c => `${c.label} ${fmt.vnd(c.from)} → ${fmt.vnd(c.to)}`).join(', ')} · tổng ${fmt.vnd(x.from_total)} → ${fmt.vnd(x.total)}`;
      const skipNote = skipped.length ? `${skipped.length} hoá đơn đã sửa tay nên không tự tính lại (${skipped.slice(0, 3).map(x => x.room).join(', ')}${skipped.length > 3 ? '…' : ''}) — mở trang Hoá đơn để sửa.` : '';
      if (!items.length) { toast(skipNote, ''); return 0; }
      if (!can) { toast(`${items.length} hoá đơn nháp đang dùng số cũ. Nhờ người có quyền sửa hoá đơn bấm "Tính lại".`, ''); return 0; }
      const ok = await ask({ title: `Cập nhật ${items.length} hoá đơn nháp theo dữ liệu mới?`,
        text: 'Các hoá đơn chưa gửi, chưa thu tiền dưới đây đang tính theo số cũ:',
        items: items.slice(0, 8).map(line).concat(items.length > 8 ? [`… và ${items.length - 8} hoá đơn khác`] : []),
        note: [items.some(x => x.reviewed) && 'Hoá đơn đã kiểm tra sẽ phải kiểm tra lại.', skipNote, 'Hoá đơn đã gửi, đã thu tiền hoặc của tháng cũ không bị thay đổi.'].filter(Boolean).join(' '),
        ok: 'Cập nhật hoá đơn', cancel: 'Để sau' });
      if (!ok) return 0;
      const { data: r } = await api('/invoices/recalc', { method: 'POST', body: { ids: items.map(x => x.id), fields, reason } });
      toast(`Đã cập nhật ${r.updated} hoá đơn nháp`, 'success');
      return r.updated;
    } catch (err) { console.warn('[Tính lại hoá đơn]', err); toast('Không kiểm tra được hoá đơn nháp: ' + (err.error?.message || err.message || ''), 'error'); return 0; }
  }

  global.AG = { api, fmt, toast, ask, confirmAsync, confirmDelete, openModal, closeModal, qs, esc, pager, offerRecalc };
})(window);
