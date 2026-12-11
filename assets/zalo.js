/* ============================================================
   AG^House.vn — tiện ích dùng chung cho các trang CSKH Zalo/Telegram (window.ZL)
   Mọi lệnh đi qua AG_DB.zalo → POST /api/zalo → web.zalo() trên PostgreSQL.
   Website không bao giờ giữ token Zalo; gửi tin do server/zalo-worker.ps1 làm.
   ============================================================ */
(function (global) {
  'use strict';
  const ok = () => !!global.AG_DB?.zalo;

  async function call(action, data = {}) {
    if (!ok()) throw { error: { code: 'NODB', message: 'Zalo chỉ dùng được khi chạy máy chủ PostgreSQL (start-database.cmd).' } };
    return global.AG_DB.zalo(action, data);
  }
  const msg = (e) => e?.error?.message || e?.message || 'Có lỗi, thử lại sau';

  // Bản không có máy chủ (GitHub Pages, mở file trực tiếp): giải thích thay vì hiện trang trống
  function offline(el) {
    el.innerHTML = `<div class="empty-state"><div class="empty-state__icon">💬</div>
      <div class="empty-state__title">CSKH (Zalo / Telegram) chỉ hoạt động với máy chủ PostgreSQL</div>
      <div>Mở website qua <b>start-database.cmd</b> (http://localhost:8088) và chạy <b>start-zalo.cmd</b>.<br/>
      Token Zalo, bot token Telegram và khoá bí mật nằm trên máy chủ, không bao giờ lưu trong trình duyệt.</div></div>`;
  }

  function ago(ts) {
    if (!ts) return '';
    const s = (Date.now() - new Date(ts)) / 1000;
    if (s < 60) return 'vừa xong';
    if (s < 3600) return Math.floor(s / 60) + ' phút trước';
    if (s < 86400) return Math.floor(s / 3600) + ' giờ trước';
    if (s < 86400 * 7) return Math.floor(s / 86400) + ' ngày trước';
    return AG.fmt.date(ts);
  }
  const time = (ts) => ts ? new Date(ts).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '';

  // Khung gửi tin Tư vấn (theo tài liệu Zalo): 48 giờ miễn phí, 7 ngày còn được gửi
  const WIN = {
    free: ['Trong 48 giờ · trả lời miễn phí', 'pill--green'],
    cs: ['Quá 48 giờ · vẫn trả lời được đến hết 7 ngày', 'pill--amber'],
    closed: ['Quá 7 ngày · chỉ gửi được tin mẫu', 'pill--grey'],
    tg: ['Telegram · trả lời được bất cứ lúc nào', 'pill--green'],
    blocked: ['Khách đã chặn bot', 'pill--red'],
  };
  const JOB = {
    draft: ['Chờ duyệt', 'pill--amber'], approved: ['Chờ gửi', 'pill--blue'], sending: ['Đang gửi', 'pill--blue'],
    sent: ['Đã gửi', 'pill--green'], failed: ['Lỗi', 'pill--red'], cancelled: ['Đã huỷ', 'pill--grey'], skipped: ['Cần báo trực tiếp', 'pill--amber'],
  };
  const CHANNEL = { zbs_phone: 'Tin mẫu qua SĐT', zbs_uid: 'Tin mẫu qua Zalo', cs: 'Tin tư vấn', tg: 'Telegram' };
  // Kênh CSKH: biểu tượng + tên (hội thoại, liên kết)
  const CH = { zalo: ['💬', 'Zalo'], telegram: ['✈️', 'Telegram'] };
  const chName = (c) => (CH[c] || CH.zalo)[1];
  const chIcon = (c) => { const x = CH[c] || CH.zalo; return `<span class="zl-ch zl-ch--${c === 'telegram' ? 'tg' : 'zalo'}" title="${x[1]}" aria-label="${x[1]}">${x[0]}</span>`; };
  const LINK = { active: ['Đã liên kết', 'pill--green'], pending: ['Chờ xác nhận', 'pill--amber'], revoked: ['Đã gỡ', 'pill--grey'] };
  const METHOD = { code: 'Khách nhắn mã', staff: 'Nhân viên ghép', submit_info: 'Khách chia sẻ SĐT', widget: 'Nút trên website', deeplink: 'Khách bấm link Telegram', contact: 'Khách chia sẻ SĐT (Telegram)' };
  const TPL = {
    ENABLE: ['Đã duyệt', 'pill--green'], PENDING_REVIEW: ['Zalo đang duyệt', 'pill--amber'], REJECT: ['Bị từ chối', 'pill--red'],
    DISABLE: ['Bị khoá', 'pill--red'], DELETE: ['Đã xoá', 'pill--red'], UNKNOWN: ['Chưa kiểm tra', 'pill--grey'], NONE: ['Chưa có mẫu', 'pill--grey'],
  };
  // Mã lỗi Zalo hay gặp → lời giải thích cho nhân viên
  const ZERR = {
    '-118': 'Số điện thoại chưa dùng Zalo hoặc không nhận tin', '-124': 'Token hết hạn', '-216': 'Token hết hạn', '-230': 'Khách chưa tương tác với OA trong 7 ngày',
    '-32': 'Gửi quá nhanh, Zalo giới hạn', '-133': 'Zalo không gửi tin ban đêm', '-131': 'Mẫu tin chưa được duyệt', '-127': 'Chế độ thử chỉ gửi được cho quản trị viên OA',
    '-144': 'Hết hạn mức gửi trong ngày', '-108': 'Số điện thoại không hợp lệ', '-1124': 'Thiếu quyền gửi',
    NET: 'Không kết nối được Zalo', TEMPLATE: 'Mẫu tin chưa được Zalo duyệt', BUDGET: 'Đã chạm ngân sách tháng', UNKNOWN: 'Không rõ kết quả', NO_PHONE: 'Khách chưa có SĐT hợp lệ', MISSING_VAR: 'Thiếu số liệu để điền mẫu tin',
    // Telegram
    NO_LINK: 'Khách chưa liên kết Telegram', BLOCKED: 'Khách đã chặn bot Telegram', TOO_LONG: 'Tin dài quá 4.096 ký tự',
    '429': 'Telegram: gửi quá nhanh, tự thử lại', '400': 'Telegram từ chối (chat không tồn tại hoặc nội dung sai)', '401': 'Bot token sai', '403': 'Khách đã chặn bot',
    MANUAL: 'Nhân viên đã báo trực tiếp', CHANNEL: 'Huỷ do đổi kênh CSKH',
  };
  const pill = (map, k) => { const x = map[k] || [k || '—', 'pill--grey']; return `<span class="pill ${x[1]}">${AG.esc(x[0])}</span>`; };

  // Dải trạng thái đầu trang: kết nối OA, worker, chế độ giả lập, cảnh báo
  function strip(o) {
    const out = [];
    const alive = o.worker?.at && (Date.now() - new Date(o.worker.at)) < 60000;
    const tg = o.channel === 'telegram', T = o.telegram || {};
    out.push(['info', `${tg ? '✈️' : '💬'} Kênh CSKH đang dùng: <b>${tg ? 'Telegram' : 'Zalo OA'}</b>` + (o.is_admin ? ' · <a href="zalo-settings.html">đổi kênh</a>' : '')]);
    if (!tg && o.mode === 'mock') out.push(['info', '🧪 Chế độ <b>giả lập</b>: không có tin nào gửi tới Zalo thật. Đổi sang <code>"mode": "live"</code> trong config.local.json khi đã có OA.']);
    if (tg && T.mode === 'mock') out.push(['info', '🧪 Telegram <b>giả lập</b>: không có tin nào gửi tới Telegram thật. Nhập bot token và <code>"mode": "live"</code> trong mục <code>telegram</code> của config.local.json.']);
    if (!alive) out.push(['warn', '⚠️ Worker CSKH chưa chạy' + (o.worker?.at ? ` (lần cuối ${ago(o.worker.at)})` : '') + '. Tin nhắn mới và thông báo sẽ chờ đến khi chạy <b>start-zalo.cmd</b>.']);
    const st = o.account?.status;
    if (tg) {
      if (!T.configured) out.push(['err', '⛔ Chưa nhập bot token Telegram trong config.local.json.']);
      else if (!T.bot) out.push(['warn', '🔌 Worker chưa xác nhận được bot Telegram (getMe).']);
    }
    else if (!st || st === 'disconnected') out.push(['warn', '🔌 Chưa kết nối Zalo OA.' + (o.is_admin ? ' Vào <a href="zalo-settings.html">Kết nối và cài đặt</a>.' : ' Nhờ quản trị kết nối.')]);
    else if (st === 'revoked') out.push(['err', '⛔ Zalo đã thu hồi quyền truy cập OA. Cần quản trị <a href="zalo-settings.html">kết nối lại</a>. Tin đang chờ vẫn được giữ.']);
    else if (st === 'expired') out.push(['warn', '⏳ Token đang được làm mới…']);
    if (o.alert) out.push(['err', '⛔ ' + AG.esc(o.alert.message || o.alert.code) + ` <small>(${AG.esc(o.alert.code)} · ${ago(o.alert.at)})</small>`]);
    return out.map(([k, h]) => `<div class="zl-strip zl-strip--${k}" role="${k === 'err' ? 'alert' : 'status'}">${h}</div>`).join('');
  }

  global.ZL = { ok, call, msg, offline, ago, time, WIN, JOB, CHANNEL, CH, chName, chIcon, LINK, METHOD, TPL, ZERR, pill, strip };
})(window);
