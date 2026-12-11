/* ============================================================
   AG^House.vn — nối MockDB với PostgreSQL (qua server/server.ps1)
   Máy chủ tự chèn file này vào mọi trang; GitHub Pages không có file này nên vẫn dùng localStorage.

   Cách hoạt động: mock-db.js vẫn giữ toàn bộ nghiệp vụ (các route), chỉ đổi nơi lưu:
   1. Trước mỗi lệnh: đọc dữ liệu mới nhất từ PostgreSQL vào bộ nhớ (bỏ qua nếu vừa đọc — xem run()).
   2. Route chạy trên bộ nhớ → so sánh trước/sau → ra danh sách dòng thêm/sửa/xoá.
   3. Gửi lên máy chủ, ghi trong 1 transaction. Nếu dữ liệu vừa bị người khác sửa (409) → đọc lại, chạy lại.
   ============================================================ */
(function (global) {
  'use strict';
  const COLLECTIONS = ['roles', 'users', 'owners', 'buildings', 'rooms', 'tenants', 'contracts', 'contract_docs', 'vehicles', 'tamtru_records', 'invoices', 'utility_readings', 'issues', 'finance_entries', 'bi_records'];
  const SKIP = new Set(['id', 'created_at', 'updated_at']);
  let mem = {}, rev = null, loadedAt = 0, queue = Promise.resolve();

  function setState(j) {
    mem = {};
    Object.entries(j.state).forEach(([k, v]) => { mem[k] = JSON.stringify(v); });
    mem.current_user_id = JSON.stringify(j.user_id);
    rev = j.rev; loadedAt = Date.now();
  }
  function clear() { mem = {}; rev = null; loadedAt = 0; }

  /* ---------- Thông báo lỗi ---------- */
  const CONSTRAINT = {
    contracts_check: 'Ngày kết thúc hợp đồng phải sau ngày bắt đầu',
    utility_readings_check: 'Chỉ số điện mới phải lớn hơn hoặc bằng chỉ số cũ',
    users_email_key: 'Email đã tồn tại', buildings_code_key: 'Mã toà đã tồn tại',
    contracts_code_key: 'Số hợp đồng đã tồn tại', rooms_building_id_code_key: 'Số phòng đã tồn tại trong toà này',
  };
  const CODE = {
    NODB: 'Không kết nối được PostgreSQL — kiểm tra dịch vụ postgresql-x64-16 đang chạy',
    NETWORK: 'Không kết nối được máy chủ — kiểm tra cửa sổ start-database.cmd còn mở',
    INVALID: 'Sai email hoặc mật khẩu', LOCKED: 'Đăng nhập sai quá nhiều lần — hãy thử lại sau 15 phút',
    ORIGIN: 'Yêu cầu bị chặn vì không đến từ trang của hệ thống',AG401: 'Phiên đăng nhập đã hết, hãy đăng nhập lại',
    AG403: 'Tài khoản không có quyền thực hiện thao tác này', AG409: 'Dữ liệu vừa được người khác thay đổi, hãy thử lại',
    AG422: 'Mật khẩu cần ít nhất 8 ký tự', AG423: 'Phải còn ít nhất một tài khoản quản trị đang hoạt động', 23502: 'Thiếu thông tin bắt buộc', 23503: 'Dữ liệu đang được dùng ở nơi khác',
    23505: 'Dữ liệu bị trùng', 23514: 'Giá trị không hợp lệ', 22001: 'Nội dung quá dài',
  };
  function toError(e) {
    const c = e?.code || 'NETWORK';
    const msg = CONSTRAINT[e?.constraint] || CODE[c] || 'Lỗi cơ sở dữ liệu: ' + (e?.message || c);
    return { error: { code: c, message: msg + (c === 'AG403' && e.detail ? ` (${e.detail})` : '') } };
  }
  function banner(msg) {
    const show = () => {
      const d = document.createElement('div');
      d.setAttribute('role', 'alert'); d.textContent = '⛔ ' + msg;
      d.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:999;padding:12px 16px;background:#8E2A1C;color:#fff;font:600 14px "Segoe UI",sans-serif;text-align:center';
      document.body.appendChild(d);
    };
    if (document.body) show(); else document.addEventListener('DOMContentLoaded', show);
  }

  async function http(method, path, body) {
    let res, j = null;
    try {
      res = await fetch(path, { method, headers: { 'X-AG-Client': '1', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      j = await res.json();
    } catch (_) { throw { code: 'NETWORK' }; }
    if (!res.ok) throw j.error || { code: 'NETWORK' };
    return j;
  }

  /* ---------- So sánh trước / sau ---------- */
  const same = (a, b) => {
    const n = (v) => v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return n(a) === n(b);
  };
  function changed(a, b) {
    const d = {};
    Object.keys(b).forEach(k => { if (!SKIP.has(k) && !same(a[k], b[k])) d[k] = b[k]; });
    return Object.keys(d).length ? d : null;
  }
  function diff(before, after) {
    const ops = [];
    COLLECTIONS.forEach(c => {
      if (before[c] === after[c]) return;
      const old = new Map(JSON.parse(before[c] || '[]').map(r => [String(r.id), r]));
      JSON.parse(after[c] || '[]').forEach(r => {
        const id = String(r.id), o = old.get(id);
        if (!o) { const { id: _, created_at, updated_at, ...data } = r; ops.push({ c, op: 'create', id, data }); return; }
        old.delete(id);
        const data = changed(o, r);
        if (data) ops.push({ c, op: 'update', id, data });
      });
      old.forEach((_, id) => ops.push({ c, op: 'delete', id }));
    });
    if (before.settings !== after.settings) {
      const data = changed(JSON.parse(before.settings || '{}'), JSON.parse(after.settings || '{}'));
      if (data) ops.push({ c: 'settings', op: 'update', id: '0', data });
    }
    return ops;
  }
  // Đổi id tạm → id thật trong kết quả trả cho trang; không trả lại mật khẩu
  function remap(v, ids) {
    if (Array.isArray(v)) return v.map(x => remap(x, ids));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'password').map(([k, x]) => [k, remap(x, ids)]));
    return typeof v === 'string' && Object.prototype.hasOwnProperty.call(ids, v) ? ids[v] : v;
  }

  async function run(api, path, opts) {
    try {
      if (path === '/auth/login') {
        setState(await http('POST', '/api/login', { email: opts.body?.email, password: opts.body?.password }));
        return { data: { user: JSON.parse(mem.users).find(u => String(u.id) === mem.current_user_id) } };
      }
      if (path === '/auth/logout') { await http('POST', '/api/logout', {}); clear(); return { data: { message: 'ok' } }; }
    } catch (e) { throw toError(e); }

    const isRead = (opts.method || 'GET').toUpperCase() === 'GET';
    for (let attempt = 1; ; attempt++) {
      // Đọc: dùng lại dữ liệu nếu vừa tải < 1 giây. Ghi: dùng lại nếu < 60 giây — an toàn vì web.commit()
      // so rev; dữ liệu đã đổi → 409 → vòng lặp tải lại và chạy lại route (attempt > 1 luôn tải lại).
      const age = Date.now() - loadedAt;
      if (attempt > 1 || age > (isRead ? 1000 : 60000)) {
        try { setState(await http('GET', '/api/state')); }
        catch (e) {
          if (e.code === 'AG401') { clear(); location.reload(); } else banner(toError(e).error.message);
          throw toError(e);
        }
      }
      const before = { ...mem };
      let result;
      try { result = await api(path, opts); } catch (e) { mem = before; throw e; }
      const ops = diff(before, mem);
      if (!ops.length) return result;
      try {
        const r = await http('POST', '/api/changes', { rev, ops });
        setState(r);
        return remap(result, r.ids);
      } catch (e) {
        mem = before; loadedAt = 0;
        if (e.code === 'AG409' && attempt < 4) continue;
        throw toError(e);
      }
    }
  }

  global.AG_DB = {
    read: (k) => mem[k] === undefined ? null : JSON.parse(mem[k]),
    write: (k, v) => { mem[k] = JSON.stringify(v); },
    secret: async (kind, id) => { try { return await http('GET', `/api/secret?kind=${kind}&id=${encodeURIComponent(id)}`); } catch (e) { throw toError(e); } },
    // Zalo OA: không qua bộ nhớ/diff, gọi thẳng web.zalo() (AGZ00 = thông báo nghiệp vụ, hiện nguyên văn)
    zalo: async (action, data = {}) => {
      try { return await http('POST', '/api/zalo', { ...data, action }); }
      catch (e) { throw e?.code === 'AGZ00' || e?.code === 'ZALO_OFF' ? { error: { code: e.code, message: e.message } } : toError(e); }
    },
    // Xếp hàng: các lệnh chạy song song của một trang không ghi đè bộ nhớ của nhau
    wrap: (api) => (path, opts = {}) => { const p = queue.then(() => run(api, path, opts)); queue = p.catch(() => {}); return p; },
  };

  // layout.js cần biết người dùng ngay khi trang tải → lần đọc đầu tiên phải đồng bộ
  try {
    const x = new XMLHttpRequest(); x.open('GET', '/api/state', false); x.send();
    if (x.status === 200) setState(JSON.parse(x.responseText));
    else if (x.status !== 401) banner(toError(JSON.parse(x.responseText).error).error.message);
  } catch (_) { banner(CODE.NETWORK); }
})(window);
