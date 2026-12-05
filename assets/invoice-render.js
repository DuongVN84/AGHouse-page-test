/* ============================================================
   AG^House.vn — Xuất hoá đơn thành ảnh PNG + kho ảnh trong trình duyệt
   Hai mẫu, bám theo đúng mẫu Excel của từng toà (building.receipt):
   - Mẫu A "PHIẾU THU TIỀN NHÀ - THÁNG mm/yyyy" (sheet PHIEU THU TIEN của file DOANH THU)
       STT | Dịch vụ | Đơn giá | SL | Thành tiền · số điện (và số nước) tháng trước/này ·
       hạn thanh toán · tài khoản · cách ghi nội dung chuyển tiền · "Tp.HCM, Ngày … tháng … năm …"
   - Mẫu B "BIÊN LAI THU TIỀN PHÒNG - KỲ yyyy-mm" (sheet "Hoá đơn in" của file Bill)
       Công ty / chi nhánh / địa chỉ / điện thoại · khối chuyển khoản (Tên TK, Số TK, Ngân hàng,
       Nội dung, Momo) · "Liên 1" · Nội dung | Số cũ | Số mới | Số tiêu thụ | Đơn giá | Thành tiền · lời nhắn cuối
   API:
   - InvoiceImage.render(detail) → <canvas>   (detail = AG.api('/invoices/<id>').data)
   - InvoiceImage.toBlob(canvas) → Blob PNG · fileName(detail) · download(blob, name)
   - InvoiceStore: IndexedDB "aghouse_files" › "invoice_images" (bản sao ảnh theo id hoá đơn)
   Ảnh không dùng hạt nhiễu (PNG sẽ nặng gấp ~5 lần) — chỉ màu đặc + gradient.
   ============================================================ */
