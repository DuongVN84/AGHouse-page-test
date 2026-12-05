/* ============================================================
   AG^House.vn — Xuất hoá đơn thành ảnh PNG + kho ảnh trong trình duyệt
   - InvoiceImage.render(detail)  → <canvas> (vẽ bằng Canvas 2D, không thư viện ngoài)
   - InvoiceImage.toBlob(canvas)  → Blob PNG
   - InvoiceImage.fileName(detail)→ "HoaDon_<mã>.png"
   - InvoiceImage.download(blob, name) → lưu vào thư mục Tải xuống của trình duyệt
   - InvoiceStore (IndexedDB "aghouse_files", store "invoice_images"): lưu bản sao ảnh
     theo id hoá đơn để mở lại / tải lại mà không phải vẽ lại.
   `detail` là kết quả của AG.api('/invoices/<id>') (xem invoiceDetail trong mock-db.js).
   ============================================================ */
(function (global) {
  'use strict';

  const W = 820;           // chiều rộng logic (px)
  const SCALE = 2;         // xuất ảnh 1640px cho sắc nét
  const PAD = 36;
  const C = {
    terra: '#B5583A', terraDark: '#7A3820', terraWash: '#F5DFD1',
    moss: '#4A6B41', mossWash: '#DFE8D6',
    concrete: '#EAE7E1', concreteLine: '#DCD8D0',
    text: '#2A2925', muted: '#74716A', white: '#FFFFFF', red: '#A63A26',
  };
  const FONT = '"Segoe UI", "Inter", Roboto, Arial, sans-serif';
  const font = (size, weight = 400) => `${weight} ${size}px ${FONT}`;
  const money = (n) => (Number(n) || 0).toLocaleString('vi-VN');
  const pad2 = (n) => String(n).padStart(2, '0');
  const vnDate = (iso) => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? iso : `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`; };
  const vnDateTime = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${pad2(d.getHours())}:${pad2(d.getMinutes())} ${vnDate(iso)}`; };

  // Xuống dòng theo bề rộng
  function wrap(ctx, text, maxW) {
    const words = String(text || '').split(/\s+/); const lines = []; let cur = '';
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

  // Ảnh xuất KHÔNG dùng hạt nhiễu (làm PNG nặng gấp ~5 lần) — chỉ dùng màu đặc + gradient.

  function render(d, opts = {}) {
    const inv = d.invoice, b = d.building || {}, t = d.tenant || {}, r = d.room || {};
    const reviewed = !!inv.review_valid;
    const tall = document.createElement('canvas');
    tall.width = W * SCALE; tall.height = 2000 * SCALE;
    const ctx = tall.getContext('2d');
    ctx.scale(SCALE, SCALE);
    ctx.textBaseline = 'alphabetic';

    // Nền giấy
    ctx.fillStyle = '#FBFAF7'; ctx.fillRect(0, 0, W, 2000);

    // ---- Dải tiêu đề cam đất ----
    const hdrH = 128;
    const g = ctx.createLinearGradient(0, 0, W, hdrH);
    g.addColorStop(0, '#D98559'); g.addColorStop(.55, C.terra); g.addColorStop(1, C.terraDark);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, hdrH);

    ctx.fillStyle = C.white;
    ctx.font = font(15, 800); ctx.fillText('AG^House.vn', PAD, 34);
    ctx.font = font(26, 800); ctx.fillText(`PHIẾU THU TIỀN NHÀ — THÁNG ${pad2(inv.month)}/${inv.year}`, PAD, 72);
    ctx.font = font(14, 500);
    const addr = [b.name, b.address].filter(Boolean).join(' · ') || '(chưa có địa chỉ toà nhà)';
    ctx.fillText(wrap(ctx, addr, W - PAD * 2)[0], PAD, 102);
    ctx.textAlign = 'right'; ctx.font = font(12, 600);
    ctx.fillText(inv.code || '', W - PAD, 34);
    ctx.textAlign = 'left';

    // ---- Thông tin phòng / khách ----
    let y = hdrH + 34;
    const col2 = W / 2 + 10;
    const kv = (label, value, x, yy, strong) => {
      ctx.font = font(12, 600); ctx.fillStyle = C.muted; ctx.fillText(label.toUpperCase(), x, yy);
      ctx.font = font(strong ? 20 : 16, strong ? 800 : 600); ctx.fillStyle = C.text;
      ctx.fillText(wrap(ctx, value || '—', W / 2 - PAD - 10)[0], x, yy + (strong ? 26 : 22));
    };
    kv('Phòng', `${r.code || '—'}`, PAD, y, true);
    kv('Hạn thanh toán', vnDate(inv.due_date), col2, y, true);
    y += 58;
    kv('Khách thuê', t.name, PAD, y);
    kv('Số điện thoại', t.phone || '—', col2, y);
    y += 50;

    // ---- Bảng các khoản ----
    const cols = [PAD, PAD + 44, PAD + 400, PAD + 520, W - PAD]; // STT | Dịch vụ | Đơn giá | SL | Thành tiền(right)
    const rowH = 38;
    ctx.fillStyle = C.terraWash; roundRect(ctx, PAD - 8, y, W - PAD * 2 + 16, rowH, 8); ctx.fill();
    ctx.font = font(12, 700); ctx.fillStyle = C.terraDark;
    ctx.fillText('STT', cols[0], y + 24); ctx.fillText('DỊCH VỤ', cols[1], y + 24);
    ctx.textAlign = 'right';
    ctx.fillText('ĐƠN GIÁ', cols[3] - 16, y + 24); ctx.fillText('SL', cols[3] + 44, y + 24); ctx.fillText('THÀNH TIỀN', cols[4], y + 24);
    ctx.textAlign = 'left';
    y += rowH;
    d.lines.forEach((l, i) => {
      ctx.font = font(15, 500); ctx.fillStyle = C.text;
      const labelLines = wrap(ctx, l.label, cols[2] - cols[1] - 10);
      const h = Math.max(rowH, 14 + labelLines.length * 20);
      ctx.fillStyle = C.muted; ctx.font = font(14, 500); ctx.fillText(String(i + 1), cols[0] + 6, y + 25);
      ctx.fillStyle = C.text; ctx.font = font(15, 500);
      labelLines.forEach((ln, k) => ctx.fillText(ln, cols[1], y + 25 + k * 20));
      ctx.textAlign = 'right';
      if (l.unit !== null && l.unit !== undefined) ctx.fillText(money(l.unit), cols[3] - 16, y + 25);
      if (l.qty !== null && l.qty !== undefined) { ctx.fillStyle = C.muted; ctx.font = font(14, 500); ctx.fillText(`${money(l.qty)} ${l.unitLabel}`, cols[3] + 44, y + 25); }
      ctx.fillStyle = l.amount < 0 ? C.red : C.text; ctx.font = font(15, 700);
      ctx.fillText(money(l.amount), cols[4], y + 25);
      ctx.textAlign = 'left';
      y += h;
      ctx.strokeStyle = C.concreteLine; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(W - PAD, y); ctx.stroke();
    });

    // Tổng
    y += 10;
    ctx.fillStyle = C.terra; roundRect(ctx, PAD - 8, y, W - PAD * 2 + 16, 52, 10); ctx.fill();

    ctx.fillStyle = C.white; ctx.font = font(17, 800);
    ctx.fillText('TỔNG CỘNG', PAD + 6, y + 33);
    ctx.textAlign = 'right'; ctx.font = font(22, 800);
    ctx.fillText(money(inv.total) + ' ₫', W - PAD, y + 35);
    ctx.textAlign = 'left';
    y += 52;
    if (Number(inv.paid) > 0) {
      y += 26;
      ctx.font = font(14, 600); ctx.fillStyle = C.moss;
      ctx.fillText(`Đã thanh toán: ${money(inv.paid)} ₫`, PAD, y);
      const rest = Number(inv.total) - Number(inv.paid);
      ctx.textAlign = 'right'; ctx.fillStyle = rest > 0 ? C.red : rest < 0 ? C.terraDark : C.moss;
      ctx.fillText(rest > 0 ? `Còn lại: ${money(rest)} ₫` : rest < 0 ? `Thu dư: ${money(-rest)} ₫` : 'Đã thu đủ', W - PAD, y);
      ctx.textAlign = 'left';
    }

    // ---- Chỉ số điện nước ----
    y += 30;
    ctx.font = font(14, 500); ctx.fillStyle = C.text;
    if (d.elec) {
      ctx.fillText(`Số điện tháng trước: ${money(d.elec.start)}   →   Số điện tháng này: ${money(d.elec.end)}   (${money(d.elec.used)} kWh)`, PAD, y);
      y += 24;
    } else {
      ctx.fillStyle = C.muted; ctx.fillText('Chưa có chỉ số điện tháng này', PAD, y); y += 24;
    }
    if (d.water) {
      ctx.fillStyle = C.text;
      ctx.fillText(`Số nước tháng trước: ${money(d.water.start)}   →   Số nước tháng này: ${money(d.water.end)}   (${money(d.water.used)} m³)`, PAD, y);
      y += 24;
    }

    // ---- Chuyển khoản ----
    y += 12;
    ctx.font = font(14, 500);
    const bankLines = b.bank_info ? wrap(ctx, b.bank_info, W - PAD * 2 - 32) : ['(Toà nhà chưa có thông tin tài khoản nhận tiền)'];
    const memo = `Nội dung chuyển khoản: ${r.code || ''} ${b.code || b.name || ''} T${inv.month}/${inv.year}`.trim();
    const boxH = 24 + 22 + bankLines.length * 21 + 26 + 14;
    ctx.fillStyle = C.mossWash; roundRect(ctx, PAD - 8, y, W - PAD * 2 + 16, boxH, 10); ctx.fill();
    ctx.fillStyle = C.moss; ctx.fillRect(PAD - 8, y, 5, boxH);
    let by = y + 26;
    ctx.font = font(13, 800); ctx.fillStyle = C.moss; ctx.fillText('CHUYỂN KHOẢN', PAD + 8, by); by += 22;
    ctx.font = font(14, 500); ctx.fillStyle = b.bank_info ? C.text : C.red;
    bankLines.forEach(ln => { ctx.fillText(ln, PAD + 8, by); by += 21; });
    ctx.fillStyle = C.text; ctx.font = font(14, 700); ctx.fillText(memo, PAD + 8, by + 4);
    y += boxH;

    // ---- Chân trang ----
    y += 30;
    ctx.font = font(12, 500); ctx.fillStyle = C.muted;
    ctx.fillText(`Lập ngày ${vnDate(new Date().toISOString())} · Quý khách vui lòng thanh toán trước ngày ${vnDate(inv.due_date)}.`, PAD, y);
    y += 20;
    if (reviewed) {
      ctx.fillStyle = C.moss; ctx.font = font(12, 700);
      ctx.fillText(`✓ Đã kiểm tra bởi ${inv.reviewed_by || '—'} lúc ${vnDateTime(inv.reviewed_at)}`, PAD, y);
    } else {
      ctx.fillStyle = C.red; ctx.font = font(12, 700);
      ctx.fillText('BẢN NHÁP — chưa được kiểm tra, không gửi cho khách', PAD, y);
    }
    y += PAD;

    // Cắt đúng chiều cao
    const out = document.createElement('canvas');
    out.width = W * SCALE; out.height = Math.ceil(y * SCALE);
    const o = out.getContext('2d');
    o.drawImage(tall, 0, 0);

    // Dấu "BẢN NHÁP" chéo nếu chưa kiểm tra
    if (!reviewed && opts.watermark !== false) {
      o.save(); o.scale(SCALE, SCALE);
      o.translate(W / 2, y / 2); o.rotate(-Math.PI / 7);
      o.font = font(64, 900); o.textAlign = 'center';
      o.fillStyle = 'rgba(166, 58, 38, .12)';
      o.fillText('BẢN NHÁP', 0, 0);
      o.font = font(22, 800); o.fillText('CHƯA KIỂM TRA', 0, 40);
      o.restore();
    }
    return out;
  }

  const toBlob = (canvas) => new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('toBlob failed')), 'image/png'));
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
  const InvoiceStore = {
    DB_NAME, STORE,
    save: (invoice_id, blob, meta = {}) => tx('readwrite', s => s.put({ invoice_id: String(invoice_id), blob, saved_at: new Date().toISOString(), ...meta })),
    get: (invoice_id) => tx('readonly', s => s.get(String(invoice_id))),
    remove: (invoice_id) => tx('readwrite', s => s.delete(String(invoice_id))),
  };

  global.InvoiceImage = { render, toBlob, fileName, download };
  global.InvoiceStore = InvoiceStore;
})(window);
