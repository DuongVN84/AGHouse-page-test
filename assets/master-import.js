/* ============================================================
   AG^House.vn — Master data importer
   Chuyển dữ liệu thô từ Excel (window.AG_MASTER_RAW, sinh bởi
   tools/export-master-data.ps1) thành các bảng của MockDB, đồng thời
   kiểm tra & ghi lại cảnh báo cho dữ liệu thiếu / không hợp lệ.

   2 nguồn được hỗ trợ:
   1. "DOANH THU ... THANG 12 ... .xlsx" — 1 file / toà, sheet DOANH THU (1 tháng)
      + THONG TIN CAN HO. Có 3 kiểu bố cục cột (A/B/C) — nhận dạng theo tiêu đề.
   2. "Bill_*.xlsx" — sổ theo dõi nhiều toà: sheet "Chi Tiết Hợp đồng <toà>" +
      "Doanh thu <toà>" (tháng bill mới nhất) + "Hoá đơn in <toà>" (địa chỉ).
   ============================================================ */
(function (global) {
  'use strict';

  const TODAY = new Date();

  /* ---------------- helpers ---------------- */
  const str = (v) => (v === null || v === undefined) ? '' : String(v).trim();
  const num = (v) => {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    const s = String(v).replace(/[\s.,đ₫]/g, '');
    if (!/^-?\d+$/.test(s)) return null;
    return Number(s);
  };
  const money = (v) => { const n = num(v); return n === null ? null : Math.round(n); };
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const vnDate = (isoStr) => { if (!isoStr) return '—'; const [y, m, d] = isoStr.split('-'); return `${d}/${m}/${y}`; };
  const fmtMoney = (n) => (Number(n) || 0).toLocaleString('vi-VN') + 'đ';
  const norm = (s) => str(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ');
  const mode = (arr) => {
    const c = new Map(); let best = null, bc = 0;
    arr.filter(x => x !== null && x !== undefined && x !== '').forEach(x => {
      const k = c.get(x) + 1 || 1; c.set(x, k); if (k > bc) { bc = k; best = x; }
    });
    return best;
  };

  // Excel serial → ISO; text "d/m/yyyy" → ISO. Trả {iso, raw, problem}
  function parseDate(v) {
    const raw = str(v);
    if (!raw) return { iso: null, raw: '', problem: 'missing' };
    if (typeof v === 'number') {
      if (v < 36526 || v > 54789) return { iso: null, raw, problem: 'out_of_range' }; // 2000..2049
      const d = new Date(Math.round((v - 25569) * 86400000));
      return { iso: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, raw, problem: null };
    }
    const m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) return { iso: null, raw, problem: 'malformed' };
    const d = +m[1], mo = +m[2], y = +m[3];
    const dt = new Date(y, mo - 1, d);
    if (dt.getMonth() !== mo - 1 || dt.getDate() !== d) {
      // VD 31/11/2022, 30/2 → không tồn tại: lùi về ngày cuối tháng, vẫn cảnh báo
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        const last = new Date(y, mo, 0);
        return { iso: iso(last), raw, problem: 'invalid_day' };
      }
      return { iso: null, raw, problem: 'malformed' };
    }
    return { iso: iso(dt), raw, problem: null };
  }

  function parsePhone(v) {
    const raw = str(v);
    if (!raw || raw === '0') return { phone: '', problem: raw ? 'invalid' : 'missing' };
    const nums = raw.split(/[\s,;/]+/).map(x => x.replace(/\D/g, '')).filter(Boolean)
      .map(x => (x.length === 9 && x[0] !== '0') ? '0' + x : x);
    const valid = nums.filter(x => /^0\d{9}$/.test(x));
    if (!valid.length) return { phone: '', problem: 'invalid', raw };
    return { phone: valid[0], extra: valid.slice(1), problem: valid.length > 1 ? 'multiple' : null, raw };
  }

  function cleanName(v, roomCode) {
    const raw = str(v);
    const n = norm(raw);
    if (!raw || ['x', '0', '-', '.', '?'].includes(n) || n === norm(roomCode) || /^\d+$/.test(raw)) return { name: '', problem: 'missing', raw };
    const name = raw.replace(/[()]+$/g, '').replace(/^[()]+/g, '').replace(/\s+/g, ' ').trim();
    return { name, problem: name !== raw ? 'cleaned' : null, raw };
  }

  function guessFloor(code) {
    const c = str(code).toUpperCase();
    if (/^\d{3}$/.test(c)) return c[0];
    if (/^\d{4}$/.test(c)) return c.slice(0, 2);
    if (/^(G|T|TRỆT)/.test(c)) return 'trệt';
    if (/^\d[A-Z]$/.test(c)) return c[1]; // XVNT: 1A..7A, 1B..9B → dãy A/B
    return '';
  }

  /* ---------------- report ---------------- */
  function makeReport() {
    const items = [];
    return {
      items,
      add(level, building, room, field, message, value) {
        items.push({ level, building: building || '', room: room ?? '', field, message, value: value === undefined ? '' : String(value) });
      },
    };
  }

  /* ---------------- building registry ---------------- */
  const KNOWN = {
    '994NTD': { name: '994 NTĐ', hint: '994 Nguyễn Thị Định' },
    'NTL':    { name: 'NTL',     hint: 'Nơ Trang Long' },
    'NVN':    { name: '16/12 NVN', hint: '16/12 Nguyễn Văn Nghi' },
    'DBP':    { name: '441 DBP', hint: '441 Điện Biên Phủ' },
    'HHT':    { name: 'HHT',     hint: 'Hoàng Hoa Thám' },
    'XVNT':   { name: '158 XVNT', hint: '158/23E Xô Viết Nghệ Tĩnh' },
    '142BD':  { name: '142 BĐ',  hint: '142 Bạch Đằng' },
    '88BD':   { name: '88 BĐ',   hint: '88 Bạch Đằng' },
    '889BD':  { name: '88/9 BĐ', hint: '88/9 Bạch Đằng' },
    'MXT':    { name: 'MXT',     hint: 'Mai Xuân Thưởng' },
    '284NVD': { name: '284 NVĐ', hint: 'Nguyễn Văn Đậu' },
    'HTP':    { name: 'HTP',     hint: 'Huỳnh Tấn Phát' },
    'NBH':    { name: '53 NBH',  hint: '' },
  };
  const keyFromFile = (fname) => {
    const m = norm(fname).toUpperCase().match(/(994 ?NTD|NTL|NVN|DBP|HHT|XVNT|NBH)/);
    return m ? m[1].replace(' ', '') : null;
  };
  const keyFromSheet = (sname) => {
    const s = norm(sname).replace(/^(chi tiet hop dong|doanh thu|hoa don in)/, '').replace(/[()\s.]/g, '').toUpperCase();
    return s || null;
  };

  /* ================= Mẫu phiếu thu / biên lai (form hoá đơn của từng toà) =================
     Mẫu A "PHIẾU THU TIỀN NHÀ - THÁNG mm/yyyy" (sheet PHIEU THU TIEN của file DOANH THU)
     Mẫu B "BIÊN LAI THU TIỀN PHÒNG - KỲ yyyy-mm" (sheet "Hoá đơn in" của file Bill)
     → building.receipt: cấu hình để vẽ hoá đơn đúng như mẫu Excel. */
  const cellsOf = (rows) => rows.flatMap(r => r.c.map((v, i) => ({ r: r.r, i, s: str(v), row: r })));

  function parseReceiptA(sheet) {
    if (!sheet) return null;
    const cells = cellsOf(sheet.rows);
    const find = (re) => cells.find(x => re.test(x.s));
    const rc = { template: 'A', title: 'PHIẾU THU TIỀN NHÀ' };
    let m, x;
    if ((x = find(/^(ĐỊA CHỈ CĂN HỘ|Địa chỉ)\s*:/i))) rc.address = x.s.replace(/^(ĐỊA CHỈ CĂN HỘ|Địa chỉ)\s*:\s*/i, '').trim();
    rc.show_tenant = !!find(/^KH\s*:/i);
    rc.water_meter_table = !!find(/^Số nước$/i);
    // Tên các khoản theo STT 1..6 — chỉ trong bảng của phiếu đầu tiên (dưới dòng tiêu đề "STT | Dịch Vụ", cùng cột STT),
    // tên khoản phải là chữ (tránh lấy nhầm số tiền / "KH: …" ở dòng PHÒNG SỐ)
    const head = cells.find(y => /^STT$/i.test(y.s));
    const label = (n) => {
      if (!head) return '';
      const c = cells.find(y => y.r > head.r && y.r <= head.r + 8 && y.i === head.i && y.s === String(n));
      const t = c ? str(c.row.c[c.i + 1]) : '';
      return t && !/^-?[\d.,]+$/.test(t) ? t : '';
    };
    rc.labels = { rent: label(1) || 'Tiền phòng', elec: label(2) || 'Điện', water: label(3) || 'Nước',
                  service: label(4) || 'Phí dịch vụ', vehicle: label(5) || 'Chỗ để xe', other: (label(6) || 'Khác:').replace(/:.*/, ':') };
    if ((x = find(/thanh toán trước ngày\s*\d+/i))) {
      rc.due_note = x.s.replace(/^[•\s]+/, ''); m = x.s.match(/ngày\s*(\d{1,2})/i); rc.due_day = m ? +m[1] : null;
    }
    if ((x = find(/^Số TK\s*:/i))) rc.bank_line = x.s.replace(/\s+/g, ' ');
    if ((x = find(/Chuyển khoản đến tài khoản/i))) rc.bank_intro = x.s.replace(/^[•\s]+/, '');
    if ((x = find(/^Ghi nội dung chuyển tiền/i))) rc.memo_note = x.s;
    if ((x = find(/^Tp\.?\s*Hồ Chí Minh/i))) rc.city = 'Tp.Hồ Chí Minh';
    return rc;
  }

  function parseReceiptB(sheet) {
    if (!sheet) return null;
    const cells = cellsOf(sheet.rows);
    const find = (re) => cells.find(x => re.test(x.s));
    const rc = { template: 'B', title: 'BIÊN LAI THU TIỀN PHÒNG' };
    let m, x;
    if ((x = find(/^Công ty/i))) rc.company = x.s;
    if ((x = find(/^CN\s/i))) rc.branch = x.s;
    const addr = cells.find(y => y.r <= 6 && y.i <= 2 && /^\d+[\d/]*\s+\S/.test(y.s)); if (addr) rc.address = addr.s;
    if ((x = find(/^(Mob|Tel)\s*:/i))) rc.phone = x.s.replace(/^(Mob|Tel)\s*:\s*/i, '').trim();
    if ((x = find(/^Tên TK\s*:/i))) rc.bank_name = x.s.replace(/^Tên TK\s*:\s*/i, '').trim();
    if ((x = find(/^Số TK\s*:/i))) rc.bank_acc = x.s.replace(/^Số TK\s*:\s*/i, '').trim();
    if ((x = find(/^Ngân Hàng\s*:/i))) rc.bank_bank = x.s.replace(/^Ngân Hàng\s*:\s*/i, '').trim();
    if ((x = find(/Ví Momo\s*:/i))) { m = x.s.match(/Ví Momo\s*:\s*(.+)$/i); rc.momo = m ? m[1].trim() : ''; }
    if ((x = find(/^Nội dung\s*:/i))) {
      rc.memo_pattern = x.s.replace(/^Nội dung\s*:\s*/i, '').trim();
      const next = cells.find(y => y.r === x.r + 1 && /^</.test(y.s)); if (next) rc.memo_pattern += ' ' + next.s;
    }
    if ((x = find(/^Liên\s*\d/i))) rc.copy_note = x.s;
    // Tên dòng phí dịch vụ trên biên lai ("Phí Dịch vụ" / "Dịch vụ:")
    if ((x = find(/^Phí Dịch vụ\s*$/i) || find(/^Dịch vụ\s*:\s*$/i))) rc.labels = { service: x.s.replace(/[:\s]+$/, '') };
    rc.labels = { rent: 'Tiền phòng', elec: 'Tiền điện', water: 'Tiền nước', service: 'Phí dịch vụ', vehicle: 'Phí gửi xe', other: 'Dịch vụ khác:', ...(rc.labels || {}) };
    rc.footer = cells.filter(y => /^(Quý khách|Nếu có|Trân trọng)/i.test(y.s)).map(y => y.s);
    if ((x = find(/trước ngày\s*\d+/i))) { m = x.s.match(/ngày\s*(\d{1,2})/i); rc.due_day = m ? +m[1] : null; }
    if ((x = find(/thanh toán (trong vòng|trước ngày)/i))) rc.due_note = x.s;
    rc.bank_line = rc.bank_acc ? `Số TK: ${rc.bank_acc}${rc.bank_name ? ' - Tên: ' + rc.bank_name : ''}${rc.bank_bank ? ' - NH: ' + rc.bank_bank : ''}` : '';
    return rc;
  }

  /* ================= Source 1: monthly revenue (DOANH THU) ================= */
  // Chỉ số cột (A=0) theo 3 bố cục
  const BASE = { room: 2, name: 3, phone: 4, persons: 6, vehicles: 7, start: 9, end: 10, rent: 11, deposit: 12,
                 eOld: 13, eNew: 14, eUse: 15, ePrice: 16, eAmt: 17 };
  const LAYOUTS = {
    A: { ...BASE, wUnit: 18, wAmt: 19, vUnit: 20, vAmt: 21, sUnit: 22, sAmt: 23, oAmt: 24, oNote: 25, total: 28, paid: 30 },
    B: { ...BASE, wUnit: 18, wAmt: 19, wUse: 20, wOld: 21, wNew: 22, vUnit: 23, vAmt: 24, sUnit: 25, sAmt: 26, oAmt: 27, oNote: 28, total: 31, paid: 33 },
    C: { ...BASE, wOld: 18, wNew: 19, wUse: 20, wUnit: 21, wAmt: 22, vUnit: 23, vAmt: 24, sUnit: 25, sAmt: 26, oAmt: 27, oNote: 28, total: 31, paid: 33 },
  };
  function detectLayout(rows) {
    const h = (rows.find(r => r.r === 5) || { c: [] }).c.map(norm);
    if ((h[18] || '').includes('so nuoc cu')) return 'C';
    if ((h[20] || '').includes('khoi nuoc')) return 'B';
    return 'A';
  }

  function importMonthly(file, sheet, infoSheet, receiptSheet, ctx) {
    const key = keyFromFile(file.path || file.file);
    const R = ctx.report;
    if (!key) { R.add('error', '', '', 'file', `Không xác định được toà nhà từ tên file "${file.file}" — bỏ qua`); return; }
    const rows = sheet.rows;
    const L = LAYOUTS[detectLayout(rows)];
    const cell = (row, i) => row.c[i];
    const label = KNOWN[key]?.name || key;

    // Kỳ thu tiền: "PHIẾU THU TIỀN NHÀ - THÁNG 12/2026"
    // Ưu tiên dòng "PHIẾU THU ... THÁNG mm/yyyy" (dòng tiêu đề HĐ có thể ghi tháng cũ, VD "THÁNG 05/2023")
    let month = null, year = null;
    rows.filter(r => r.r <= 3).forEach(r => r.c.forEach(v => {
      const s = str(v);
      const m = s.match(/TH[ÁA]NG\s*(\d{1,2})\s*\/\s*(\d{4})/i);
      if (m && (month === null || /PHI[ẾE]U THU/i.test(s))) { month = +m[1]; year = +m[2]; }
    }));
    if (!month) { R.add('warning', label, '', 'kỳ thu', 'Không đọc được tháng của phiếu thu — dùng tháng hiện tại'); month = TODAY.getMonth() + 1; year = TODAY.getFullYear(); }

    // Địa chỉ: "ĐỊA CHỈ CĂN HỘ: ..."
    let address = '';
    rows.filter(r => r.r <= 3).forEach(r => r.c.forEach(v => {
      const m = str(v).match(/ĐỊA CHỈ CĂN HỘ\s*:\s*(.+)$/i); if (m) address = m[1].trim();
    }));

    // Ghi chú phòng trống ở dòng 1: "trống 205", "Trống 1b 3b 5a 6a"
    let vacantNote = [];
    rows.filter(r => r.r === 1).forEach(r => r.c.forEach((v, i) => {
      if (norm(v) === 'trong' && r.c[i + 1]) vacantNote = str(r.c[i + 1]).split(/[\s,]+/).filter(Boolean).map(x => x.toUpperCase());
    }));

    // Thông tin chung từ sheet THONG TIN CAN HO
    const info = { address: '', dueDay: null, elec: null, water: null, service: null, vehicle: null, bank: '' };
    (infoSheet?.rows || []).forEach(r => r.c.forEach(v => {
      const s = str(v);
      let m;
      if ((m = s.match(/^Địa chỉ\s*:\s*(.+)$/i))) info.address = m[1].trim();
      // "Số TK: 1903 6001 8080 23 - Tên: DOI MINH TRI - NH: Techcombank" (lấy tài khoản đầu tiên — tài khoản in trên phiếu thu)
      if (!info.bank && /^Số TK\s*:/i.test(s)) info.bank = s.replace(/\s+/g, ' ');
      if ((m = s.match(/ngày\s*(\d{1,2})\s*hàng tháng/i)) && /thanh toán/i.test(s)) info.dueDay = +m[1];
      if ((m = s.match(/Tiền điện là\s*:\s*([\d.,]+)/i))) info.elec = m[1];
      if ((m = s.match(/Tiền nước\s*:\s*([\d.,]+)/i))) info.water = num(m[1]);
      if ((m = s.match(/Phí dịch vụ\s*:\s*([\d.,]+)/i))) info.service = num(m[1]);
      if ((m = s.match(/Tiền xe\s*:\s*([\d.,]+)/i))) info.vehicle = num(m[1]);
    }));

    // Mẫu phiếu thu (sheet PHIEU THU TIEN) — nguồn ưu tiên cho thông tin in trên hoá đơn
    const receipt = parseReceiptA(receiptSheet);
    if (!receipt) R.add('warning', label, '', 'mẫu phiếu thu', 'Không có sheet PHIEU THU TIEN — hoá đơn dùng mẫu mặc định');

    if (!address && receipt?.address) {
      address = receipt.address;
      R.add('info', label, '', 'địa chỉ', 'Sheet DOANH THU không có dòng "ĐỊA CHỈ CĂN HỘ" — lấy địa chỉ từ sheet PHIEU THU TIEN', address);
    }
    if (!address) {
      R.add('error', label, '', 'địa chỉ', 'Không có địa chỉ toà ở DOANH THU lẫn PHIEU THU TIEN — toà nhập với địa chỉ trống, cần bổ sung',
        info.address ? `THONG TIN CAN HO ghi: ${info.address}` : '');
    }
    if (info.address && address && norm(info.address).slice(0, 12) !== norm(address).slice(0, 12)) {
      R.add('warning', label, '', 'địa chỉ', 'Địa chỉ ở sheet THONG TIN CAN HO khác sheet DOANH THU (có thể copy từ file toà khác) — dùng địa chỉ ở DOANH THU',
        `THONG TIN CAN HO: "${info.address}" · DOANH THU: "${address}"`);
    }
    // Tài khoản & hạn thanh toán: phiếu thu là cái khách nhìn thấy → ưu tiên phiếu thu
    const bank = receipt?.bank_line || info.bank;
    if (receipt?.bank_line && info.bank && norm(receipt.bank_line).replace(/\s/g, '') !== norm(info.bank).replace(/\s/g, ''))
      R.add('warning', label, '', 'tài khoản nhận tiền', 'Tài khoản in trên PHIEU THU TIEN khác tài khoản đầu tiên ở THONG TIN CAN HO — dùng tài khoản trên phiếu thu',
        `Phiếu thu: ${receipt.bank_line} · Thông tin: ${info.bank}`);
    const dueDay = receipt?.due_day || info.dueDay;
    if (receipt?.due_day && info.dueDay && receipt.due_day !== info.dueDay)
      R.add('warning', label, '', 'hạn thanh toán', `Phiếu thu ghi hạn ngày ${receipt.due_day}, THONG TIN CAN HO ghi ngày ${info.dueDay} — dùng ngày ${receipt.due_day} trên phiếu thu`);

    const b = ctx.addBuilding(key, { address, payment_day: dueDay, bank_info: bank, receipt, source: file.file, period: `${pad(month)}/${year}` });
    if (!bank) R.add('warning', label, '', 'tài khoản nhận tiền', 'Không có dòng "Số TK" ở PHIEU THU TIEN và THONG TIN CAN HO — hoá đơn sẽ thiếu thông tin chuyển khoản');

    // Dòng dữ liệu: từ dòng 6 đến trước dòng "TỔNG"
    const dataRows = [];
    for (const r of rows) {
      if (r.r < 6) continue;
      if (r.c.slice(0, 5).some(v => /^TỔNG/i.test(str(v)))) break;
      dataRows.push(r);
    }

    const parsed = [];
    for (const r of dataRows) {
      const code = str(cell(r, L.room)).replace(/\s+/g, ' ');
      const rent = money(cell(r, L.rent));
      const hasMoney = [L.rent, L.eAmt, L.wAmt, L.total].some(i => (money(cell(r, i)) || 0) !== 0);
      if (!code && !hasMoney) {
        if (num(cell(r, L.persons))) R.add('warning', label, `dòng ${r.r}`, 'phòng', 'Dòng có số người nhưng không có mã phòng / tiền — bỏ qua', `số người: ${cell(r, L.persons)}`);
        continue;
      }
      if (!code) { R.add('error', label, `dòng ${r.r}`, 'phòng', 'Thiếu mã phòng — bỏ qua dòng'); continue; }
      if (!(rent >= 1000)) { // trống, hoặc dòng đánh số cột (1, 2, 3…) ở đầu bảng
        R.add('warning', label, code, 'giá thuê', 'Không có giá thuê — không nhập như một phòng (có thể là đồng hồ điện phụ / dòng ghi chú)',
          `điện ${fmtMoney(money(cell(r, L.eAmt)))}, tổng ${fmtMoney(money(cell(r, L.total)))}`);
        continue;
      }
      parsed.push({ r, code });
    }

    for (const { r, code: rawCode } of parsed) {
      let code = rawCode;
      if (/\s/.test(rawCode) || /\+$/.test(rawCode)) {
        code = rawCode.replace(/\s+/g, '+');
        R.add('warning', label, rawCode, 'mã phòng', /\s/.test(rawCode)
          ? 'Mã phòng ghép nhiều phòng — nhập thành 1 phòng gộp; kiểm tra trùng với các phòng lẻ'
          : 'Mã phòng bất thường', `nhập là "${code}"`);
      }
      const v = (i) => (i === undefined ? null : cell(r, i));
      const rent = money(v(L.rent));
      const persons = num(v(L.persons));
      const vehCount = num(v(L.vehicles)) || 0;

      // Hợp đồng
      const st = parseDate(v(L.start)), en = parseDate(v(L.end));
      const dateMsg = { missing: 'trống', malformed: 'sai định dạng', invalid_day: 'ngày không tồn tại (đã lùi về cuối tháng)', out_of_range: 'ngoài khoảng hợp lệ' };
      if (st.problem && st.problem !== 'missing') R.add('error', label, code, 'ngày bắt đầu', `Ngày bắt đầu HĐ ${dateMsg[st.problem]}`, st.raw);
      if (en.problem && en.problem !== 'missing') R.add('error', label, code, 'ngày kết thúc', `Ngày kết thúc HĐ ${dateMsg[en.problem]}`, en.raw);

      // Điện
      const eOld = num(v(L.eOld)), eNew = num(v(L.eNew)), eUse = num(v(L.eUse)), ePrice = num(v(L.ePrice));
      let eAmt = money(v(L.eAmt)) || 0;
      if (eOld !== null && eNew !== null) {
        if (eNew < eOld) R.add('error', label, code, 'chỉ số điện', 'Chỉ số điện mới nhỏ hơn chỉ số cũ', `${eOld} → ${eNew}`);
        else if (eUse !== null && eUse !== eNew - eOld) R.add('warning', label, code, 'chỉ số điện', 'Số tiêu thụ ≠ mới − cũ', `${eNew} − ${eOld} = ${eNew - eOld}, sheet ghi ${eUse}`);
        else if (eNew === eOld) R.add('info', label, code, 'chỉ số điện', 'Tiêu thụ điện = 0 trong tháng (phòng không dùng điện?)', `${eOld}`);
      } else R.add('warning', label, code, 'chỉ số điện', 'Thiếu chỉ số điện cũ/mới');
      if (eUse !== null && ePrice && Math.abs(eUse * ePrice - eAmt) > 1)
        R.add('warning', label, code, 'tiền điện', 'Tiền điện ≠ tiêu thụ × đơn giá', `${eUse} × ${ePrice} = ${fmtMoney(eUse * ePrice)}, sheet ghi ${fmtMoney(eAmt)}`);

      // Nước
      const wUnit = num(v(L.wUnit));
      const wAmt = money(v(L.wAmt)) || 0;
      const wOld = num(v(L.wOld)), wNew = num(v(L.wNew));
      const waterMeter = wOld !== null && wNew !== null && (wOld > 0 || wNew > 0);
      if (!waterMeter && wUnit && persons && wUnit >= 1000 && Math.abs(wUnit * persons - wAmt) > 1)
        R.add('warning', label, code, 'tiền nước', 'Tiền nước ≠ số người × đơn giá', `${persons} × ${fmtMoney(wUnit)} = ${fmtMoney(persons * wUnit)}, sheet ghi ${fmtMoney(wAmt)}`);
      if (!wAmt) R.add('warning', label, code, 'tiền nước', 'Tiền nước = 0', persons ? `${persons} người` : '');

      // Xe: số xe ở cột SỐ LƯỢNG/XE; tiền xe ở cột XE (nhiều dòng bị lệch cột → kiểm tra)
      const vUnit = num(v(L.vUnit)), vAmtRaw = num(v(L.vAmt));
      let vAmt = 0;
      if (vAmtRaw !== null && vAmtRaw >= 1000) vAmt = vAmtRaw;
      else if (vUnit !== null && vUnit >= 1000) vAmt = vUnit * vehCount;
      if (vAmtRaw !== null && vAmtRaw > 0 && vAmtRaw < 1000)
        R.add('warning', label, code, 'tiền xe', 'Cột tiền xe chứa số nhỏ (giống số lượng xe) — có thể nhập lệch cột', `cột XE = ${vAmtRaw}`);
      if (vUnit !== null && vUnit >= 1000 && vehCount && vAmtRaw !== null && vAmtRaw >= 1000 && vUnit * vehCount !== vAmtRaw)
        R.add('warning', label, code, 'tiền xe', 'Tiền xe ≠ số xe × đơn giá', `${vehCount} × ${fmtMoney(vUnit)} ≠ ${fmtMoney(vAmtRaw)}`);
      const vehFee = vehCount ? (vAmt ? Math.round(vAmt / vehCount) : (vUnit >= 1000 ? vUnit : 0)) : 0;

      // Dịch vụ + khác
      const sUnit = num(v(L.sUnit)), sAmtRaw = money(v(L.sAmt));
      const sAmt = (sAmtRaw !== null && sAmtRaw >= 1000) ? sAmtRaw : ((sUnit !== null && sUnit >= 1000) ? sUnit : 0);
      if (sUnit !== null && sUnit > 0 && sUnit < 1000)
        R.add('warning', label, code, 'phí dịch vụ', 'Cột đơn giá dịch vụ chứa số nhỏ — có thể nhập lệch cột', `= ${sUnit}`);
      const oAmt = money(v(L.oAmt)) || 0;
      const oNote = str(v(L.oNote));
      if (oAmt && Math.abs(oAmt) < 1000) R.add('warning', label, code, 'dịch vụ khác', 'Số tiền "khác" rất nhỏ — có thể là ghi chú nhập nhầm cột số tiền', oAmt);
      const other = Math.abs(oAmt) >= 1000 ? oAmt : 0;

      // Tổng
      const total = money(v(L.total));
      const calc = (rent || 0) + eAmt + wAmt + vAmt + sAmt + other;
      if (total !== null && Math.abs(calc - total) >= 10)
        R.add('warning', label, code, 'tổng tiền', 'Tổng tiền trong sheet khác tổng các khoản', `tính lại ${fmtMoney(calc)}, sheet ${fmtMoney(total)} (lệch ${fmtMoney(total - calc)})`);
      const paidRaw = L.paid !== undefined ? money(v(L.paid)) : null;

      ctx.addOccupancy(b, {
        code, floor: guessFloor(code), rent, deposit: money(v(L.deposit)),
        tenant: cleanName(v(L.name), rawCode), phone: parsePhone(v(L.phone)), persons, vehCount, vehFee,
        start: st, end: en, payment_day: dueDay,
        reading: { elec_start: eOld, elec_end: eNew, water_start: waterMeter ? wOld : null, water_end: waterMeter ? wNew : null, num_persons: persons },
        invoice: { month, year, rent: rent || 0, elec: eAmt, water: wAmt, vehicle: vAmt, service: sAmt, other, other_note: oNote,
                   total: total !== null ? total : calc, paid: paidRaw, elec_used: eUse, elec_price: ePrice, water_unit: wUnit,
                   vehicle_count: vAmt ? vehCount : 0, vehicle_unit: vAmt && vehCount ? Math.round(vAmt / vehCount) : null, service_unit: sAmt || null },
        prices: { elec: ePrice, water: waterMeter ? null : wUnit, service: sAmt || null },
      });
    }

    // Phòng ghi "trống" nhưng vẫn có tiền
    vacantNote.forEach(c => {
      if (b._rooms.some(r => norm(r.code) === norm(c)))
        R.add('warning', label, c, 'trạng thái', 'Ghi chú đầu sheet ghi phòng "trống" nhưng phòng vẫn có khách & tiền thu — kiểm tra lại');
      else ctx.addVacantRoom(b, c);
    });

    // So sánh đơn giá trong THONG TIN CAN HO với đơn giá thực tế
    const eMode = mode(b._rooms.map(r => r.prices?.elec));
    if (info.elec && eMode && num(info.elec) !== eMode)
      R.add('info', label, '', 'đơn giá điện', `THONG TIN CAN HO ghi giá điện "${info.elec}" nhưng phần lớn phòng tính ${fmtMoney(eMode)}/kWh — dùng ${fmtMoney(eMode)}`);
  }

  /* ================= Source 2: Bill workbook (nhiều toà) ================= */
  function headerMap(rows) {
    const h = (rows.find(r => r.r === 5) || { c: [] }).c.map(norm);
    const find = (...tests) => h.findIndex(x => tests.some(t => (t instanceof RegExp ? t.test(x) : x === t)));
    return { h, find };
  }

  function importBill(file, ctx) {
    const R = ctx.report;
    const byKey = {};
    file.sheets.forEach(s => {
      const k = keyFromSheet(s.name);
      if (!k) return;
      (byKey[k] = byKey[k] || {})[s.kind] = s;
    });

    Object.entries(byKey).forEach(([key, sheets]) => {
      const ct = sheets.contract_tracking, rv = sheets.revenue_history, tpl = sheets.invoice_template;
      const label = KNOWN[key]?.name || key;
      if (!ct) return; // sheet phụ (VD "chi tiet DIEN-NUOC")
      const hm = headerMap(ct.rows);
      const iMonth = hm.find('thang bill');
      if (iMonth < 0) { R.add('info', '', '', 'sheet', `Bỏ qua sheet "${ct.name}" (không có cột "Tháng bill")`); return; }
      const dataRows = ct.rows.filter(r => r.r > 5 && /^\d{4}-\d{2}$/.test(str(r.c[iMonth])));
      if (!dataRows.length) { R.add('warning', label, '', 'dữ liệu', `Sheet "${ct.name}" không có dòng dữ liệu`); return; }
      const period = str(dataRows[0].c[iMonth]);
      const [py, pm] = period.split('-').map(Number);
      const monthsOld = (TODAY.getFullYear() - py) * 12 + (TODAY.getMonth() + 1 - pm);
      if (monthsOld > 3 && !ctx.history) {
        R.add('warning', label, '', 'kỳ dữ liệu', `Dữ liệu mới nhất là tháng ${pad(pm)}/${py} (${monthsOld} tháng trước) — coi như toà đã ngừng hoạt động, KHÔNG nhập`, `file ${file.file}`);
        return;
      }

      // Địa chỉ từ mẫu "Hoá đơn in": dòng "CN ..." + dòng địa chỉ bắt đầu bằng số
      let address = '', branch = '';
      const bank = { acc: '', name: '', bank: '' };
      (tpl?.rows || []).forEach(r => {
        const s = str(r.c[1]);
        if (/^CN\s/i.test(s)) branch = s.replace(/^CN\s+/i, '');
        else if (r.r <= 6 && /^\d+[\d/]*\s+\S/.test(s) && !address) address = s;
        // Cột D: "Tên TK: …", "Số TK: …", "Ngân Hàng: …"
        r.c.forEach(v => {
          const t = str(v); let m;
          if ((m = t.match(/^Tên TK\s*:\s*(.+)$/i))) bank.name = m[1].trim();
          if ((m = t.match(/^Số TK\s*:\s*(.+)$/i))) bank.acc = m[1].trim();
          if ((m = t.match(/^Ngân Hàng\s*:\s*(.+)$/i))) bank.bank = m[1].trim();
        });
      });
      const bankInfo = bank.acc ? `Số TK: ${bank.acc}${bank.name ? ' - Tên: ' + bank.name : ''}${bank.bank ? ' - NH: ' + bank.bank : ''}` : '';
      const receipt = parseReceiptB(tpl);
      if (!receipt) R.add('warning', label, '', 'mẫu biên lai', 'Không có sheet "Hoá đơn in" — hoá đơn dùng mẫu mặc định');
      const b = ctx.addBuilding(key, { address: address || branch, branch, bank_info: bankInfo, receipt,
        payment_day: receipt?.due_day || null, source: `${file.file} › ${ct.name}`, period: `${pad(pm)}/${py}` });
      if (!address) R.add('warning', label, '', 'địa chỉ', 'Mẫu "Hoá đơn in" không có dòng địa chỉ đầy đủ — tạm dùng tên chi nhánh', branch || '(trống)');
      if (!bankInfo) R.add('warning', label, '', 'tài khoản nhận tiền', 'Mẫu "Hoá đơn in" không có "Số TK" — hoá đơn sẽ thiếu thông tin chuyển khoản');

      const col = {
        room: hm.find('phong'), name: hm.find('nguoi thue nha'), cccd: hm.find('cmnd'), phone: hm.find('sdt'),
        hometown: hm.find('hktt'), start: hm.find('bat dau thue'), end: hm.find('ket thuc thue'),
        rent: hm.find('so tien thue/thang'), ePrice: hm.find('dinh phi dien'), wPrice: hm.find(/^dinh phi nuoc/),
        svc: hm.find('phi dich vu', /^phi dich vu/), internet: hm.find('internet/phong'), xe: hm.find('xe'),
        persons: hm.find('so nguoi/phong'), vehicles: hm.find('so xe/phong'), vehType: hm.find('loai xe'),
      };

      // Doanh thu cùng tháng (chỉ số điện, các khoản, thực thu)
      const rvMap = {};
      let rcol = null;
      if (rv) {
        const rh = headerMap(rv.rows);
        const iUse = rh.find('dien tieu thu');
        rcol = {
          month: rh.find('thang bill'), room: rh.find('phong'), rent: rh.find('tien phong'), ePrice: rh.find('dinh phi dien'),
          eNew: rh.find('dien moi'), eOld: rh.find('dien cu'), eUse: iUse, eAmt: iUse >= 0 ? iUse + 1 : -1,
          wPrice: rh.find('dinh phi nuoc'), persons: rh.find(/^so (nguoi o|luong nguoi)$/), wAmt: rh.find('thanh tien nuoc'),
          // Phí dịch vụ (không gồm xe) — xe tách riêng thành dòng "Phí gửi xe"
          svcCols: ['phi dich vu', 'dich vu', 'cap', 'chieu sang', 'antt', 'rac', 'internet', 'chieu sang an, rac'].map(t => rh.find(t)).filter(i => i >= 0),
          xe: rh.find('xe'),
          total: rh.find('tong thu tien thang'), other: rh.find('dich vu khac'), otherNote: rh.find(/giai trinh dv khac|dien giai dv khac/),
          bill: rh.find('tong bill'), paid: rh.find(/^thuc (thu|nhan)$/),
        };
        // "Thành tiền nước" đầu tiên ở một số sheet thực chất là tiền điện (ngay sau "Điện tiêu thụ")
        if (rcol.wAmt === rcol.eAmt) rcol.wAmt = rh.h.findIndex((x, i) => i > rcol.eAmt && x === 'thanh tien nuoc');
        if (rh.h[rcol.eAmt] && !/thanh tien/.test(rh.h[rcol.eAmt]))
          R.add('warning', label, '', 'cấu trúc', `Không chắc cột tiền điện trong "${rv.name}"`, rh.h[rcol.eAmt]);
        rv.rows.filter(r => r.r > 5 && str(r.c[rcol.month]) === period).forEach(r => { rvMap[norm(r.c[rcol.room])] = r; });
      } else R.add('warning', label, '', 'doanh thu', 'Không có sheet Doanh thu — không nhập chỉ số điện & hoá đơn tháng');

      dataRows.forEach(r => {
        const g = (i) => (i >= 0 ? r.c[i] : null);
        const code = str(g(col.room));
        if (!code) { R.add('error', label, `dòng ${r.r}`, 'phòng', 'Thiếu mã phòng — bỏ qua'); return; }
        const tenant = cleanName(g(col.name), code);
        const rent = money(g(col.rent));
        if (!tenant.name && !rent) {
          R.add('warning', label, code, 'khách thuê', 'Không có tên khách & giá thuê — nhập là phòng trống',
            [str(g(col.cccd)) && `CMND ${str(g(col.cccd))}`, str(g(col.hometown))].filter(Boolean).join(' · '));
          ctx.addVacantRoom(b, code);
          return;
        }
        const st = parseDate(g(col.start)), en = parseDate(g(col.end));
        if (st.problem && st.problem !== 'missing') R.add('error', label, code, 'ngày bắt đầu', 'Ngày bắt đầu HĐ ' + (st.problem === 'missing' ? 'trống' : 'không hợp lệ'), st.raw);
        if (en.problem && en.problem !== 'missing') R.add('error', label, code, 'ngày kết thúc', 'Ngày kết thúc HĐ ' + (en.problem === 'missing' ? 'trống' : 'không hợp lệ'), en.raw);
        const cccdRaw = str(g(col.cccd)).replace(/\D/g, '');
        if (cccdRaw && !/^(\d{9}|\d{12})$/.test(cccdRaw)) R.add('warning', label, code, 'CCCD', 'Số CMND/CCCD không đủ 9 hoặc 12 số', str(g(col.cccd)));
        const vehCount = num(g(col.vehicles)) || 0;
        const xeFee = num(g(col.xe));
        const persons = num(g(col.persons));
        const ePriceC = num(g(col.ePrice)), wPriceC = num(g(col.wPrice));

        // Doanh thu
        const rr = rvMap[norm(code)];
        let reading = null, invoice = null;
        if (rv && !rr) R.add('warning', label, code, 'doanh thu', `Có trong "Chi Tiết Hợp đồng" nhưng không có dòng Doanh thu tháng ${pad(pm)}/${py}`);
        if (rr) {
          const q = (i) => (i >= 0 ? rr.c[i] : null);
          const eOld = num(q(rcol.eOld)), eNew = num(q(rcol.eNew)), eUse = num(q(rcol.eUse)), ePrice = num(q(rcol.ePrice));
          const eAmt = money(q(rcol.eAmt)) || 0;
          if (eOld !== null && eNew !== null && eNew < eOld) R.add('error', label, code, 'chỉ số điện', 'Chỉ số điện mới nhỏ hơn chỉ số cũ', `${eOld} → ${eNew}`);
          if (eUse !== null && ePrice && Math.abs(eUse * ePrice - eAmt) > 1)
            R.add('warning', label, code, 'tiền điện', 'Tiền điện ≠ tiêu thụ × đơn giá', `${eUse} × ${ePrice} ≠ ${fmtMoney(eAmt)}`);
          const rentR = money(q(rcol.rent));
          if (rentR !== null && rent !== null && rentR !== rent)
            R.add('warning', label, code, 'giá thuê', 'Giá thuê ở Doanh thu khác Chi Tiết Hợp đồng', `HĐ ${fmtMoney(rent)} · DT ${fmtMoney(rentR)}`);
          const wAmt = money(q(rcol.wAmt)) || 0;
          const svc = rcol.svcCols.reduce((s, i) => s + (money(rr.c[i]) || 0), 0);
          const veh = money(q(rcol.xe)) || 0;
          const other = money(q(rcol.other)) || 0;
          const totalBase = money(q(rcol.total));
          const bill = money(q(rcol.bill));
          // "Tổng thu tiền tháng" chưa gồm "Dịch vụ khác"; "Tổng bill" không nhất quán giữa các sheet
          const total = totalBase !== null ? totalBase + other : bill;
          const calc = (rentR ?? rent ?? 0) + eAmt + wAmt + svc + veh + other;
          if (total !== null && Math.abs(total - calc) >= 10)
            R.add('warning', label, code, 'tổng tiền', 'Tổng bill khác tổng các khoản', `tính lại ${fmtMoney(calc)}, sheet ${fmtMoney(total)}`);
          reading = { elec_start: eOld, elec_end: eNew, water_start: null, water_end: null, num_persons: num(q(rcol.persons)) ?? persons };
          const vehCnt = num(g(col.vehicles)) || 0;
          invoice = { month: pm, year: py, rent: rentR ?? rent ?? 0, elec: eAmt, water: wAmt, vehicle: veh, service: svc, other,
                      other_note: str(q(rcol.otherNote)), total: total ?? calc, paid: money(q(rcol.paid)), elec_used: eUse, elec_price: ePrice, water_unit: num(q(rcol.wPrice)),
                      vehicle_count: veh ? vehCnt : 0, vehicle_unit: veh && vehCnt ? Math.round(veh / vehCnt) : null, service_unit: svc || null };
        }
        if (!vehCount && xeFee) R.add('info', label, code, 'xe', 'Có phí xe nhưng số xe = 0', fmtMoney(xeFee));

        ctx.addOccupancy(b, {
          code, floor: guessFloor(code), rent, deposit: null, tenant, phone: parsePhone(g(col.phone)),
          cccd: /^(\d{9}|\d{12})$/.test(cccdRaw) ? cccdRaw : '', hometown: str(g(col.hometown)),
          persons, vehCount, vehFee: vehCount && xeFee ? Math.round(xeFee / vehCount) : 0, vehType: str(g(col.vehType)),
          start: st, end: en, payment_day: null, reading, invoice,
          prices: { elec: ePriceC, water: wPriceC, service: num(g(col.svc)) },
        });
      });
    });
  }

  /* ================= Context: gom dữ liệu + sinh bảng ================= */
  function build(raw) {
    const report = makeReport();
    const buildings = [];
    const ctx = {
      report, history: !!raw?.history, // nạp từng tháng cũ (tools/history-merge.js)
      addBuilding(key, meta) {
        let b = buildings.find(x => x.key === key);
        if (b) { report.add('warning', KNOWN[key]?.name || key, '', 'toà nhà', 'Toà xuất hiện ở nhiều nguồn — dữ liệu sau ghi thêm vào toà đã có', meta.source); return b; }
        b = { key, ...meta, _rooms: [] };
        buildings.push(b); return b;
      },
      addOccupancy(b, occ) {
        if (b._rooms.some(r => norm(r.code) === norm(occ.code))) {
          report.add('error', KNOWN[b.key]?.name || b.key, occ.code, 'mã phòng', 'Trùng mã phòng trong cùng toà — chỉ nhập dòng đầu tiên');
          return;
        }
        b._rooms.push(occ);
      },
      addVacantRoom(b, code) {
        if (b._rooms.some(r => norm(r.code) === norm(code))) return;
        b._rooms.push({ code, floor: guessFloor(code), vacant: true });
      },
    };

    (raw?.files || []).forEach(file => {
      const monthly = file.sheets.find(s => s.kind === 'monthly_revenue');
      if (monthly) importMonthly(file, monthly, file.sheets.find(s => s.kind === 'building_info'), file.sheets.find(s => s.kind === 'receipt_template'), ctx);
      else if (file.sheets.some(s => s.kind === 'contract_tracking')) importBill(file, ctx);
      else report.add('info', '', '', 'file', `File "${file.file}" không có sheet nào được hỗ trợ — bỏ qua`);
    });

    // ---- Kiểm tra chéo giữa các toà ----
    // 1) Địa chỉ trùng nhau giữa 2 toà (thường do copy mẫu)
    buildings.forEach((b, i) => buildings.slice(i + 1).forEach(o => {
      if (b.address && norm(b.address) === norm(o.address)) {
        [b, o].forEach(x => report.add('warning', KNOWN[x.key]?.name || x.key, '', 'địa chỉ',
          `Địa chỉ trùng với toà ${KNOWN[(x === b ? o : b).key]?.name} — có thể copy nhầm mẫu`, x.address));
        if (o.branch) o.address = o.branch;
      }
    }));
    // 2) Cột "Thực thu" giống hệt giữa 2 toà (copy dữ liệu)
    const paidSeq = (b) => b._rooms.map(r => r.invoice?.paid).filter(x => x);
    buildings.forEach((b, i) => buildings.slice(i + 1).forEach(o => {
      const a = paidSeq(b), c = paidSeq(o);
      const common = a.filter(x => c.includes(x));
      if (common.length >= 3)
        report.add('warning', `${KNOWN[b.key]?.name} & ${KNOWN[o.key]?.name}`, '', 'thực thu',
          `${common.length} số tiền "Thực thu" giống hệt nhau giữa 2 toà — có thể copy nhầm cột; đã nhập nhưng cần đối soát`,
          common.slice(0, 5).map(fmtMoney).join(', ') + (common.length > 5 ? '…' : ''));
    }));

    // ---- Sinh các bảng ----
    const out = { buildings: [], rooms: [], tenants: [], contracts: [], vehicles: [], tamtru_records: [], utility_readings: [], invoices: [] };
    let roomId = 1, tid = 1, cid = 1, vid = 1;
    const missing = { name: {}, phone: {}, start: {}, end: {}, expired: {} };
    const pushMissing = (kind, b, code) => { (missing[kind][b] = missing[kind][b] || []).push(code); };
    const phoneUse = {};

    buildings.forEach((b, bi) => {
      const label = KNOWN[b.key]?.name || b.key;
      const occ = b._rooms.filter(r => !r.vacant);
      const elec = mode(occ.map(r => r.prices?.elec));
      const water = mode(occ.map(r => r.prices?.water));
      const service = mode(occ.map(r => r.prices?.service));
      const building = {
        id: 'b_' + b.key.toLowerCase(), code: b.key, name: label, address: b.address || '',
        owner_id: 1, floors: new Set(b._rooms.map(r => r.floor).filter(f => /^\d+$/.test(f))).size || null,
        default_price: mode(occ.map(r => r.rent)), default_area: null,
        elec_price: elec, water_mode: 'person', water_price: water, service_fee: service,
        payment_day: b.payment_day || null, bank_info: b.bank_info || '', receipt: b.receipt || null, status: 'active',
        source: b.source, data_period: b.period, imported: true,
      };
      out.buildings.push(building);
      const elecOdd = occ.filter(r => r.prices?.elec && elec && r.prices.elec !== elec).map(r => `${r.code} (${fmtMoney(r.prices.elec)})`);
      if (elecOdd.length) report.add('info', label, elecOdd.length + ' phòng', 'đơn giá điện', `Đơn giá điện khác mức chung ${fmtMoney(elec)}/kWh`, elecOdd.join(', '));
      const waterOdd = occ.filter(r => r.prices?.water && water && r.prices.water !== water).map(r => `${r.code} (${fmtMoney(r.prices.water)})`);
      if (waterOdd.length) report.add('info', label, waterOdd.length + ' phòng', 'đơn giá nước', `Đơn giá nước khác mức chung ${fmtMoney(water)}/người`, waterOdd.join(', '));

      // Phòng gộp "103+104+105": dòng gộp đã gồm tiền của từng phòng, dòng lẻ chỉ để ghi đồng hồ → chỉ lấy chỉ số, không lập hợp đồng và hoá đơn lẻ
      const inGroup = new Set();
      if (!ctx.history) occ.filter(r => r.code.includes('+')).forEach(g => {
        const parts = g.code.split('+').map(norm).filter(Boolean);
        if (parts.length < 2 || !parts.every(p => b._rooms.some(x => norm(x.code) === p))) return;
        parts.forEach(p => inGroup.add(p));
        report.add('info', label, g.code, 'thuê gộp', 'Một khách thuê nhiều phòng: chỉ nhập hợp đồng và hoá đơn của phòng gộp, các phòng bên trong chỉ nhập chỉ số điện nước');
      });

      b._rooms.forEach(r => {
        if (inGroup.has(norm(r.code)) && !r.vacant) {
          out.rooms.push({ id: roomId, building_id: building.id, code: r.code, floor: r.floor || '', area: null, base_price: r.rent || building.default_price || 0, status: 'vacant', max_tenants: Math.max(2, r.persons || 0) });
          if (r.reading && r.invoice) out.utility_readings.push({ id: 'ur_' + roomId, room_id: roomId, month: r.invoice.month, year: r.invoice.year, ...r.reading });
          roomId++; return;
        }
        const room = {
          id: roomId++, building_id: building.id, code: r.code, floor: r.floor || '', area: null,
          base_price: r.rent || building.default_price || 0, status: r.vacant ? 'vacant' : 'occupied', max_tenants: Math.max(2, r.persons || 0),
        };
        out.rooms.push(room);
        if (r.vacant) return;

        if (!r.tenant.name) pushMissing('name', label, r.code);
        else if (r.tenant.problem === 'cleaned') report.add('info', label, r.code, 'tên khách', 'Tên khách có ký tự thừa — đã làm sạch', `"${r.tenant.raw}" → "${r.tenant.name}"`);
        if (!r.phone.phone) pushMissing('phone', label, r.code + (r.phone.raw ? ` ("${r.phone.raw}")` : ''));
        if (r.phone.problem === 'multiple') report.add('info', label, r.code, 'SĐT', 'Có nhiều số điện thoại — dùng số đầu tiên', r.phone.raw);

        const tenant = {
          id: 't_' + tid++, name: r.tenant.name || `Khách phòng ${r.code} (${label})`, name_missing: !r.tenant.name,
          phone: r.phone.phone, cccd: r.cccd || '', hometown: r.hometown || '', dob: null, is_foreigner: false, imported: true,
        };
        out.tenants.push(tenant);

        let start = r.start.iso, end = r.end.iso;
        if (start && end && end < start) {
          report.add('error', label, r.code, 'thời hạn HĐ', 'Ngày kết thúc trước ngày bắt đầu', `${vnDate(start)} → ${vnDate(end)}`);
        }
        if (r.start.problem === 'missing') pushMissing('start', label, r.code);
        if (r.end.problem === 'missing') pushMissing('end', label, r.code);
        if (end && end < iso(TODAY)) pushMissing('expired', label, `${r.code} (${vnDate(end)})`);
        if (r.phone.phone) (phoneUse[r.phone.phone] = phoneUse[r.phone.phone] || []).push(`${label}/${r.code} – ${tenant.name}`);
        const months = start && end ? Math.max(1, Math.round((new Date(end) - new Date(start)) / (30.44 * 86400000))) : null;
        const contract = {
          id: 'c_' + cid++, code: `HD-${b.key}-${r.code}`, room_id: room.id, tenant_id: tenant.id, owner_id: 1,
          start_date: start, end_date: end, duration_months: months,
          rent: r.rent || 0, deposit: r.deposit || 0, payment_day: r.payment_day || building.payment_day || 5,
          num_tenants: r.persons || 1, status: 'active', imported: true,
        };
        out.contracts.push(contract);
        room.current_contract_id = contract.id;

        for (let i = 0; i < (r.vehCount || 0); i++) {
          out.vehicles.push({
            id: 'v_' + vid++, tenant_id: tenant.id, contract_id: contract.id,
            vehicle_type: /oto|o to|car/.test(norm(r.vehType)) ? 'car' : 'motorbike',
            plate_number: '', brand: '', color: '', monthly_fee: r.vehFee || 0, active_from: start, imported: true,
          });
        }

        if (r.reading && r.invoice) {
          out.utility_readings.push({ id: 'ur_' + room.id, room_id: room.id, month: r.invoice.month, year: r.invoice.year, ...r.reading });
        }
        if (r.invoice) {
          const inv = r.invoice;
          const paid = inv.paid === null || inv.paid === undefined ? 0 : Math.max(0, inv.paid);
          out.invoices.push({
            id: 'inv_' + room.id, code: `INV${inv.year}${pad(inv.month)}-${b.key}-${r.code}`, type: 'monthly',
            contract_id: contract.id, room_id: room.id, tenant_id: tenant.id, building_id: building.id,
            month: inv.month, year: inv.year,
            elec_used: inv.elec_used, elec_price: inv.elec_price ?? null, num_persons: r.reading?.num_persons ?? r.persons, // số người của THÁNG (sheet doanh thu) ưu tiên hơn số người trên HĐ water_unit: inv.water_unit ?? null,
            vehicle_count: inv.vehicle_count || 0, vehicle_unit: inv.vehicle_unit ?? null, service_unit: inv.service_unit ?? null,
            subtotal_rent: inv.rent, subtotal_elec: inv.elec, subtotal_water: inv.water,
            subtotal_service: inv.service, subtotal_vehicle: inv.vehicle, subtotal_other: inv.other, other_note: inv.other_note, discount: 0,
            total: inv.total, paid,
            status: paid >= inv.total && inv.total > 0 ? 'paid' : paid > 0 ? 'partial' : 'draft', // chưa thu → Nháp: phải kiểm tra rồi mới gửi
            due_date: `${inv.year}-${pad(inv.month)}-${pad(contract.payment_day)}`, imported: true,
          });
        }
      });
    });

    // Cảnh báo gộp theo toà (tránh lặp lại từng dòng)
    Object.entries(missing.name).forEach(([b, codes]) =>
      report.add('warning', b, codes.length + ' phòng', 'tên khách', 'Thiếu tên khách thuê (trống / "x" / trùng mã phòng) — đã đặt tên tạm "Khách phòng …"', codes.join(', ')));
    Object.entries(missing.phone).forEach(([b, codes]) =>
      report.add('warning', b, codes.length + ' phòng', 'SĐT', 'Thiếu hoặc sai số điện thoại khách', codes.join(', ')));
    Object.entries(missing.start).forEach(([b, codes]) =>
      report.add('warning', b, codes.length + ' phòng', 'ngày bắt đầu', 'Thiếu ngày bắt đầu hợp đồng', codes.join(', ')));
    Object.entries(missing.end).forEach(([b, codes]) =>
      report.add('warning', b, codes.length + ' phòng', 'ngày kết thúc', 'Thiếu ngày kết thúc hợp đồng', codes.join(', ')));
    Object.entries(missing.expired).forEach(([b, codes]) =>
      report.add('warning', b, codes.length + ' phòng', 'thời hạn HĐ', 'Hợp đồng đã hết hạn nhưng phòng vẫn đang thu tiền — cần gia hạn / ký lại (hiển thị "Quá hạn" ở trang Hợp đồng)', codes.join(', ')));
    Object.entries(phoneUse).filter(([, list]) => list.length > 1).forEach(([phone, list]) =>
      report.add('warning', 'Nhiều toà', list.length + ' phòng', 'SĐT', 'Cùng một số điện thoại cho nhiều khách khác nhau — có thể copy nhầm', `${phone}: ${list.join('; ')}`));
    const noCccd = out.tenants.filter(t => !t.cccd).length;
    if (noCccd) report.add('warning', 'Tất cả', noCccd + ' khách', 'CCCD', 'Không có số CCCD — cần bổ sung để khai tạm trú');
    if (out.vehicles.length) report.add('warning', 'Tất cả', out.vehicles.length + ' xe', 'biển số', 'File Excel chỉ có SỐ LƯỢNG xe, không có biển số / loại xe — đã tạo xe với biển số trống');
    report.add('info', 'Tất cả', '', 'tạm trú', 'Excel không có dữ liệu khai tạm trú — không tạo bản ghi tạm trú');
    report.add('info', 'Tất cả', '', 'diện tích', 'Excel không có diện tích phòng — để trống');

    const order = { error: 0, warning: 1, info: 2 };
    report.items.sort((a, b) => order[a.level] - order[b.level] || a.building.localeCompare(b.building, 'vi'));

    const periods = [...new Set(out.buildings.map(b => b.data_period).filter(Boolean))];
    return {
      ...out,
      report: {
        generated_at: new Date().toISOString(),
        exported_at: raw?.exported_at || null,
        source: raw?.source || '',
        files: (raw?.files || []).map(f => ({ file: f.file, modified: f.modified })),
        periods,
        counts: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.length])),
        by_level: report.items.reduce((m, x) => (m[x.level] = (m[x.level] || 0) + 1, m), {}),
        items: report.items,
      },
    };
  }

  // Tăng VERSION khi đổi logic nhập → MockDB tự nạp lại dữ liệu (xem dataSource() trong mock-db.js)
  // 2: thêm bank_info (tài khoản nhận tiền) cho toà nhà
  // 3: đọc mẫu PHIẾU THU / BIÊN LAI (building.receipt), tách phí gửi xe (subtotal_vehicle) khỏi phí dịch vụ
  // 4: phòng gộp "103+104+105" không tạo hợp đồng và hoá đơn lẻ cho từng phòng
  global.MasterImport = { VERSION: 4, build, _test: { parseDate, parsePhone, cleanName, guessFloor } };
})(window);