(function (global) {
  'use strict';

  const W = 820, SCALE = 2, PAD = 36, MAX_H = 2400;
  const C = {
    terra: '#B5583A', terraDark: '#7A3820', terraLight: '#D98559', terraWash: '#F5DFD1',
    moss: '#4A6B41', mossWash: '#DFE8D6', paper: '#FBFAF7',
    line: '#DCD8D0', zebra: '#F3F1ED', text: '#2A2925', muted: '#74716A', white: '#FFFFFF', red: '#A63A26',
  };
  const FONT = '"Segoe UI", "Inter", Roboto, Arial, sans-serif';
  const font = (size, weight = 400, style = '') => `${style} ${weight} ${size}px ${FONT}`.trim();
  const money = (n) => (n === null || n === undefined || n === '') ? '' : (Number(n) || 0).toLocaleString('vi-VN');
  const pad2 = (n) => String(n).padStart(2, '0');
  const vnDate = (iso) => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? iso : `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`; };
  const vnDateTime = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${pad2(d.getHours())}:${pad2(d.getMinutes())} ${vnDate(iso)}`; };

  function wrap(ctx, text, maxW) {
    const words = String(text ?? '').split(/\s+/).filter(Boolean); const lines = []; let cur = '';
    words.forEach(w => {
      const t = cur ? cur + ' ' + w : w;
      if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
    });
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function text(ctx, s, x, y, { size = 14, weight = 400, color = C.text, align = 'left', style = '' } = {}) {
    ctx.font = font(size, weight, style); ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(String(s ?? ''), x, y); ctx.textAlign = 'left';
  }
  // Đoạn văn tự xuống dòng; trả về y mới
  function para(ctx, s, x, y, maxW, opts = {}) {
    const size = opts.size || 14, lh = opts.lh || Math.round(size * 1.45);
    ctx.font = font(size, opts.weight || 400, opts.style || '');
    wrap(ctx, s, maxW).forEach((ln, i) => text(ctx, ln, x, y + i * lh, opts));
    return y + wrap(ctx, s, maxW).length * lh;
  }

  /* Bảng chung: cols = [{title, w, align, get(line)}]; trả về y sau bảng */
  function table(ctx, x, y, cols, rows, { headBg = C.terraWash, headColor = C.terraDark } = {}) {
    const totalW = cols.reduce((s, c) => s + c.w, 0);
    const xs = []; cols.reduce((acc, c) => { xs.push(acc); return acc + c.w; }, x);
    const headH = 34;
    ctx.fillStyle = headBg; roundRect(ctx, x, y, totalW, headH, 7); ctx.fill();
    cols.forEach((c, i) => {
      const tx = c.align === 'right' ? xs[i] + c.w - 10 : c.align === 'center' ? xs[i] + c.w / 2 : xs[i] + 10;
      text(ctx, c.title, tx, y + 22, { size: 11.5, weight: 700, color: headColor, align: c.align || 'left' });
    });
    y += headH;
    rows.forEach((r, ri) => {
      ctx.font = font(14.5, 500);
      const cellLines = cols.map(c => wrap(ctx, c.get(r) ?? '', c.w - 20));
      const h = Math.max(34, 12 + Math.max(...cellLines.map(l => l.length)) * 19);
      if (ri % 2 === 1) { ctx.fillStyle = C.zebra; ctx.fillRect(x, y, totalW, h); }
      cols.forEach((c, i) => {
        const tx = c.align === 'right' ? xs[i] + c.w - 10 : c.align === 'center' ? xs[i] + c.w / 2 : xs[i] + 10;
        cellLines[i].forEach((ln, k) => text(ctx, ln, tx, y + 23 + k * 19, {
          size: 14.5, weight: c.bold ? 700 : 500, color: c.color ? c.color(r) : C.text, align: c.align || 'left' }));
      });
      y += h;
      ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + totalW, y); ctx.stroke();
    });
    return y;
  }

  function totalBar(ctx, y, label, amount) {
    const g = ctx.createLinearGradient(PAD, y, W - PAD, y);
    g.addColorStop(0, C.terra); g.addColorStop(1, C.terraDark);
    ctx.fillStyle = g; roundRect(ctx, PAD, y, W - PAD * 2, 50, 9); ctx.fill();
    text(ctx, label, PAD + 14, y + 32, { size: 16, weight: 800, color: C.white });
    text(ctx, money(amount) + ' ₫', W - PAD - 14, y + 34, { size: 22, weight: 800, color: C.white, align: 'right' });
    return y + 50;
  }

  function paidLine(ctx, y, inv) {
    if (!(Number(inv.paid) > 0)) return y;
    y += 24;
    const rest = Number(inv.total) - Number(inv.paid);
    text(ctx, `Đã thanh toán: ${money(inv.paid)} ₫`, PAD + 4, y, { size: 14, weight: 600, color: C.moss });
    text(ctx, rest > 0 ? `Còn lại: ${money(rest)} ₫` : rest < 0 ? `Thu dư: ${money(-rest)} ₫` : 'Đã thu đủ', W - PAD - 4, y,
      { size: 14, weight: 700, color: rest > 0 ? C.red : rest < 0 ? C.terraDark : C.moss, align: 'right' });
    return y;
  }

  function stamp(ctx, y, inv) {
    y += 22;
    if (inv.review_valid) text(ctx, `✓ Đã kiểm tra bởi ${inv.reviewed_by || '—'} lúc ${vnDateTime(inv.reviewed_at)} · ${inv.code}`, PAD, y, { size: 11.5, weight: 700, color: C.moss });
    else text(ctx, `BẢN NHÁP — chưa được kiểm tra, không gửi cho khách · ${inv.code}`, PAD, y, { size: 11.5, weight: 700, color: C.red });
    return y + PAD - 8;
  }

  /* ---------------- Mẫu A: PHIẾU THU TIỀN NHÀ ---------------- */
  function drawA(ctx, d) {
    const inv = d.invoice, b = d.building || {}, t = d.tenant || {}, r = d.room || {}, rc = d.receipt || {};
    // Tiêu đề
    const hdrH = 112;
    const g = ctx.createLinearGradient(0, 0, W, hdrH);
    g.addColorStop(0, C.terraLight); g.addColorStop(.55, C.terra); g.addColorStop(1, C.terraDark);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, hdrH);
    text(ctx, 'AG^House.vn', PAD, 30, { size: 13, weight: 800, color: C.white });
    text(ctx, b.name || '', W - PAD, 30, { size: 13, weight: 700, color: C.white, align: 'right' });
    text(ctx, `${(rc.title || 'PHIẾU THU TIỀN NHÀ').toUpperCase()} - THÁNG ${pad2(inv.month)}/${inv.year}`, W / 2, 66, { size: 25, weight: 800, color: C.white, align: 'center' });
    ctx.font = font(13.5, 600);
    text(ctx, wrap(ctx, `ĐỊA CHỈ CĂN HỘ: ${b.address || '(chưa có)'}`, W - PAD * 2)[0], W / 2, 94, { size: 13.5, weight: 600, color: C.white, align: 'center' });

    // Phòng / khách
    let y = hdrH + 38;
    text(ctx, 'PHÒNG SỐ:', PAD, y, { size: 14, weight: 600, color: C.muted });
    text(ctx, r.code || '—', PAD + 92, y + 2, { size: 24, weight: 800 });
    text(ctx, `KH: ${t.name || '—'}`, W / 2 - 40, y, { size: 15, weight: 600 });
    if (t.phone) text(ctx, `ĐT: ${t.phone}`, W - PAD, y, { size: 13.5, color: C.muted, align: 'right' });
    y += 22;

    // Bảng STT | Dịch vụ | Đơn giá | SL | Thành tiền
    const qty = (l) => l.key === 'other' || l.key === 'discount' ? '' : (l.qty === null || l.qty === undefined ? '' : money(l.qty));
    const cols = [
      { title: 'STT', w: 50, align: 'center', get: l => String(d.lines.indexOf(l) + 1) },
      { title: 'DỊCH VỤ', w: 330, get: l => l.label },
      { title: 'ĐƠN GIÁ', w: 130, align: 'right', get: l => (l.key === 'other' || l.key === 'discount') ? '' : money(l.unit) },
      { title: 'SL', w: 90, align: 'center', get: qty },
      { title: 'THÀNH TIỀN', w: W - PAD * 2 - 600, align: 'right', bold: true, get: l => (l.key === 'other' && !l.amount) ? '' : money(l.amount),
        color: l => l.amount < 0 ? C.red : C.text },
    ];
    y = table(ctx, PAD, y + 6, cols, d.lines);
    y = totalBar(ctx, y + 10, 'TỔNG CỘNG', inv.total);
    y = paidLine(ctx, y, inv);

    // Chỉ số
    y += 30;
    if (rc.water_meter_table || d.water) {
      const cx = [PAD, PAD + 170, PAD + 300];
      text(ctx, 'Số điện', cx[1], y, { size: 13, weight: 700, color: C.muted }); text(ctx, 'Số nước', cx[2], y, { size: 13, weight: 700, color: C.muted });
      y += 22; text(ctx, 'Tháng trước', cx[0], y, { size: 14 }); text(ctx, money(d.elec?.start ?? ''), cx[1], y, { size: 14, weight: 600 }); text(ctx, money(d.water?.start ?? 0), cx[2], y, { size: 14, weight: 600 });
      y += 22; text(ctx, 'Tháng này', cx[0], y, { size: 14 }); text(ctx, money(d.elec?.end ?? ''), cx[1], y, { size: 14, weight: 600 }); text(ctx, money(d.water?.end ?? 0), cx[2], y, { size: 14, weight: 600 });
    } else if (d.elec) {
      text(ctx, 'Số điện tháng trước:', PAD, y, { size: 14 }); text(ctx, money(d.elec.start), PAD + 175, y, { size: 14, weight: 700 });
      y += 22;
      text(ctx, 'Số điện tháng này:', PAD, y, { size: 14 }); text(ctx, money(d.elec.end), PAD + 175, y, { size: 14, weight: 700 });
    } else text(ctx, 'Chưa có chỉ số điện tháng này', PAD, y, { size: 14, color: C.red });

    // Ghi chú thanh toán + chuyển khoản
    y += 34;
    const due = rc.due_note || `Quý khách vui lòng thanh toán trước ngày ${vnDate(inv.due_date)}`;
    y = para(ctx, '•  ' + due, PAD, y, W - PAD * 2, { size: 14, weight: 600 });
    y = para(ctx, '•  ' + (rc.bank_intro || 'Chuyển khoản đến tài khoản ngân hàng sau:'), PAD, y + 4, W - PAD * 2, { size: 14 });
    const boxTop = y + 4;
    ctx.font = font(14.5, 700);
    const bankLines = wrap(ctx, b.bank_info || '(Toà nhà chưa có thông tin tài khoản nhận tiền)', W - PAD * 2 - 36);
    const memoLines = wrap(ctx, rc.memo_note || 'Ghi nội dung chuyển tiền: Tên phòng.', W - PAD * 2 - 36);
    const boxH = 18 + bankLines.length * 21 + memoLines.length * 20 + 26 + 10;
    ctx.fillStyle = C.mossWash; roundRect(ctx, PAD, boxTop, W - PAD * 2, boxH, 9); ctx.fill();
    ctx.fillStyle = C.moss; ctx.fillRect(PAD, boxTop, 5, boxH);
    let by = boxTop + 26;
    bankLines.forEach(ln => { text(ctx, ln, PAD + 18, by, { size: 14.5, weight: 700, color: b.bank_info ? C.text : C.red }); by += 21; });
    memoLines.forEach(ln => { text(ctx, ln, PAD + 18, by, { size: 13.5, style: 'italic', color: C.text }); by += 20; });
    text(ctx, `Gợi ý nội dung: ${d.memo}`, PAD + 18, by + 2, { size: 13.5, weight: 700, color: C.moss });
    y = boxTop + boxH;

    // Nơi, ngày
    y += 30;
    const now = new Date();
    text(ctx, `${rc.city || 'Tp.Hồ Chí Minh'}, Ngày ${pad2(now.getDate())} tháng ${pad2(now.getMonth() + 1)} năm ${now.getFullYear()}`, W - PAD, y,
      { size: 13.5, style: 'italic', color: C.muted, align: 'right' });
    return stamp(ctx, y, inv);
  }

  /* ---------------- Mẫu B: BIÊN LAI THU TIỀN PHÒNG ---------------- */
  function drawB(ctx, d) {
    const inv = d.invoice, b = d.building || {}, t = d.tenant || {}, r = d.room || {}, rc = d.receipt || {};
    // Dải màu mỏng trên cùng
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, C.terra); g.addColorStop(1, C.moss);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, 8);

    // Cột trái: công ty / chi nhánh / địa chỉ / điện thoại
    let y = 46;
    text(ctx, rc.company || 'AG^House.vn', PAD, y, { size: 18, weight: 800, color: C.terraDark });
    y += 24; text(ctx, rc.branch || b.name || '', PAD, y, { size: 14.5, weight: 700 });
    y += 21; y = para(ctx, rc.address || b.address || '', PAD, y, 360, { size: 13.5, color: C.muted, lh: 19 }) - 19;
    if (rc.phone) { y += 21; text(ctx, `Mob: ${rc.phone}`, PAD, y, { size: 13.5, color: C.muted }); }
    const leftBottom = y;

    // Cột phải: khối chuyển khoản
    const bx = W / 2 + 10, bw = W - PAD - bx;
    const rows = [
      ['Tên TK', rc.bank_name], ['Số TK', rc.bank_acc], ['Ngân hàng', rc.bank_bank],
      ['Nội dung', d.memo], ...(rc.momo ? [['Ví Momo', rc.momo]] : []),
    ].filter(([, v]) => v);
    const bankH = 40 + rows.length * 21 + (rows.length ? 0 : 20);
    ctx.fillStyle = C.mossWash; roundRect(ctx, bx, 26, bw, bankH, 9); ctx.fill();
    ctx.fillStyle = C.moss; ctx.fillRect(bx, 26, 5, bankH);
    text(ctx, 'THANH TOÁN CHUYỂN KHOẢN NGÂN HÀNG', bx + 16, 48, { size: 12, weight: 800, color: C.moss });
    let ry = 70;
    if (!rows.length) text(ctx, b.bank_info || '(chưa có tài khoản nhận tiền)', bx + 16, ry, { size: 13.5, color: C.red });
    rows.forEach(([k, v]) => {
      text(ctx, k + ':', bx + 16, ry, { size: 13, color: C.muted });
      ctx.font = font(13.5, 700);
      text(ctx, wrap(ctx, v, bw - 120)[0], bx + 100, ry, { size: 13.5, weight: 700 });
      ry += 21;
    });
    y = Math.max(leftBottom, 26 + bankH) + 44;

    // Tiêu đề biên lai
    text(ctx, `${(rc.title || 'BIÊN LAI THU TIỀN PHÒNG').toUpperCase()} - KỲ ${inv.year}-${pad2(inv.month)}`, W / 2, y, { size: 23, weight: 800, color: C.terraDark, align: 'center' });
    y += 24;
    text(ctx, rc.copy_note || 'Liên 1: Giao cho khách hàng', W / 2, y, { size: 13, style: 'italic', color: C.muted, align: 'center' });
    y += 34;
    text(ctx, 'Phòng số:', PAD, y, { size: 14, color: C.muted }); text(ctx, r.code || '—', PAD + 78, y + 1, { size: 20, weight: 800 });
    text(ctx, 'Tên khách hàng:', W / 2 - 60, y, { size: 14, color: C.muted }); text(ctx, t.name || '—', W / 2 + 60, y, { size: 15, weight: 700 });
    y += 16;

    // Bảng Nội dung | Số cũ | Số mới | Số tiêu thụ | Đơn giá | Thành tiền
    const order = ['elec', 'water', 'rent', 'service', 'vehicle', 'other', 'discount'];
    const lines = order.map(k => d.lines.find(l => l.key === k)).filter(l => l && (l.amount || ['elec', 'water', 'rent', 'service'].includes(l.key)));
    const cols = [
      { title: 'NỘI DUNG', w: 250, get: l => l.label },
      { title: 'SỐ CŨ', w: 80, align: 'right', get: l => l.old !== null && l.old !== undefined ? money(l.old) : '' },
      { title: 'SỐ MỚI', w: 80, align: 'right', get: l => l.new !== null && l.new !== undefined ? money(l.new) : '' },
      { title: 'SỐ TIÊU THỤ', w: 100, align: 'right', get: l => (l.key === 'other' || l.key === 'discount' || !l.qty) ? '' : money(l.qty) },
      { title: 'ĐƠN GIÁ', w: 100, align: 'right', get: l => (['elec', 'water', 'vehicle'].includes(l.key) && l.unit) ? money(l.unit) : '' },
      { title: 'THÀNH TIỀN', w: W - PAD * 2 - 610, align: 'right', bold: true, get: l => money(l.amount), color: l => l.amount < 0 ? C.red : C.text },
    ];
    y = table(ctx, PAD, y + 6, cols, lines);
    y = totalBar(ctx, y + 10, 'TỔNG CỘNG KỲ NÀY', inv.total);
    y = paidLine(ctx, y, inv);

    // Lời nhắn cuối
    y += 30;
    const footer = (rc.footer && rc.footer.length) ? rc.footer
      : [`Quý khách vui lòng thanh toán trước ngày ${vnDate(inv.due_date)}.`, 'Quý khách vui lòng bỏ qua thông báo này nếu đã thanh toán'];
    footer.forEach(f => { y = para(ctx, f, PAD, y, W - PAD * 2, { size: 13.5, style: /^Trân trọng/i.test(f) ? 'italic' : '', color: C.text }) + 2; });
    return stamp(ctx, y - 6, inv);
  }

  function render(d, opts = {}) {
    if (!d || !d.invoice) throw new Error('Thiếu dữ liệu hoá đơn');
    const tall = document.createElement('canvas');
    tall.width = W * SCALE; tall.height = MAX_H * SCALE;
    const ctx = tall.getContext('2d');
    if (!ctx) throw new Error('Trình duyệt không hỗ trợ Canvas');
    ctx.scale(SCALE, SCALE);
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, MAX_H);
    const h = Math.min(MAX_H, Math.ceil((d.receipt?.template === 'B' ? drawB : drawA)(ctx, d)));

    const out = document.createElement('canvas');
    out.width = W * SCALE; out.height = h * SCALE;
    const o = out.getContext('2d');
    o.drawImage(tall, 0, 0);
    if (!d.invoice.review_valid && opts.watermark !== false) {
      o.save(); o.scale(SCALE, SCALE);
      o.translate(W / 2, h / 2); o.rotate(-Math.PI / 7);
      o.textAlign = 'center'; o.fillStyle = 'rgba(166, 58, 38, .12)';
      o.font = font(64, 900); o.fillText('BẢN NHÁP', 0, 0);
      o.font = font(22, 800); o.fillText('CHƯA KIỂM TRA', 0, 40);
      o.restore();
    }
    tall.width = tall.height = 0; // giải phóng bộ nhớ (quan trọng trên điện thoại)
    return out;
  }

  const toBlob = (canvas) => new Promise((res, rej) => {
    try { canvas.toBlob(b => b ? res(b) : rej(new Error('Không tạo được ảnh PNG')), 'image/png'); } catch (e) { rej(e); }
  });
  const fileName = (d) => `HoaDon_${String(d.invoice.code || d.invoice.id).replace(/[^\w.-]+/g, '_')}${d.invoice.review_valid ? '' : '_NHAP'}.png`;
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  /* ---------- IndexedDB: bản sao ảnh trong trình duyệt ---------- */
  const DB_NAME = 'aghouse_files', STORE = 'invoice_images';
  function openDb() {
    return new Promise((res, rej) => {
      if (!global.indexedDB) return rej(new Error('Trình duyệt không hỗ trợ IndexedDB'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'invoice_id' });
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
      req.onblocked = () => rej(new Error('IndexedDB bị chặn'));
    });
  }
  async function tx(mode, fn) {
    const db = await openDb();
    return new Promise((res, rej) => {
      const t = db.transaction(STORE, mode); const s = t.objectStore(STORE);
      const out = fn(s);
      t.oncomplete = () => { db.close(); res(out && 'result' in out ? out.result : undefined); };
      t.onerror = () => { db.close(); rej(t.error); };
    });
  }
  // Không để IndexedDB treo giao diện (VD chế độ ẩn danh / trình duyệt chặn lưu trữ)
  const withTimeout = (p, ms = 4000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('IndexedDB không phản hồi')), ms))]);
  const InvoiceStore = {
    DB_NAME, STORE,
    save: (invoice_id, blob, meta = {}) => withTimeout(tx('readwrite', s => s.put({ invoice_id: String(invoice_id), blob, saved_at: new Date().toISOString(), ...meta }))),
    get: (invoice_id) => withTimeout(tx('readonly', s => s.get(String(invoice_id)))),
    remove: (invoice_id) => withTimeout(tx('readwrite', s => s.delete(String(invoice_id)))),
  };

  global.InvoiceImage = { render, toBlob, fileName, download };
  global.InvoiceStore = InvoiceStore;
})(window);
