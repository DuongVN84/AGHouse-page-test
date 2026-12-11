/* ============================================================
   AG^House.vn — Lõi phân tích kinh doanh (window.BI). Chỉ tính toán, không đụng giao diện hay kho dữ liệu.
   Đầu vào: GET /analytics/data. Mọi con số trên các trang Phân tích, báo cáo và câu trả lời của trợ lý đều lấy từ đây.

   Quy ước:
   - Đơn vị đếm là căn-tháng: mỗi căn trong mỗi tháng toà có hoá đơn. Căn được coi là có khách khi có hoá đơn tiền phòng của tháng đó.
   - Toà chưa có hoá đơn của tháng thì KHÔNG tính là trống, mà là chưa có dữ liệu (độ phủ < 100%).
   - So sánh hai kỳ chỉ dùng các toà có đủ dữ liệu ở cả hai kỳ.
   - Thiếu chi phí bắt buộc → chỉ số lợi nhuận trả null kèm lý do, không coi chi phí thiếu là 0.
   - Tiền cọc không phải doanh thu. Doanh thu theo hoá đơn khác với tiền đã thu.
   ============================================================ */
(function (global) {
  'use strict';
  const num = (v) => Number(v) || 0, sum = (l, f = (x) => x) => l.reduce((s, x) => s + num(f(x)), 0), div = (a, b) => b > 0 && a !== null ? a / b : null, pct = (a, b) => { const r = div(a, b); return r === null ? null : r * 100; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), avg = (l) => l.length ? sum(l) / l.length : null, uniq = (l) => [...new Set(l)];
  const median = (l) => { const s = l.slice().sort((a, b) => a - b), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : null; };
  const addM = (k, n) => { const [y, m] = k.split('-').map(Number), t = y * 12 + m - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };
  const diffM = (a, b) => { const f = (k) => { const [y, m] = k.split('-').map(Number); return y * 12 + m; }; return f(b) - f(a); };
  const range = (a, b) => { const out = []; for (let k = a; k <= b && out.length < 240; k = addM(k, 1)) out.push(k); return out; };
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5), lastDay = (k) => { const [y, m] = k.split('-').map(Number); return `${k}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`; };
  const plusDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);

  /* ---------- Cấu hình (trang Dữ liệu và mục tiêu) ----------
     Mục tiêu lấp đầy 90%, ngưỡng 85%, 30 ngày, giảm 10% và trọng số điểm là yêu cầu của chủ doanh nghiệp.
     Các mục tiêu còn lại là mức khởi tạo nội bộ để chấm điểm, KHÔNG phải chuẩn ngành. */
  const DEFAULTS = {
    company: { brand: 'An Gia House', market: 'TP. Hồ Chí Minh', target_units: 500, cash: null, tax_rate: null },
    targets: { OCC: [90, 85], ECO_OCC: [90, 80], COLLECT: [98, 85], GROWTH3: [2, -10], VAC_DAYS: [30, 60], NOI_MARGIN: [25, 5], OER: [75, 95], ROI: [20, 0], RETENTION: [85, 60] },
    by_building: {},
    weights: { revenue: 25, occupancy: 20, profit: 25, cost: 15, invest: 10, customer: 5 }, min_complete: 60,
    alerts: { occ_min: 85, vacant_days: 30, revenue_drop: 10, budget_over: 5, loss_months: 2, overdue_days: 15, lease_end_days: 180, contract_end_days: 60, index_low: 85, index_high: 115, roi_min: 15 },
    required_costs: ['rent', 'elec', 'water', 'labor'],
    raise_cap: 5, elasticity: -0.5,
  };
  const merge = (c = {}) => Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, c[k] === undefined ? v : Array.isArray(v) || typeof v !== 'object' ? c[k] : { ...v, ...c[k] }]));
  const CAT = { // loại chi → [tên, cố định/biến đổi, trực tiếp/gián tiếp, nhóm]
    rent: ['Thuê mặt bằng', 'Cố định', 'Trực tiếp', 'op'], elec: ['Điện', 'Biến đổi', 'Trực tiếp', 'op'], water: ['Nước', 'Biến đổi', 'Trực tiếp', 'op'], supplies: ['Vật tư tiêu hao', 'Biến đổi', 'Trực tiếp', 'op'],
    repair: ['Bảo trì sửa chữa', 'Biến đổi', 'Trực tiếp', 'op'], labor: ['Nhân công', 'Cố định', 'Gián tiếp', 'op'], other: ['Khác', 'Cố định', 'Gián tiếp', 'op'], marketing: ['Marketing', 'Cố định', 'Gián tiếp', 'op'],
    unusual: ['Bất thường', 'Biến đổi', 'Gián tiếp', 'unusual'], interest: ['Lãi vay', 'Cố định', 'Gián tiếp', 'finance'], tax: ['Thuế, lệ phí', 'Biến đổi', 'Gián tiếp', 'tax'], capex: ['Đầu tư tài sản', 'Cố định', 'Trực tiếp', 'capex'] };
  const GROSS = ['rent', 'elec', 'water', 'supplies', 'repair'], FIXED = ['rent', 'labor', 'other', 'marketing'], OP = Object.keys(CAT).filter(c => CAT[c][3] === 'op');

  // Khoản vay trả gốc đều, lãi theo dư nợ giảm dần → [gốc, lãi] của tháng k
  function loanAt(p, k) {
    if (!p?.loan || !p.loan_months || !p.loan_start) return [0, 0];
    const i = diffM(p.loan_start.slice(0, 7), k) - 1, g = p.loan / p.loan_months;
    return i < 0 || i >= p.loan_months ? [0, 0] : [g, (p.loan - g * i) * num(p.loan_rate) / 1200];
  }

  /* ---------- Chuẩn bị: một ô dữ liệu cho mỗi toà × tháng ---------- */
  function prepare(D) {
    const rec = (k) => D.records.filter(r => r.kind === k), cfg = merge(rec('config')[0]?.data), prof = new Map(rec('profile').map(r => [r.building_id, r.data]));
    const units = new Map(D.buildings.map(b => [b.id, []])); D.units.forEach(u => units.get(u.building_id)?.push(u));
    const unit = new Map(D.units.map(u => [u.id, u])), cells = new Map(), at = (b, k) => { const id = b + '|' + k; if (!cells.has(id)) cells.set(id, { b, k, inv: [], exp: {}, income: {}, kwh: 0 }); return cells.get(id); };
    D.invoices.forEach(i => at(i.building_id, i.key).inv.push(i)); D.readings.forEach(r => { at(r.building_id, r.key).kwh += r.kwh; });
    D.entries.forEach(e => { const c = at(e.building_id, e.key), t = e.type === 'expense' ? c.exp : c.income; t[e.category] = num(t[e.category]) + e.amount; });
    const cell = (b, k) => {
      const c = at(b, k); if (c.ready) return c; c.ready = true;
      const us = units.get(b) || [], p = prof.get(b); c.has = c.inv.some(i => i.rent > 0); c.occ = new Map(); c.avail = c.has ? us.length : 0;
      c.inv.forEach(i => { if (i.rent > 0) i.units.forEach(u => { if (unit.has(u)) c.occ.set(u, num(c.occ.get(u)) + i.rent / i.units.length); }); });
      ['rent', 'elec', 'water', 'service', 'vehicle', 'other', 'discount', 'total', 'paid'].forEach(f => { c['i_' + f] = sum(c.inv, i => i[f]); });
      c.vacLoss = c.has ? sum(us.filter(u => !c.occ.has(u.id)), u => u.base_price) : 0; c.gpr = c.i_rent + c.vacLoss;
      c.area = us.length && us.every(u => u.area) ? sum(us, u => u.area) : num(p?.area_total) || null;
      // Tiền thuê toà chưa ghi sổ → lấy theo hồ sơ toà nhà, vì nghĩa vụ trả vẫn phát sinh
      c.accrued = !c.exp.rent && p?.model !== 'own' && num(p?.lease_rent) > 0 && (!p.lease_start || p.lease_start.slice(0, 7) <= k) && (!p.lease_end || p.lease_end.slice(0, 7) >= k) ? p.lease_rent : 0;
      [c.principal, c.loanInterest] = loanAt(p, k);
      const age = p?.open_date ? diffM(p.open_date.slice(0, 7), k) : 0; c.dep = p?.capex && p.dep_months && age >= 0 && age < p.dep_months ? p.capex / p.dep_months : 0;
      return c;
    };
    const ids = D.buildings.map(b => b.id), keys = uniq(D.invoices.map(i => i.key)).sort(), name = (b) => D.buildings.find(x => x.id === b)?.name || 'Khoản chung';
    const coverage = (k, bs = ids) => { const t = sum(bs, b => units.get(b).length); return t ? sum(bs.filter(b => cell(b, k).has), b => units.get(b).length) / t : 0; };
    const full = keys.filter(k => coverage(k) > .999), latest = full[full.length - 1] || keys[keys.length - 1] || D.today.slice(0, 7);
    return { D, cfg, prof, units, unit, cell, ids, keys, name, coverage, latest, rec };
  }

  /* ---------- Cộng số liệu cho nhóm toà và nhóm tháng ---------- */
  function facts(P, bids, keys) {
    const f = { bids, keys, cells: 0, want: 0, avail: 0, occ: 0, exp: {}, inc: {}, shared: 0, accrued: 0, dep: 0, principal: 0, loanInterest: 0, kwh: 0, area: 0, areaOk: true, gaps: {}, orphan: [], noInv: [], gpr: 0, vacLoss: 0 };
    const F = ['rent', 'elec', 'water', 'service', 'vehicle', 'other', 'discount', 'total', 'paid']; F.forEach(k => { f[k] = 0; });
    const addTo = (o, c, v) => { if (v) o[c] = num(o[c]) + v; }, size = (bs) => sum(bs, b => P.units.get(b).length);
    keys.forEach(k => {
      // Chi chung chia theo số căn của các toà có hoạt động trong tháng
      const sh = P.cell('', k), on = P.ids.filter(b => P.cell(b, k).has), base = on.length ? on : P.ids, all = size(base), share = all ? size(bids.filter(b => base.includes(b))) / all : 0;
      Object.entries(sh.exp).forEach(([c, v]) => { addTo(f.exp, c, v * share); f.shared += v * share; }); Object.entries(sh.income).forEach(([c, v]) => addTo(f.inc, c, v * share));
      bids.forEach(b => {
        const c = P.cell(b, k); f.want++; Object.entries(c.exp).forEach(([x, v]) => addTo(f.exp, x, v)); Object.entries(c.income).forEach(([x, v]) => addTo(f.inc, x, v));
        if (!c.has) { if (k <= P.D.today.slice(0, 7)) f.noInv.push([b, k]); if (Object.keys(c.exp).length) f.orphan.push([b, k]); return; }
        f.cells++; f.avail += c.avail; f.occ += c.occ.size; F.forEach(x => { f[x] += c['i_' + x]; }); f.kwh += c.kwh; f.gpr += c.gpr; f.vacLoss += c.vacLoss; if (c.area) f.area += c.area; else f.areaOk = false;
        addTo(f.exp, 'rent', c.accrued); f.accrued += c.accrued; f.dep += c.dep; f.principal += c.principal; f.loanInterest += c.exp.interest || sh.exp.interest ? 0 : c.loanInterest;
        P.cfg.required_costs.forEach(r => { if (!(c.exp[r] > 0 || sh.exp[r] > 0 || (r === 'rent' && (c.accrued || P.prof.get(b)?.model === 'own')))) (f.gaps[r] = f.gaps[r] || []).push([b, k]); });
      });
    });
    f.interest = num(f.exp.interest) + f.loanInterest; f.opex = sum(OP, c => f.exp[c]); f.ancillary = f.service + f.vehicle + f.other + num(f.inc.service); f.revenue = f.total + num(f.inc.service);
    f.otherIncome = num(f.inc.sale) + num(f.inc.deposit) + num(f.inc.other); f.cov = f.want ? f.cells / f.want : 0;
    f.costOk = f.cells > 0 && !Object.keys(f.gaps).length && !f.orphan.length;
    f.why = !f.cells ? 'Chưa có hoá đơn trong kỳ' : f.orphan.length ? `${uniq(f.orphan.map(x => P.name(x[0]))).slice(0, 3).join(', ')} có phiếu chi nhưng chưa có hoá đơn trong kỳ`
      : Object.keys(f.gaps).length ? `Thiếu chi phí: ${Object.keys(f.gaps).map(c => `${CAT[c][0].toLowerCase()} (${uniq(f.gaps[c].map(x => x[0])).length} toà)`).join(', ')}` : '';
    if (f.costOk) {
      f.gross = f.revenue - sum(GROSS, c => f.exp[c]); f.noi = f.gross - num(f.exp.labor) - num(f.exp.other); f.ebitda = f.noi - num(f.exp.marketing) - num(f.exp.unusual) + f.otherIncome; f.ebit = f.ebitda - f.dep;
      f.tax = num(f.exp.tax) || (P.cfg.company.tax_rate ? f.revenue * P.cfg.company.tax_rate / 100 : 0); f.net = f.ebit - f.interest - f.tax;
      f.ocf = f.paid + num(f.inc.service) + f.otherIncome - f.opex - num(f.exp.unusual) - f.tax; f.fcf = f.ocf - num(f.exp.capex); f.fixed = sum(FIXED, c => f.exp[c]); f.variable = f.opex - f.fixed;
      f.notes = [f.accrued && 'Tiền thuê toà chưa ghi sổ được lấy theo hồ sơ toà nhà', !f.dep && 'Chưa trừ khấu hao (chưa nhập vốn đầu tư và số tháng khấu hao)', !f.tax && 'Chưa trừ thuế (chưa có phiếu thuế và chưa đặt thuế suất)'].filter(Boolean);
    }
    return f;
  }
  // So sánh hai kỳ trên cùng danh mục toà. g(f) lấy giá trị; trả { a, b, pct, bids }
  function compare(P, bids, A, B, g) {
    const same = bids.filter(b => [...A, ...B].every(k => P.cell(b, k).has)); if (!same.length) return { a: null, b: null, pct: null, bids: same };
    const a = g(facts(P, same, A)), b = g(facts(P, same, B)); return { a, b, pct: a === null || b === null || !(Math.abs(a) > 0) ? null : (b - a) / Math.abs(a) * 100, bids: same };
  }
  // Kỳ báo cáo: month | quarter | ytd | ttm | year, kết thúc ở tháng end
  function period(type, end) {
    const y = end.slice(0, 4), m = +end.slice(5), q = Math.ceil(m / 3);
    if (type === 'quarter') { const a = `${y}-${String(q * 3 - 2).padStart(2, '0')}`; return { type, keys: range(a, addM(a, 2)), prev: range(addM(a, -3), addM(a, -1)), yoy: range(addM(a, -12), addM(a, -10)), label: `Quý ${q}/${y}`, vs: 'quý trước' }; }
    if (type === 'year' || type === 'ytd') { const ks = range(y + '-01', type === 'year' ? y + '-12' : end), p = ks.map(k => addM(k, -12)); return { type, keys: ks, prev: p, yoy: p, label: type === 'year' ? `Năm ${y}` : `Luỹ kế tháng 1–${m}/${y}`, vs: type === 'year' ? 'năm trước' : 'cùng kỳ năm trước' }; }
    if (type === 'ttm') { const ks = range(addM(end, -11), end), p = ks.map(k => addM(k, -12)); return { type, keys: ks, prev: p, yoy: p, label: `12 tháng đến ${mk1(end)}`, vs: '12 tháng trước đó' }; }
    return { type: 'month', keys: [end], prev: [addM(end, -1)], yoy: [addM(end, -12)], label: `Tháng ${mk1(end)}`, vs: 'tháng trước' };
  }

  /* ---------- Trạng thái hiện tại ---------- */
  function vacancies(P, bids) { // căn đang trống, trống từ khi nào
    return P.D.units.filter(u => bids.includes(u.building_id) && u.status === 'vacant').map(u => {
      const ends = P.D.contracts.filter(c => c.status === 'ended' && c.end && c.units.includes(u.id)).map(c => c.end), inv = P.D.invoices.filter(i => i.rent > 0 && i.units.includes(u.id)).map(i => lastDay(i.key));
      const since = ends.concat(inv).filter(d => d <= P.D.today).sort().pop() || null; return { ...u, since, days: since ? days(since, P.D.today) : null };
    }).sort((a, b) => (b.days ?? -1) - (a.days ?? -1));
  }
  function spells(P, bids) { // các đợt trống đã có khách mới, suy từ tháng không có hoá đơn (chính xác theo tháng)
    const out = [];
    bids.forEach(b => { const ks = P.keys.filter(k => P.cell(b, k).has); P.units.get(b).forEach(u => { let run = 0, seen = false; ks.forEach(k => { if (P.cell(b, k).occ.has(u.id)) { if (seen && run) out.push({ unit: u.id, months: run }); run = 0; seen = true; } else run++; }); }); });
    return out;
  }
  const receivables = (P, bids, until = '9999') => P.D.invoices.filter(i => bids.includes(i.building_id) && i.key <= until && i.total - i.paid > 0).map(i => ({ ...i, owe: i.total - i.paid, late: i.due ? days(i.due, P.D.today) : 0 }));
  const activeCon = (P, bids) => P.D.contracts.filter(c => c.status === 'active' && bids.includes(c.building_id));
  function stay(P, bids) { const l = P.D.contracts.filter(c => bids.includes(c.building_id) && c.start && c.start <= P.D.today).map(c => days(c.start, c.status === 'ended' ? c.end || c.start : P.D.today) / 30.44).filter(x => x > 0); return { n: l.length, avg: avg(l), med: median(l) }; }
  function retention(P, bids, end, n = 6) { // khách có hoá đơn n tháng trước, nay còn bao nhiêu
    const a = addM(end, -n), same = bids.filter(b => P.cell(b, a).has && P.cell(b, end).has); if (!same.length) return null;
    const who = (k) => new Set(same.flatMap(b => P.cell(b, k).inv.filter(i => i.rent > 0).map(i => i.tenant))), A = who(a), B = who(end), kept = [...A].filter(t => B.has(t)).length; return { start: A.size, stay: kept, pct: pct(kept, A.size), bids: same };
  }
  function cohort(P, bids) { // nhóm khách có mặt ở tháng đầu tiên đủ dữ liệu, theo dõi qua từng tháng
    const ok = P.keys.filter(k => P.coverage(k, bids) > .999), a = ok[0]; if (!a) return null; const who = (k) => new Set(bids.flatMap(b => P.cell(b, k).inv.filter(i => i.rent > 0).map(i => i.tenant))), base = who(a);
    return { start: a, n: base.size, pts: ok.map(k => { const s = who(k); return { key: k, v: pct([...base].filter(t => s.has(t)).length, base.size) }; }) };
  }
  function invested(P, bids) { const ps = bids.map(b => P.prof.get(b)); return { miss: bids.filter((b, i) => !(ps[i]?.capex > 0)), noEq: bids.filter((b, i) => !(ps[i]?.equity > 0)), capex: sum(ps, p => p?.capex), equity: sum(ps, p => p?.equity), loan: sum(ps, p => p?.loan) }; }
  function market(P, keys, bids) {
    const l = P.rec('marketing').filter(r => keys.includes(r.data.period) && (!bids || bids.length === P.ids.length || bids.includes(r.building_id))).map(r => r.data), by = uniq(l.map(r => r.channel)).map(c => { const x = l.filter(r => r.channel === c); return { channel: c, cost: sum(x, r => r.cost), leads: sum(x, r => r.leads), signed: sum(x, r => r.signed), revenue: x.some(r => r.revenue != null) ? sum(x, r => r.revenue) : null }; });
    return { n: l.length, cost: sum(l, r => r.cost), leads: sum(l, r => r.leads), signed: sum(l, r => r.signed), revenue: l.some(r => r.revenue != null) ? sum(l, r => r.revenue) : null, by };
  }

  /* ---------- Từ điển KPI: định nghĩa và cách tính nằm chung một chỗ ----------
     [mã, nhóm, tên, tiếng Anh, đơn vị, chiều tốt, công thức, mục đích, nguồn (bảng.trường), phụ trách, khi thiếu dữ liệu, khi lệch mục tiêu, hàm tính]
     Hàm nhận x = { P, bids, keys, end, f, per } và trả số, null, hoặc [null, 'lý do'] */
  const GROUPS = { revenue: 'Doanh thu', occupancy: 'Công suất khai thác', cost: 'Chi phí vận hành', profit: 'Lợi nhuận và dòng tiền', invest: 'Hiệu quả đầu tư', customer: 'Khách hàng và marketing' };
  const inv$ = 'invoices.subtotal_*, total', led = 'finance_entries.category, amount, period', con = 'contracts.start_date, end_date, status', prf = 'bi_records (profile)', mk = 'bi_records (marketing)', noCost = 'Không tính, nêu loại chi phí còn thiếu', noData = 'Không tính, hiện lý do';
  const cst = (g) => (x) => x.f.costOk ? g(x.f, x) : [null, x.f.why], live = (x) => x.keys.filter(k => x.bids.some(b => x.P.cell(b, k).has)).length || 1, yr = (x) => 12 / live(x);
  const capital = (g) => (x) => { if (!x.f.costOk) return [null, x.f.why]; const i = invested(x.P, x.bids); return i.miss.length ? [null, `Chưa nhập vốn đầu tư của ${i.miss.length} toà`] : g(x.f, i, x); };
  const mkt = (g) => (x) => { const m = market(x.P, x.keys, x.bids); return m.n ? g(m, x) : [null, 'Chưa nhập số liệu marketing của kỳ này']; };
  const grow = (A, B, what) => (x) => { const c = compare(x.P, x.bids, A(x), B(x), f => f.revenue); return c.pct === null ? [null, `Chưa có dữ liệu ${what}`] : c.pct; };
  const survey = (k) => (x) => { const l = x.P.rec('survey').filter(r => x.keys.includes(r.data.period) && (r.building_id ? x.bids.includes(r.building_id) : x.bids.length === x.P.ids.length) && r.data[k] != null).map(r => r.data), n = sum(l, r => r.answers); return n ? sum(l, r => r[k] * r.answers) / n : [null, 'Chưa nhập kết quả khảo sát của kỳ này']; };
  const ratio = (c, vi, en, cats) => [c, 'cost', vi, en, '%', -1, `${cats.map(k => CAT[k][0]).join(' + ')} / doanh thu`, 'Tìm khoản chi nặng', led, 'Vận hành', 'Không tính khi kỳ chưa có phiếu loại này', 'So giữa các toà', x => { const v = sum(cats, k => x.f.exp[k]); return v && x.f.cells && !x.f.orphan.length && !cats.some(k => x.f.gaps[k]) ? pct(v, x.f.revenue) : [null, 'Chưa ghi đủ loại chi này']; }];
  const profit = (c, vi, en, k, formula) => [[c, 'profit', vi, en, '₫', 1, formula, 'Khả năng sinh lời', led + '; ' + inv$, 'Tài chính', noCost, 'Xem bảng kết quả kinh doanh', cst(f => f[k])],
    [c + '_MARGIN', 'profit', 'Biên ' + (/^[A-Z]+$/.test(vi) ? vi : vi.toLowerCase()), en + ' Margin', '%', 1, `${vi} / doanh thu`, 'So các toà khác quy mô', led + '; ' + inv$, 'Tài chính', noCost, 'Xem tỷ lệ từng loại chi', cst(f => pct(f[k], f.revenue))]];
  const K = [
    ['REV', 'revenue', 'Tổng doanh thu', 'Total Revenue', '₫', 1, 'Tổng hoá đơn của kỳ + dịch vụ thu ngoài hoá đơn', 'Quy mô kinh doanh', inv$, 'Kế toán', 'Chỉ cộng toà đã có hoá đơn, hiện độ phủ', 'Xem tách giá, lấp đầy, cơ cấu', x => x.f.cells ? x.f.revenue : null],
    ['RENT', 'revenue', 'Doanh thu cho thuê', 'Rental Revenue', '₫', 1, 'Tổng tiền phòng trên hoá đơn', 'Nguồn thu chính', 'invoices.subtotal_rent', 'Kế toán', noData, 'Xem tách giá, lấp đầy, cơ cấu', x => x.f.cells ? x.f.rent : null],
    ['ANC', 'revenue', 'Doanh thu dịch vụ bổ sung', 'Ancillary Revenue', '₫', 1, 'Phí dịch vụ + gửi xe + khoản khác + dịch vụ thêm', 'Nguồn thu ngoài tiền phòng', 'invoices.subtotal_service, subtotal_vehicle, subtotal_other', 'Vận hành', noData, 'So mức phí giữa các toà', x => x.f.cells ? x.f.ancillary : null],
    ['UTIL', 'revenue', 'Tiền điện nước thu của khách', 'Utility Recoveries', '₫', 0, 'Tiền điện + tiền nước trên hoá đơn', 'Khoản thu hộ, so với tiền điện nước phải trả', 'invoices.subtotal_elec, subtotal_water', 'Kế toán', noData, 'Đối chiếu với tiền trả nhà cung cấp', x => x.f.cells ? x.f.elec + x.f.water : null],
    ['GROWTH', 'revenue', 'Tăng trưởng so với kỳ trước', 'Revenue Growth (MoM, QoQ)', '%', 1, '(Kỳ này − kỳ trước) / kỳ trước, chỉ các toà đủ dữ liệu hai kỳ', 'Tốc độ tăng trưởng', inv$, 'Ban giám đốc', 'Bỏ toà thiếu dữ liệu một trong hai kỳ', 'Chạy phân tích nguyên nhân', grow(x => x.per.prev, x => x.per.keys, 'kỳ trước')],
    ['YOY', 'revenue', 'Tăng trưởng so với cùng kỳ năm trước', 'YoY Growth', '%', 1, '(Kỳ này − cùng kỳ năm trước) / cùng kỳ năm trước', 'Loại ảnh hưởng mùa vụ', inv$, 'Ban giám đốc', noData, 'Chạy phân tích nguyên nhân', grow(x => x.per.yoy, x => x.per.keys, 'cùng kỳ năm trước')],
    ['GROWTH3', 'revenue', 'Tăng trưởng 3 tháng', '3-month Growth', '%', 1, 'Doanh thu 3 tháng gần nhất so với 3 tháng liền trước', 'Xu hướng ít nhiễu, dùng để chấm điểm', inv$, 'Ban giám đốc', noData, 'Chạy phân tích nguyên nhân', grow(x => range(addM(x.end, -5), addM(x.end, -3)), x => range(addM(x.end, -2), x.end), '6 tháng liên tiếp')],
    ['YTD', 'revenue', 'Doanh thu luỹ kế từ đầu năm', 'YTD Revenue', '₫', 1, 'Cộng doanh thu từ tháng 1 đến tháng báo cáo', 'Theo dõi tiến độ năm', inv$, 'Kế toán', 'Chỉ cộng tháng đã có hoá đơn', 'So với ngân sách', x => facts(x.P, x.bids, range(x.end.slice(0, 4) + '-01', x.end)).revenue || null],
    ['TTM', 'revenue', 'Doanh thu 12 tháng gần nhất', 'TTM Revenue', '₫', 1, 'Cộng 12 tháng đến tháng báo cáo', 'Quy mô năm không phụ thuộc mùa', inv$, 'Kế toán', 'Không tính khi thiếu tháng', 'So với 12 tháng trước đó', x => { const f = facts(x.P, x.bids, range(addM(x.end, -11), x.end)); return f.cov > .999 ? f.revenue : [null, `Mới có ${Math.round(f.cov * 100)}% dữ liệu của 12 tháng`]; }],
    ['MRR', 'revenue', 'Doanh thu định kỳ tháng', 'Monthly Recurring Revenue', '₫', 1, 'Tổng giá thuê các hợp đồng đang hiệu lực hôm nay', 'Nguồn thu định kỳ hằng tháng', 'contracts.rent, status', 'Kinh doanh', noData, 'Ký lại hợp đồng hết hạn, lấp phòng trống', x => sum(activeCon(x.P, x.bids), c => c.rent) || null],
    ['ARR', 'revenue', 'Doanh thu định kỳ quy năm', 'Annual Recurring Revenue', '₫', 1, 'MRR × 12', 'Quy mô năm nếu giữ nguyên hiện trạng', 'contracts.rent, status', 'Kinh doanh', noData, 'Như MRR', x => sum(activeCon(x.P, x.bids), c => c.rent) * 12 || null],
    ['AVG_RENT', 'revenue', 'Giá thuê bình quân', 'Average Rent', '₫', 1, 'Tiền phòng / số căn-tháng có khách', 'Mức giá thực tế', 'invoices.subtotal_rent', 'Kinh doanh', noData, 'So với căn tương đồng', x => div(x.f.rent, x.f.occ)],
    ['REVPAU', 'revenue', 'Doanh thu thuê trên căn sẵn có', 'RevPAU', '₫', 1, 'Tiền phòng / số căn-tháng sẵn có', 'Gộp cả giá và lấp đầy', 'invoices.subtotal_rent, rooms', 'Kinh doanh', noData, 'Cân giữa giá và lấp đầy', x => div(x.f.rent, x.f.avail)],
    ['REVPOU', 'revenue', 'Doanh thu thuê trên căn có khách', 'RevPOU', '₫', 1, 'Tiền phòng / số căn-tháng có khách. Bằng giá thuê bình quân vì tiền phòng thu theo tháng', 'Giá trị mỗi căn đang thuê', 'invoices.subtotal_rent', 'Kinh doanh', noData, 'So với căn tương đồng', x => div(x.f.rent, x.f.occ)],
    ['REV_M2', 'revenue', 'Doanh thu thuê trên m²', 'Revenue per Square Meter', '₫', 1, 'Tiền phòng / diện tích cho thuê', 'So căn khác diện tích', 'rooms.area hoặc bi_records (profile.area_total)', 'Kinh doanh', 'Không tính khi thiếu diện tích', 'Xem lại cách chia phòng', x => x.f.cells && x.f.areaOk ? div(x.f.rent, x.f.area) : [null, 'Chưa nhập diện tích']],
    ['LEAK', 'revenue', 'Doanh thu thất thoát', 'Revenue Leakage', '₫', -1, 'Giá niêm yết của căn trống + giảm trừ', 'Phần doanh thu đáng lẽ có', 'rooms.base_price, invoices.discount', 'Kinh doanh', noData, 'Lấp căn giá trị cao trước', x => x.f.cells ? x.f.vacLoss + x.f.discount : null],
    ['COLLECT', 'revenue', 'Tỷ lệ thu tiền', 'Rental Collection Rate', '%', 1, 'Đã thu / tổng hoá đơn của kỳ', 'Chất lượng thu tiền', 'invoices.paid, total', 'Kế toán', noData, 'Nhắc nợ theo tuổi nợ', x => pct(x.f.paid, x.f.total)],
    ['AR', 'revenue', 'Công nợ khách thuê', 'Outstanding Receivables', '₫', -1, 'Tổng (hoá đơn − đã thu) của các kỳ đến cuối kỳ báo cáo', 'Tiền còn phải thu', 'invoices.total, paid', 'Kế toán', noData, 'Nhắc nợ theo tuổi nợ', x => sum(receivables(x.P, x.bids, x.end), r => r.owe)],

    ['OCC', 'occupancy', 'Tỷ lệ lấp đầy', 'Occupancy Rate', '%', 1, 'Căn-tháng có khách / căn-tháng sẵn có', 'Mức sử dụng tài sản', 'invoices, rooms', 'Kinh doanh', 'Bỏ toà chưa có hoá đơn', 'Lấp căn trống, xem lại giá', x => pct(x.f.occ, x.f.avail)],
    ['ECO_OCC', 'occupancy', 'Lấp đầy theo giá trị', 'Economic Occupancy', '%', 1, 'Tiền phòng thực tế / (tiền phòng thực tế + giá niêm yết căn trống)', 'Căn đắt trống thì mất nhiều hơn', 'invoices.subtotal_rent, rooms.base_price', 'Kinh doanh', noData, 'Ưu tiên căn giá trị cao', x => pct(x.f.rent, x.f.gpr)],
    ['VAC', 'occupancy', 'Tỷ lệ phòng trống', 'Vacancy Rate', '%', -1, '100% − tỷ lệ lấp đầy', 'Mức lãng phí công suất', 'invoices, rooms', 'Kinh doanh', noData, 'Như tỷ lệ lấp đầy', x => x.f.avail ? 100 - pct(x.f.occ, x.f.avail) : null],
    ['VAC_DAYS', 'occupancy', 'Số ngày trống bình quân', 'Average Vacancy Days', 'ngày', -1, 'Trung bình số ngày trống của các căn đang trống hôm nay', 'Tốc độ lấp phòng', con, 'Kinh doanh', 'Bỏ căn không rõ ngày trống. Không có căn trống thì bằng 0', 'Ưu đãi có điều kiện, đổi kênh đăng', x => { const v = vacancies(x.P, x.bids), k = v.filter(u => u.days !== null); return !v.length ? 0 : k.length ? avg(k.map(u => u.days)) : [null, 'Chưa rõ căn trống từ ngày nào']; }],
    ['ALOS', 'occupancy', 'Thời gian thuê bình quân', 'Average Length of Stay', 'tháng', 1, 'Trung bình (ngày kết thúc hoặc hôm nay − ngày bắt đầu)', 'Độ gắn bó', con, 'Kinh doanh', 'Bỏ hợp đồng thiếu ngày bắt đầu', 'Ưu đãi gia hạn sớm', x => stay(x.P, x.bids).avg],
    ['TURN', 'occupancy', 'Tỷ lệ khách rời đi', 'Tenant Turnover', '%', -1, 'Hợp đồng kết thúc trong kỳ / căn có khách bình quân tháng', 'Mức xáo trộn', con, 'Kinh doanh', noData, 'Hỏi lý do khi khách rời đi', x => pct(x.P.D.contracts.filter(c => c.status === 'ended' && x.bids.includes(c.building_id) && c.end && x.keys.includes(c.end.slice(0, 7))).length, x.f.occ / live(x))],
    ['RENEW', 'occupancy', 'Tỷ lệ gia hạn hợp đồng', 'Lease Renewal Rate', '%', 1, 'Hợp đồng được gia hạn / hợp đồng đến hạn', 'Khả năng giữ khách', con, 'Kinh doanh', 'Gia hạn đang ghi đè ngày kết thúc nên không có lịch sử. Dùng Tỷ lệ giữ khách thay thế', 'Gọi khách trước hạn 60 ngày', () => [null, 'Chưa lưu lịch sử gia hạn, xem Tỷ lệ giữ khách']],
    ['LEASE_TIME', 'occupancy', 'Thời gian tìm khách mới', 'Average Time to Lease', 'ngày', -1, 'Số tháng không có hoá đơn giữa hai đợt thuê × 30', 'Tốc độ lấp lại', 'invoices.month, year', 'Kinh doanh', 'Ước lượng theo tháng', 'Đăng tin trước khi khách cũ đi', x => { const s = spells(x.P, x.bids); return s.length ? avg(s.map(v => v.months * 30)) : [null, 'Chưa có căn nào trống rồi có khách lại']; }],
    ['BE_OCC', 'occupancy', 'Lấp đầy hoà vốn', 'Break-even Occupancy', '%', -1, 'Chi phí cố định / [(doanh thu − chi phí biến đổi) mỗi căn có khách × căn sẵn có]', 'Mức lấp đầy tối thiểu để không lỗ', led, 'Tài chính', noCost, 'Đàm phán giá thuê toà, giảm chi phí cố định', cst(f => { const m = div(f.revenue - f.variable, f.occ); return m > 0 ? pct(f.fixed, m * f.avail) : [null, 'Mỗi căn đang thuê không đủ bù chi phí biến đổi']; })],

    ['OPEX', 'cost', 'Chi phí vận hành đã ghi', 'Total Operating Expenses', '₫', -1, 'Phiếu chi vận hành của kỳ, gồm phần chi chung chia theo số căn', 'Quy mô chi phí', led, 'Kế toán', 'Hiện số đã ghi, có thể chưa đủ', 'Xem loại chi lớn nhất', x => x.f.opex || [null, 'Chưa có phiếu chi trong kỳ']],
    ['OER', 'cost', 'Tỷ lệ chi phí vận hành', 'Operating Expense Ratio', '%', -1, 'Chi phí vận hành / doanh thu', 'Hiệu quả chi phí', led, 'Tài chính', noCost, 'Xem loại chi tăng nhanh nhất', cst(f => pct(f.opex, f.revenue))],
    ['CPAU', 'cost', 'Chi phí trên căn sẵn có', 'Cost per Available Unit', '₫', -1, 'Chi phí vận hành / căn-tháng sẵn có', 'So các toà khác quy mô', led, 'Vận hành', noCost, 'So giữa các toà', cst(f => div(f.opex, f.avail))],
    ['CPOU', 'cost', 'Chi phí trên căn có khách', 'Cost per Occupied Unit', '₫', -1, 'Chi phí vận hành / căn-tháng có khách', 'Giá vốn mỗi căn', led, 'Vận hành', noCost, 'So giữa các toà', cst(f => div(f.opex, f.occ))],
    ratio('MAINT', 'Tỷ lệ chi phí bảo trì', 'Maintenance Cost Ratio', ['repair']), ratio('UTIL_R', 'Tỷ lệ chi phí điện nước', 'Utility Cost Ratio', ['elec', 'water']), ratio('LABOR_R', 'Tỷ lệ chi phí nhân sự', 'Labor Cost Ratio', ['labor']),
    ratio('MKT_R', 'Tỷ lệ chi phí marketing', 'Marketing Cost Ratio', ['marketing']), ratio('LEASE_R', 'Tỷ lệ chi phí thuê toà', 'Property Leasing Cost Ratio', ['rent']),
    ['BAD', 'cost', 'Tỷ lệ nợ khó thu', 'Bad Debt Ratio', '%', -1, 'Nợ quá hạn trên 90 ngày / doanh thu 12 tháng', 'Rủi ro mất tiền', 'invoices.due_date, paid', 'Kế toán', noData, 'Khấu trừ cọc, dừng hợp đồng', x => pct(sum(receivables(x.P, x.bids).filter(r => r.late > 90), r => r.owe), facts(x.P, x.bids, range(addM(x.end, -11), x.end)).revenue)],
    ['COST_G', 'cost', 'Tốc độ tăng chi phí', 'Cost Growth Rate', '%', -1, '(Chi phí kỳ này − kỳ trước) / kỳ trước', 'Phát hiện chi phí tăng', led, 'Tài chính', noCost, 'Xem loại chi tăng nhanh nhất', x => { const c = compare(x.P, x.bids, x.per.prev, x.per.keys, f => f.costOk ? f.opex : null); return c.pct === null ? [null, 'Chưa đủ chi phí hai kỳ liên tiếp'] : c.pct; }],

    ...profit('GP', 'Lợi nhuận gộp', 'Gross Profit', 'gross', 'Doanh thu − thuê toà − điện − nước − vật tư − bảo trì'), ...profit('NOI', 'NOI', 'Net Operating Income', 'noi', 'Lợi nhuận gộp − nhân công − chi khác'),
    ...profit('EBITDA', 'EBITDA', 'EBITDA', 'ebitda', 'NOI − marketing − bất thường + thu khác'), ...profit('NET', 'Lợi nhuận ròng', 'Net Profit', 'net', 'EBIT − lãi vay − thuế'),
    ['EBIT', 'profit', 'EBIT', 'EBIT', '₫', 1, 'EBITDA − khấu hao vốn đầu tư', 'Lợi nhuận trước lãi vay và thuế', led + '; ' + prf, 'Tài chính', noCost, 'Xem bảng kết quả kinh doanh', cst(f => f.ebit)],
    ['OCF', 'profit', 'Dòng tiền hoạt động', 'Operating Cash Flow', '₫', 1, 'Tiền đã thu trên hoá đơn của kỳ + thu khác − chi vận hành − thuế', 'Tiền thật, khác lợi nhuận', 'invoices.paid; ' + led, 'Tài chính', noCost, 'Đẩy nhanh thu tiền', cst(f => f.ocf)],
    ['FCF', 'profit', 'Dòng tiền tự do', 'Free Cash Flow', '₫', 1, 'Dòng tiền hoạt động − đầu tư tài sản', 'Tiền có thể rút hoặc tái đầu tư', led, 'Tài chính', noCost, 'Giãn đầu tư', cst(f => f.fcf)],
    ['BE_REV', 'profit', 'Doanh thu hoà vốn', 'Break-even Revenue', '₫', -1, 'Chi phí cố định / (1 − chi phí biến đổi / doanh thu)', 'Mức doanh thu tối thiểu', led, 'Tài chính', noCost, 'Giảm chi phí cố định', cst(f => f.revenue > f.variable ? f.fixed / (1 - f.variable / f.revenue) : null)],
    ['DSCR', 'profit', 'Khả năng trả nợ', 'Debt Service Coverage Ratio', 'lần', 1, 'NOI / (gốc + lãi phải trả trong kỳ)', 'Dưới 1 là không đủ trả nợ', prf, 'Tài chính', 'Không tính khi không có khoản vay', 'Cơ cấu lại khoản vay', cst(f => f.principal + f.interest > 0 ? f.noi / (f.principal + f.interest) : [null, 'Không có khoản vay trong kỳ'])],

    ['ROI', 'invest', 'ROI', 'Return on Investment', '%', 1, 'Lợi nhuận ròng quy năm / vốn đầu tư', 'Hiệu quả đồng vốn', prf + '; ' + led, 'Ban giám đốc', 'Không tính khi thiếu vốn đầu tư', 'Xem lại danh mục', capital((f, i, x) => pct(f.net * yr(x), i.capex))],
    ['ROE', 'invest', 'ROE', 'Return on Equity', '%', 1, 'Lợi nhuận ròng quy năm / vốn chủ', 'Hiệu quả vốn chủ', prf, 'Ban giám đốc', 'Không tính khi thiếu vốn chủ', 'Xem lại cơ cấu vốn', capital((f, i, x) => i.noEq.length ? [null, `Chưa nhập vốn chủ của ${i.noEq.length} toà`] : pct(f.net * yr(x), i.equity))],
    ['ROA', 'invest', 'ROA', 'Return on Assets', '%', 1, 'Lợi nhuận ròng quy năm / (vốn đầu tư + công nợ phải thu)', 'Hiệu quả tài sản. Chưa gồm tài sản khác vì hệ thống không có bảng cân đối kế toán', prf, 'Ban giám đốc', noData, 'Xem lại danh mục', capital((f, i, x) => pct(f.net * yr(x), i.capex + sum(receivables(x.P, x.bids, x.end), r => r.owe)))],
    ['ROIC', 'invest', 'ROIC', 'Return on Invested Capital', '%', 1, '(EBIT − thuế) quy năm / (vốn chủ + nợ vay ban đầu)', 'Hiệu quả vốn, không phụ thuộc cách vay', prf, 'Ban giám đốc', noData, 'Xem lại danh mục', capital((f, i, x) => i.noEq.length ? [null, `Chưa nhập vốn chủ của ${i.noEq.length} toà`] : pct((f.ebit - f.tax) * yr(x), i.equity + i.loan))],
    ['COC', 'invest', 'Lợi suất tiền mặt', 'Cash-on-Cash Return', '%', 1, '(Dòng tiền tự do − gốc − lãi) quy năm / vốn chủ', 'Tiền nhận được trên vốn bỏ ra', prf, 'Ban giám đốc', noData, 'Xem lại khoản vay', capital((f, i, x) => i.noEq.length ? [null, `Chưa nhập vốn chủ của ${i.noEq.length} toà`] : pct((f.fcf - f.principal - f.interest) * yr(x), i.equity))],
    ['PAYBACK', 'invest', 'Thời gian hoàn vốn', 'Payback Period', 'tháng', -1, 'Vốn đầu tư / (lợi nhuận ròng + khấu hao) bình quân tháng', 'Bao lâu thu lại vốn nếu giữ mức hiện tại', prf, 'Ban giám đốc', noData, 'Xem lại danh mục', capital((f, i, x) => f.net + f.dep > 0 ? i.capex / ((f.net + f.dep) / live(x)) : [null, 'Đang lỗ nên chưa hoàn được vốn'])],
    ['CAPEX_U', 'invest', 'Vốn đầu tư trên căn', 'Capital Expenditure per Unit', '₫', -1, 'Vốn đầu tư / số căn', 'So suất đầu tư giữa các toà', prf, 'Ban giám đốc', noData, 'So giữa các toà', x => { const i = invested(x.P, x.bids); return i.miss.length ? [null, `Chưa nhập vốn đầu tư của ${i.miss.length} toà`] : div(i.capex, sum(x.bids, b => x.P.units.get(b).length)); }],
    ['PPU', 'invest', 'Lợi nhuận trên căn mỗi tháng', 'Profit per Unit', '₫', 1, 'Lợi nhuận ròng / căn-tháng sẵn có', 'So sinh lời giữa các toà', led, 'Ban giám đốc', noCost, 'So giữa các toà', cst(f => f.net / f.avail)],
    ['NPV', 'invest', 'NPV và IRR', 'NPV, IRR', '', 1, 'Chiết khấu dòng tiền dự án theo kỳ 12 đến 120 tháng', 'Đánh giá dự án', 'Trang Dự báo và đầu tư', 'Ban giám đốc', 'Cần nhập giả định', 'Xem lại giả định và giá thuê toà', () => [null, 'Tính ở trang Dự báo và đầu tư']],

    ['RETENTION', 'customer', 'Tỷ lệ giữ khách 6 tháng', 'Customer Retention Rate', '%', 1, 'Khách có hoá đơn 6 tháng trước nay vẫn còn hoá đơn / khách khi đó', 'Độ gắn bó', 'invoices.tenant_id', 'Kinh doanh', 'Cần 7 tháng dữ liệu', 'Hỏi lý do khách rời đi', x => retention(x.P, x.bids, x.end)?.pct ?? [null, 'Cần 7 tháng dữ liệu']],
    ['CHURN', 'customer', 'Tỷ lệ mất khách 6 tháng', 'Customer Churn Rate', '%', -1, '100% − tỷ lệ giữ khách', 'Mức mất khách', 'invoices.tenant_id', 'Kinh doanh', 'Cần 7 tháng dữ liệu', 'Như tỷ lệ giữ khách', x => { const r = retention(x.P, x.bids, x.end); return r ? 100 - r.pct : [null, 'Cần 7 tháng dữ liệu']; }],
    ['LEADCONV', 'customer', 'Tỷ lệ chuyển đổi khách', 'Lead and Booking Conversion Rate', '%', 1, 'Khách ký hợp đồng / khách liên hệ', 'Hiệu quả tư vấn', mk, 'Kinh doanh', 'Nhập ở trang Dữ liệu và mục tiêu', 'Xem kênh chuyển đổi thấp', mkt(m => pct(m.signed, m.leads))],
    ['CAC', 'customer', 'Chi phí có một khách mới', 'Customer Acquisition Cost', '₫', -1, 'Chi phí kênh / khách ký hợp đồng', 'Giá của một khách', mk, 'Marketing', 'Nhập ở trang Dữ liệu và mục tiêu', 'Chuyển ngân sách sang kênh rẻ', mkt(m => m.signed ? m.cost / m.signed : [null, 'Chưa có khách ký hợp đồng'])],
    ['CLV', 'customer', 'Giá trị vòng đời khách', 'Customer Lifetime Value', '₫', 1, '(Doanh thu − chi phí biến đổi) mỗi căn mỗi tháng × thời gian thuê bình quân', 'Một khách đáng giá bao nhiêu', led + '; ' + con, 'Marketing', noCost, 'Kéo dài thời gian thuê', cst((f, x) => { const s = stay(x.P, x.bids).avg; return s && f.occ ? (f.revenue - f.variable) / f.occ * s : null; })],
    ['CLV_CAC', 'customer', 'CLV trên CAC', 'CLV/CAC Ratio', 'lần', 1, 'CLV / CAC', 'Marketing có đáng không', mk + '; ' + led, 'Marketing', noCost, 'Giảm CAC hoặc giữ khách lâu hơn', x => { const a = kpi(x, 'CLV').v, b = kpi(x, 'CAC').v; return a && b ? a / b : [null, 'Cần cả CLV và CAC']; }],
    ['ROAS', 'customer', 'Doanh thu trên chi phí quảng cáo', 'ROAS', 'lần', 1, 'Doanh thu từ khách của kênh / chi phí kênh', 'Hiệu quả quảng cáo', mk, 'Marketing', 'Cần nhập doanh thu theo kênh', 'Dừng kênh kém', mkt(m => m.revenue !== null && m.cost ? m.revenue / m.cost : [null, 'Chưa nhập doanh thu theo kênh'])],
    ['MKT_ROI', 'customer', 'ROI marketing', 'Marketing ROI', '%', 1, '(Doanh thu từ kênh − chi phí kênh) / chi phí kênh', 'Hiệu quả marketing', mk, 'Marketing', 'Cần nhập doanh thu theo kênh', 'Dừng kênh kém', mkt(m => m.revenue !== null && m.cost ? (m.revenue - m.cost) / m.cost * 100 : [null, 'Chưa nhập doanh thu theo kênh'])],
    ['CSAT', 'customer', 'Điểm hài lòng', 'CSAT', 'điểm', 1, 'Trung bình điểm 1 đến 5, theo số người trả lời', 'Chất lượng dịch vụ', 'bi_records (survey)', 'Vận hành', 'Nhập kết quả khảo sát', 'Xem lại sự cố chậm xử lý', survey('csat')],
    ['NPS', 'customer', 'Chỉ số giới thiệu', 'NPS', 'điểm', 1, '% người giới thiệu − % người chê, theo số người trả lời', 'Khả năng giới thiệu', 'bi_records (survey)', 'Vận hành', 'Nhập kết quả khảo sát', 'Hỏi lý do người chấm thấp', survey('nps')],
  ].map(([code, group, vi, en, unit, dir, formula, purpose, source, owner, missing, action, fn]) => ({ code, group, vi, en, unit, dir, formula, purpose, source, owner, missing, action, fn, cycle: 'Theo tháng, tính lại mỗi lần mở trang' }));
  const KPI = new Map(K.map(k => [k.code, k]));
  const ctx = (P, bids, per) => { const end = per.keys.filter(k => bids.some(b => P.cell(b, k).has)).pop() || per.keys[per.keys.length - 1]; return { P, bids, per, keys: per.keys, end, f: facts(P, bids, per.keys) }; };
  const target = (P, code, b) => P.cfg.by_building[b]?.[code] || P.cfg.targets[code] || null; // [mục tiêu, ngưỡng cảnh báo]
  function kpi(x, code) {
    const d = KPI.get(code); let r = d.fn(x), why = ''; if (Array.isArray(r)) [r, why] = r; if (r === undefined || (typeof r === 'number' && !isFinite(r))) r = null;
    return { ...d, v: r, why: r === null ? why || (x.f.cells ? 'Chưa đủ dữ liệu' : 'Chưa có hoá đơn trong kỳ') : '', t: target(x.P, code, x.bids.length === 1 ? x.bids[0] : '') };
  }
  function level(k) { if (k.v === null || !k.t || k.t[0] == null) return ''; const [t, w] = k.t, s = k.dir < 0 ? -1 : 1; return k.v * s >= t * s ? 'good' : w != null && k.v * s < w * s ? 'bad' : 'warn'; }

  /* ---------- Điểm hiệu quả 0–100 (thang nội bộ) ----------
     Mỗi chỉ số: đạt mục tiêu = 100, chạm ngưỡng cảnh báo = 50, tuyến tính giữa và dưới. Nhóm thiếu dữ liệu bị bỏ ra, chia lại trọng số và hạ độ đầy đủ. */
  const SCORE = { revenue: ['COLLECT', 'GROWTH3'], occupancy: ['OCC', 'ECO_OCC', 'VAC_DAYS'], profit: ['NOI_MARGIN'], cost: ['OER'], invest: ['ROI'], customer: ['RETENTION'] };
  const points = (k) => { if (k.v === null || !k.t || k.t[0] == null || k.t[1] == null || k.t[0] === k.t[1]) return null; const [t, w] = k.t; return clamp(50 + (k.v - w) / (t - w) * 50, 0, 100); };
  const grade = (s) => s >= 90 ? 'Xuất sắc' : s >= 80 ? 'Tốt' : s >= 65 ? 'Đạt yêu cầu' : s >= 50 ? 'Cần cải thiện' : 'Hiệu quả thấp';
  function score(P, b, per) {
    const x = ctx(P, [b], per), W = P.cfg.weights, total = sum(Object.values(W)) || 1;
    const groups = Object.entries(SCORE).map(([g, codes]) => { const ps = codes.map(c => points(kpi(x, c))).filter(p => p !== null); return { g, name: GROUPS[g], weight: num(W[g]) / total * 100, score: ps.length ? avg(ps) : null }; });
    const on = groups.filter(g => g.score !== null && g.weight > 0), w = sum(on, g => g.weight), s = w ? sum(on, g => g.score * g.weight) / w : null, ranked = x.f.cells > 0 && w >= P.cfg.min_complete;
    return { b, name: P.name(b), groups, complete: w, score: s, ranked, grade: ranked ? grade(s) : 'Chưa đủ dữ liệu', x };
  }

  /* ---------- Phân tích nguyên nhân ---------- */
  // Tách thay đổi tiền phòng thành: số căn, lấp đầy, cơ cấu toà, giá. Bốn phần cộng lại đúng bằng tổng thay đổi
  function pvm(P, bids, A, B) {
    const same = bids.filter(b => [...A, ...B].every(k => P.cell(b, k).has)); if (!same.length) return null;
    const n = B.length / A.length, a = same.map(b => facts(P, [b], A)), b = same.map(x => facts(P, [x], B)), T = (l, k) => sum(l, f => f[k]), U0 = T(a, 'occ') * n, U1 = T(b, 'occ'), A0 = T(a, 'avail') * n, A1 = T(b, 'avail'); if (!U0 || !U1) return null;
    const R0 = T(a, 'rent') * n, R1 = T(b, 'rent'), P0 = R0 / U0, o0 = U0 / A0, o1 = U1 / A1;
    const rows = same.map((id, i) => { const p0 = div(a[i].rent, a[i].occ) ?? P0, p1 = div(b[i].rent, b[i].occ) ?? p0; return { b: id, name: P.name(id), d: b[i].rent - a[i].rent * n, price: b[i].occ * (p1 - p0), mix: (b[i].occ - U1 * a[i].occ * n / U0) * (p0 - P0), dOcc: pct(b[i].occ, b[i].avail) - pct(a[i].occ, a[i].avail) }; });
    return { bids: same, from: R0, to: R1, units: (A1 - A0) * o0 * P0, occ: A1 * (o1 - o0) * P0, mix: sum(rows, r => r.mix), price: sum(rows, r => r.price), rows: rows.sort((x, y) => Math.abs(y.d) - Math.abs(x.d)) };
  }
  function corr(xs, ys) { const n = xs.length; if (n < 5) return null; const mx = avg(xs), my = avg(ys), c = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0), vx = sum(xs, x => (x - mx) ** 2), vy = sum(ys, y => (y - my) ** 2); return vx && vy ? { n, r: c / Math.sqrt(vx * vy), slope: c / vx } : null; }
  const pareto = (rows) => { const l = rows.filter(r => r.value > 0).sort((a, b) => b.value - a.value), t = sum(l, r => r.value); let c = 0; return l.map(r => ({ ...r, share: r.value / t * 100, cum: (c += r.value) / t * 100 })); };
  function budget(P, bids, keys) { // ngân sách năm chia đều 12 tháng; toàn doanh nghiệp dùng bản chung nếu có, không thì cộng đủ từng toà
    const out = { revenue: 0, expense: 0 }; if (!keys.length) return null;
    for (const y of uniq(keys.map(k => k.slice(0, 4)))) {
      const n = keys.filter(k => k.startsWith(y)).length / 12, rs = P.rec('budget').filter(r => String(r.data.year) === y), all = bids.length === P.ids.length && rs.find(r => !r.building_id), l = all ? [all] : bids.map(b => rs.find(r => r.building_id === b)); if (l.some(r => !r)) return null;
      ['revenue', 'expense'].forEach(k => { out[k] = out[k] === null || l.some(r => r.data[k] == null) ? null : out[k] + sum(l, r => r.data[k]) * n; });
    }
    return out;
  }

  /* ---------- Dự báo: mô hình đơn giản, kiểm tra lùi theo thời gian ---------- */
  const MODELS = { // fit(y) → (h) → giá trị sau h tháng
    naive: ['Giữ nguyên tháng gần nhất', (y) => () => y[y.length - 1]],
    ma3: ['Trung bình trượt 3 tháng', (y) => { const v = avg(y.slice(-3)); return () => v; }],
    ses: ['San bằng mũ', (y) => { let best = null; for (let a = 1; a < 10; a++) { let l = y[0], e = 0; for (let i = 1; i < y.length; i++) { e += (y[i] - l) ** 2; l += a / 10 * (y[i] - l); } if (!best || e < best.e) best = { e, l }; } return () => best.l; }],
    holt: ['San bằng mũ có xu hướng giảm dần', (y) => {
      let best = null; for (const a of [.2, .4, .6, .8]) for (const b of [.1, .3, .5]) { let l = y[0], t = y[1] - y[0], e = 0; for (let i = 1; i < y.length; i++) { const p = l + .9 * t, n = a * y[i] + (1 - a) * p; e += (y[i] - p) ** 2; t = b * (n - l) + (1 - b) * .9 * t; l = n; } if (!best || e < best.e) best = { e, l, t }; }
      return (h) => { let v = best.l; for (let i = 1; i <= h; i++) v += best.t * .9 ** i; return v; };
    }],
    linear: ['Hồi quy tuyến tính', (y) => { const n = y.length, c = corrLine(y); return (h) => c.a + c.b * (n - 1 + h); }],
  };
  function corrLine(y) { const n = y.length, mx = (n - 1) / 2, my = avg(y), b = y.reduce((s, v, i) => s + (i - mx) * (v - my), 0) / y.reduce((s, _, i) => s + (i - mx) ** 2, 0); return { a: my - b * mx, b }; }
  function forecast(pts, H, { min = -Infinity, max = Infinity, scale = 1 } = {}) { // pts = [{ key, v }]
    const y = pts.map(p => p.v), n = y.length; if (n < 6) return { ok: false, why: `Cần ít nhất 6 tháng đủ dữ liệu, mới có ${n}` };
    const first = Math.max(3, n - 6), tests = Object.entries(MODELS).map(([id, [name, fit]]) => { // mỗi lần chỉ học từ các tháng trước tháng được dự báo
      const e = []; for (let i = first; i < n; i++) e.push([fit(y.slice(0, i))(1), y[i]]); const er = e.map(([p, a]) => a - p);
      return { id, name, n: e.length, mae: avg(er.map(Math.abs)) * scale, rmse: Math.sqrt(avg(er.map(x => x * x))), wape: pct(sum(er, Math.abs), sum(e, x => Math.abs(x[1]))) };
    });
    const win = tests.slice(1).reduce((b, t) => t.wape < b.wape * .95 ? t : b, tests[0]), f = MODELS[win.id][1](y), last = pts[n - 1].key; // mô hình phức tạp hơn phải tốt hơn rõ (5%) mới được chọn
    const out = range(addM(last, 1), addM(last, H)).map((key, i) => { const v = clamp(f(i + 1), min, max), w = 1.28 * win.rmse * Math.sqrt(i + 1); return { key, v: v * scale, lo: clamp(v - w, min, max) * scale, hi: clamp(v + w, min, max) * scale }; });
    return { ok: true, n, tests: tests.map(t => ({ ...t, rmse: t.rmse * scale })), win, out, conf: n < 12 || win.wape > 15 ? 'Thấp' : n < 24 || win.wape > 8 ? 'Trung bình' : 'Cao', trust: Math.max(1, Math.floor(n / 3)), history: pts.map(p => ({ key: p.key, v: p.v * scale })) };
  }
  const SERIES = { // [tên, đơn vị, giá trị trên mỗi căn, có nhân lại số căn]
    revenue: ['Doanh thu', '₫', f => div(f.revenue, f.avail), 1], rent: ['Doanh thu cho thuê', '₫', f => div(f.rent, f.avail), 1], occ: ['Tỷ lệ lấp đầy', '%', f => pct(f.occ, f.avail), 0], price: ['Giá thuê bình quân', '₫', f => div(f.rent, f.occ), 0],
    opex: ['Chi phí vận hành', '₫', f => f.costOk ? div(f.opex, f.avail) : null, 1], noi: ['NOI', '₫', f => f.costOk ? f.noi / f.avail : null, 1], cash: ['Dòng tiền hoạt động', '₫', f => f.costOk ? f.ocf / f.avail : null, 1] };
  function predict(P, bids, id, H) { // tính trên mỗi căn rồi nhân số căn, để tháng thiếu 1 toà không bị hiểu là giảm
    const [name, unit, g, per] = SERIES[id], pts = P.keys.filter(k => k < P.D.today.slice(0, 7) && P.coverage(k, bids) >= .8).map(k => ({ key: k, v: g(facts(P, bids, [k])) })).filter(p => p.v !== null && isFinite(p.v));
    return { ...forecast(pts, H, { min: ['noi', 'cash'].includes(id) ? -Infinity : 0, max: id === 'occ' ? 100 : Infinity, scale: per ? sum(bids, b => P.units.get(b).length) : 1 }), id, name, unit };
  }

  /* ---------- Kịch bản và đầu tư ---------- */
  const PARAMS = { // khoá: [tên, đơn vị, bắt buộc]
    units: ['Số căn hộ', 'căn', 1], rent: ['Giá thuê bình quân', '₫/tháng', 1], occ: ['Tỷ lệ lấp đầy', '%', 1], extra: ['Thu khác mỗi căn có khách', '₫/tháng', 1], lease: ['Tiền thuê các toà nhà', '₫/tháng', 1], variable: ['Chi phí biến đổi mỗi căn có khách', '₫/tháng', 1], labor: ['Chi phí nhân sự', '₫/tháng', 1], fixed: ['Chi phí cố định khác', '₫/tháng', 1], marketing: ['Chi phí marketing', '₫/tháng', 1],
    price_up: ['Đổi giá thuê ngay', '%', 0], elasticity: ['Lấp đầy đổi khi giá tăng 1%', '%', 0], rent_g: ['Tăng giá thuê mỗi năm', '%', 0], cost_g: ['Tăng chi phí mỗi năm', '%', 0], tax: ['Thuế trên doanh thu', '%', 0], capex: ['Vốn đầu tư, cải tạo', '₫', 1], debt: ['Tỷ lệ vốn vay', '%', 0], rate: ['Lãi suất vay', '%/năm', 0], term: ['Thời hạn vay', 'tháng', 0], discount: ['Tỷ suất chiết khấu', '%/năm', 1], months: ['Thời gian phân tích', 'tháng', 1], terminal: ['Giá trị thu hồi cuối kỳ', '₫', 0] };
  const monthly = (r) => (1 + num(r) / 100) ** (1 / 12) - 1, npv = (r, cf) => cf.reduce((s, c, i) => s + c / (1 + r) ** i, 0);
  function irr(cf) { // theo tháng, quy ra năm
    if (!cf.some(c => c < 0) || !cf.some(c => c > 0)) return null; let a = -.9, b = 1; if (npv(a, cf) * npv(b, cf) > 0) return null;
    for (let i = 0; i < 200; i++) { const m = (a + b) / 2; if (npv(a, cf) * npv(m, cf) <= 0) b = m; else a = m; } return ((1 + a) ** 12 - 1) * 100;
  }
  const payback = (cf) => { let s = cf[0]; for (let i = 1; i < cf.length; i++) { if (s + cf[i] >= 0) return i - 1 - s / cf[i]; s += cf[i]; } return null; };
  function simulate(p) {
    const miss = Object.keys(PARAMS).filter(k => PARAMS[k][2] && (p[k] === null || p[k] === undefined || p[k] === '' || isNaN(p[k]))); if (num(p.debt) > 0 && !num(p.rate)) miss.push('rate'); if (miss.length) return { ok: false, miss };
    const T = clamp(Math.round(p.months), 1, 360), rent0 = p.rent * (1 + num(p.price_up) / 100), occ = clamp(p.occ * (1 + num(p.elasticity) * num(p.price_up) / 100), 0, 100) / 100, loan = p.capex * clamp(num(p.debt), 0, 100) / 100, term = loan ? num(p.term) || T : 0, rows = [], project = [-p.capex], equity = [loan - p.capex], dep = Math.max(0, p.capex - num(p.terminal)) / T;
    for (let i = 0; i < T; i++) {
      const y = Math.floor(i / 12), gr = (1 + num(p.rent_g) / 100) ** y, gc = (1 + num(p.cost_g) / 100) ** y, u = p.units * occ, revenue = u * (rent0 + p.extra) * gr, opex = (p.lease + p.labor + p.fixed + u * p.variable) * gc, noi = revenue - opex, ebitda = noi - p.marketing * gc, tax = revenue * num(p.tax) / 100;
      const g = i < term ? loan / term : 0, int = i < term ? (loan - g * i) * num(p.rate) / 1200 : 0, last = i === T - 1;
      rows.push({ revenue, opex: opex + p.marketing * gc, noi, ebitda, net: ebitda - dep - int - tax, debt: g + int, cash: ebitda - tax - g - int });
      project.push(ebitda - tax + (last ? num(p.terminal) : 0)); equity.push(ebitda - tax - g - int + (last ? num(p.terminal) - (T < term ? loan - loan / term * T : 0) : 0)); // cuối kỳ trả nốt dư nợ còn lại
    }
    const y1 = rows.slice(0, 12), Y = (k) => sum(y1, r => r[k]) * 12 / y1.length, debt = Y('debt'), eq = p.capex - loan, net = sum(rows, r => r.net) / T * 12, marg = (rent0 + p.extra) * (1 - num(p.tax) / 100) - p.variable;
    return { ok: true, occ: occ * 100, rent: rent0, rows, year: { revenue: Y('revenue'), opex: Y('opex'), noi: Y('noi'), ebitda: Y('ebitda'), net: Y('net'), cash: Y('cash') }, npv: npv(monthly(p.discount), project), irr: irr(project), irrEquity: loan ? irr(equity) : null, payback: p.capex ? payback(project) : null,
      roi: p.capex ? net / p.capex * 100 : null, roe: eq > 0 ? net / eq * 100 : null, dscr: debt ? Y('noi') / debt : null, beOcc: marg > 0 && p.units ? (p.lease + p.labor + p.fixed + p.marketing) / (marg * p.units) * 100 : null, minCash: Math.min(...rows.map(r => r.cash)) };
  }
  function sensitivity(p, d = 10) { // đổi từng yếu tố ±d%, xem lợi nhuận ròng năm đầu đổi bao nhiêu
    const b = simulate(p); if (!b.ok) return [];
    return ['rent', 'occ', 'extra', 'lease', 'variable', 'labor', 'fixed', 'marketing', 'rate', 'capex'].filter(k => num(p[k]) && (k !== 'rate' || num(p.debt))).map(k => { const f = (s) => simulate({ ...p, [k]: k === 'occ' ? Math.min(100, p.occ * (1 + s * d / 100)) : p[k] * (1 + s * d / 100) }).year.net - b.year.net; return { k, name: PARAMS[k][0], lo: f(-1), hi: f(1) }; })
      .sort((a, c) => Math.max(Math.abs(c.lo), Math.abs(c.hi)) - Math.max(Math.abs(a.lo), Math.abs(a.hi)));
  }
  function fromActual(P, bids, end) { // điền sẵn từ số thật của tháng; chi phí chưa ghi thì để trống cho người dùng nhập
    const f = facts(P, bids, [end]), has = (c) => f.cells > 0 && !f.gaps[c] && f.exp[c] !== undefined, R = (v) => v === null ? null : Math.round(v), i = invested(P, bids), own = bids.length > 0 && bids.every(b => P.prof.get(b)?.model === 'own');
    return { units: sum(bids, b => P.units.get(b).length), rent: R(div(f.rent, f.occ)), occ: f.avail ? Math.round(f.occ / f.avail * 1000) / 10 : null, extra: R(div(f.revenue - f.rent, f.occ)), lease: own ? 0 : has('rent') ? R(f.exp.rent) : null, variable: has('elec') && has('water') ? R(div(sum(['elec', 'water', 'supplies', 'repair'], c => f.exp[c]), f.occ)) : null, labor: has('labor') ? R(f.exp.labor) : null,
      fixed: f.costOk ? R(num(f.exp.other)) : null, marketing: f.exp.marketing ? R(f.exp.marketing) : f.costOk ? 0 : null, price_up: 0, elasticity: P.cfg.elasticity, rent_g: 0, cost_g: null, tax: P.cfg.company.tax_rate, capex: i.miss.length ? null : i.capex, debt: i.capex && i.loan ? Math.round(i.loan / i.capex * 100) : 0, rate: null, term: null, discount: null, months: 60, terminal: 0 };
  }

  /* ---------- Cảnh báo sớm ---------- */
  const tr = (n) => (Math.abs(n) >= 1e9 ? (n / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' tỷ ₫' : Math.abs(n) >= 1e6 ? (n / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' triệu ₫' : Math.round(n).toLocaleString('vi-VN') + ' ₫').replace('-', '−');
  const p1 = (n) => Math.abs(n) < .05 ? '0%' : n.toLocaleString('vi-VN', { maximumFractionDigits: 1 }).replace('-', '−') + '%', dm = (d) => d.split('-').reverse().join('/'), mk1 = (k) => `${+k.slice(5)}/${k.slice(0, 4)}`;
  // Rental Price Index: chỉ dùng mẫu người quản lý đã đánh dấu là tương đồng, nhóm A–C, tính theo ₫/căn/tháng
  function rentIndex(P, bids, end) {
    const all = P.rec('market').map(r => r.data).filter(r => r.use_index === '1' && r.grade !== 'D' && r.unit === '₫/căn/tháng' && r.value > 0), low = (s) => String(s || '').trim().toLowerCase(), ds = uniq(bids.map(b => low(P.prof.get(b)?.district)));
    const near = ds.length === 1 && ds[0] ? all.filter(r => low(r.area) === ds[0]) : [], l = near.length ? near : all, f = facts(P, bids, [end]), a = div(f.rent, f.occ), m = avg(l.map(r => r.value)); // có mẫu cùng khu vực thì chỉ dùng mẫu đó
    return l.length && a ? { index: a / m * 100, ours: a, market: m, n: l.length, local: near.length > 0, asking: l.filter(r => r.value_type === 'asking').length } : null;
  }
  function alerts(P, bids, end) {
    const A = P.cfg.alerts, out = [], today = P.D.today, add = (level, b, title, text) => out.push({ level, b, building: b ? P.name(b) : 'Toàn doanh nghiệp', title, text });
    bids.forEach(b => {
      const f = facts(P, [b], [end]), o = pct(f.occ, f.avail), p = P.prof.get(b), con = activeCon(P, [b]), late = con.filter(c => c.end && c.end < today);
      if (o !== null && o < A.occ_min) add(o < A.occ_min - 10 ? 'bad' : 'warn', b, 'Lấp đầy thấp', `${p1(o)} (${f.occ}/${f.avail} căn) tháng ${mk1(end)}, ngưỡng ${A.occ_min}%`);
      const c = compare(P, [b], [addM(end, -1)], [end], x => x.revenue); if (c.pct !== null && c.pct < -A.revenue_drop) add(c.pct < -2 * A.revenue_drop ? 'bad' : 'warn', b, 'Doanh thu giảm mạnh', `Tháng ${mk1(end)} giảm ${p1(-c.pct)} so với tháng trước (${tr(c.b - c.a)})`);
      const bd = budget(P, [b], [end]); if (bd?.expense && f.opex > bd.expense * (1 + A.budget_over / 100)) add('warn', b, 'Chi phí vượt ngân sách', `${tr(f.opex)} so với ${tr(bd.expense)}`);
      const loss = range(addM(end, 1 - A.loss_months), end).map(k => facts(P, [b], [k])); if (loss.length && loss.every(x => x.costOk && x.net < 0)) add('bad', b, 'Lỗ liên tục', `${loss.length} tháng liền, tháng gần nhất ${tr(loss[loss.length - 1].net)}`);
      if (p?.lease_end && p.model !== 'own') { const d = days(today, p.lease_end); if (d < A.lease_end_days) add(d < 60 ? 'bad' : 'warn', b, d < 0 ? 'Hợp đồng thuê toà đã hết hạn' : 'Hợp đồng thuê toà sắp hết hạn', `${dm(p.lease_end)}${d < 0 ? '' : `, còn ${d} ngày`}`); }
      const r = kpi(ctx(P, [b], period('month', end)), 'ROI'); if (r.v !== null && r.v < A.roi_min) add(r.v < 0 ? 'bad' : 'warn', b, 'ROI dưới mục tiêu', `${p1(r.v)} một năm, mục tiêu ${A.roi_min}%`);
      const ar = receivables(P, [b]).filter(x => x.late > A.overdue_days); if (ar.length) { const m = Math.max(...ar.map(x => x.late)); add(m > 60 ? 'bad' : 'warn', b, 'Công nợ quá hạn', `${tr(sum(ar, x => x.owe))} trên ${ar.length} hoá đơn, lâu nhất ${m} ngày`); }
      if (late.length) add(late.length > con.length * .3 ? 'bad' : 'warn', b, 'Hợp đồng khách hết hạn, chưa gia hạn', `${late.length}/${con.length} hợp đồng, tiền phòng ${tr(sum(late, x => x.rent))} mỗi tháng`);
    });
    vacancies(P, bids).filter(u => u.days > A.vacant_days).forEach(u => add(u.days > 2 * A.vacant_days ? 'bad' : 'warn', u.building_id, `Phòng ${u.code} trống lâu`, `Khoảng ${u.days} ngày, mỗi tháng mất ${tr(u.base_price)}`));
    const ix = rentIndex(P, bids, end); if (ix && (ix.index < A.index_low || ix.index > A.index_high)) add('warn', '', ix.index < 100 ? 'Giá thuê thấp hơn nhóm so sánh' : 'Giá thuê cao hơn nhóm so sánh', `Chỉ số giá ${Math.round(ix.index)} (nhóm so sánh = 100)`);
    const cash = P.cfg.company.cash, pc = cash != null && cash !== '' && bids.length === P.ids.length ? predict(P, bids, 'cash', 6) : null;
    if (pc?.ok) { let s = num(cash); const hit = pc.out.find(o => { s += o.v - sum(P.ids, b => sum(loanAt(P.prof.get(b), o.key))); return s < 0; }); if (hit) add('bad', '', 'Dự báo thiếu tiền mặt', `Từ tháng ${mk1(hit.key)}, theo số tiền mặt đã nhập và dòng tiền dự báo`); }
    return out.sort((a, b) => (a.level === 'bad' ? 0 : 1) - (b.level === 'bad' ? 0 : 1));
  }

  /* ---------- Khuyến nghị: luật rõ ràng, có số liệu và cách tính ----------
     revenue_up, saving: mỗi năm. protect: doanh thu được bảo vệ, cash: tiền thu một lần — hai khoản này KHÔNG phải lợi nhuận tăng thêm. cost = null: chưa có căn cứ, người phụ trách nhập khi lập kế hoạch */
  function recommend(P, bids, end) {
    const out = [], today = P.D.today, A = P.cfg.alerts, f = facts(P, bids, [end]), due = (n) => plusDays(today, n), keep = retention(P, bids, end)?.pct ?? null, names = (l, g) => uniq(l.map(x => x.building_id)).map(b => `${P.name(b)}: ${g(l.filter(x => x.building_id === b))}`).join('; '), codes = (l) => l.map(x => x.code).join(', ');
    const add = (o) => out.push({ cost: null, revenue_up: 0, saving: 0, confidence: 'Trung bình', cause_status: 'hypothesis', kpi_base: null, ...o, profit_up: num(o.revenue_up) + num(o.saving) });
    const vac = vacancies(P, bids), vm = sum(vac, u => u.base_price);
    if (vac.length) add({ code: 'FILL', title: `Lấp ${vac.length} căn đang trống`, problem: `${vac.length} căn trống, mất khoảng ${tr(vm)} tiền phòng mỗi tháng theo giá niêm yết`, evidence: names(vac, codes) + (vac[0].days !== null ? `. Lâu nhất khoảng ${vac[0].days} ngày` : '. Chưa rõ trống từ ngày nào'), cause: 'Có thể do giá, tình trạng phòng hoặc chưa đăng tin. Cần kiểm tra từng căn',
      solution: `Kiểm tra tình trạng phòng và đăng tin ngay. Nếu 2 tuần chưa có khách thì ưu đãi: giảm 5% giá chỉ mất ${tr(vm * .05)} mỗi tháng, để trống mất ${tr(vm)}`, revenue_up: vm * 12, how: 'Giá niêm yết × 12 tháng, nếu lấp đủ và giữ khách cả năm. Chưa trừ chi phí biến đổi', risk: 'Nhận khách vội có thể tăng nợ xấu', owner: 'Kinh doanh', due: due(30), kpi: 'OCC', kpi_base: pct(f.occ, f.avail), priority: vm > f.rent * .02 ? 'high' : 'medium' });
    const act = activeCon(P, bids), exp = act.filter(c => c.end && c.end < today), soon = act.filter(c => c.end && c.end >= today && days(today, c.end) <= A.contract_end_days), em = sum(exp, c => c.rent);
    if (exp.length) add({ code: 'RESIGN', title: `Ký lại ${exp.length} hợp đồng đã hết hạn`, problem: `${exp.length} khách vẫn ở nhưng hợp đồng trên hệ thống đã hết hạn, khách có thể rời đi bất cứ lúc nào`, evidence: `Tiền phòng liên quan ${tr(em)} mỗi tháng. ` + names(exp, l => l.length), cause: 'Ngày kết thúc trên hệ thống đã qua. Hợp đồng giấy có thể đã gia hạn mà chưa cập nhật', solution: 'Đối chiếu hợp đồng giấy rồi gia hạn trên trang Hợp đồng. Dùng dịp này thoả thuận lại giá với căn đang thấp',
      protect: em * 12, how: 'Doanh thu được bảo vệ, không phải tăng thêm', risk: 'Khách đòi giảm giá khi ký lại', owner: 'Kinh doanh', due: due(30), kpi: 'RETENTION', kpi_base: keep, priority: em > f.rent * .15 ? 'high' : 'medium', confidence: 'Cao' });
    if (soon.length) add({ code: 'RENEW60', title: `Gọi ${soon.length} khách sắp hết hạn hợp đồng`, problem: `${soon.length} hợp đồng hết hạn trong ${A.contract_end_days} ngày tới`, evidence: `Tiền phòng ${tr(sum(soon, c => c.rent))} mỗi tháng. ` + names(soon, l => l.length), cause: 'Đến hạn theo hợp đồng', solution: 'Chốt sớm khách ở tiếp hay rời đi để kịp đăng tin trước khi phòng trống', protect: sum(soon, c => c.rent) * 12, how: 'Doanh thu được bảo vệ, không phải tăng thêm', risk: 'Thấp', owner: 'Kinh doanh', due: due(14), kpi: 'RETENTION', kpi_base: keep, priority: 'medium', confidence: 'Cao', cause_status: 'confirmed' });
    const ar = receivables(P, bids).filter(r => r.late > A.overdue_days), at = sum(ar, r => r.owe);
    if (ar.length) add({ code: 'COLLECT', title: `Thu ${tr(at)} công nợ quá hạn`, problem: `${ar.length} hoá đơn quá hạn trên ${A.overdue_days} ngày`, evidence: names(ar, l => tr(sum(l, r => r.owe))), cause: 'Khách chưa trả, hoặc đã trả nhưng chưa ghi thu trên hệ thống', solution: 'Đối chiếu sao kê và ghi thu trước, sau đó nhắc nợ theo tuổi nợ', cash: at, how: 'Tiền thu một lần, không phải lợi nhuận tăng thêm', risk: 'Nhắc nhầm khách đã trả', owner: 'Kế toán', due: due(7), kpi: 'COLLECT', kpi_base: pct(f.paid, f.total), priority: at > f.revenue * .1 ? 'high' : 'medium' });
    const low = []; bids.forEach(b => { const c = P.cell(b, end); if (c.occ.size < 5) return; const md = median([...c.occ.values()]); c.occ.forEach((r, u) => { const x = P.unit.get(u); if (!x.group && r < md * .9) low.push({ ...x, up: Math.min(md - r, r * P.cfg.raise_cap / 100) }); }); });
    if (low.length && P.cfg.raise_cap > 0) add({ code: 'PRICE', title: `Xem lại giá ${low.length} căn thấp hơn giá giữa của toà`, problem: `${low.length} căn có giá thấp hơn giá giữa của cùng toà trên 10%`, evidence: names(low, codes), cause: 'Có thể ký giá cũ lâu chưa điều chỉnh. Cũng có thể do phòng nhỏ hoặc kém hơn: hệ thống chưa có diện tích để loại trừ', solution: `Khi gia hạn, đề nghị tăng tối đa ${P.cfg.raise_cap}% với căn có chất lượng tương đương`,
      revenue_up: sum(low, u => u.up) * 12, how: `Tăng tối đa ${P.cfg.raise_cap}% và không vượt giá giữa, nếu mọi khách đồng ý. Mất quá ${p1(100 - 100 / (1 + P.cfg.raise_cap / 100))} tiền phòng của nhóm này vì khách rời đi thì không còn lợi`, risk: 'Khách rời đi. Một tháng trống mất nhiều hơn phần tăng của cả năm', owner: 'Kinh doanh', due: due(60), kpi: 'AVG_RENT', kpi_base: div(f.rent, f.occ), priority: 'low', confidence: 'Thấp' });
    const fee = bids.map(b => ({ b, n: P.cell(b, end).occ.size, v: div(P.cell(b, end).i_service, P.cell(b, end).occ.size) })).filter(x => x.v !== null), mf = median(fee.map(x => x.v)), lf = fee.filter(x => x.v < mf * .8);
    if (fee.length >= 4 && lf.length) add({ code: 'SERVICE', title: `Xem lại phí dịch vụ ở ${lf.length} toà`, problem: 'Phí dịch vụ mỗi căn thấp hơn mức giữa của các toà trên 20%', evidence: lf.map(x => `${P.name(x.b)}: ${tr(x.v)}`).join('; ') + `. Mức giữa ${tr(mf)}`, cause: 'Có thể phí đã gộp vào giá phòng, hoặc lâu chưa cập nhật', solution: 'So dịch vụ từng toà. Nếu tương đương thì áp dụng mức chung cho hợp đồng mới', revenue_up: sum(lf, x => (mf - x.v) * x.n) * 12, how: 'Chênh lệch với mức giữa × căn có khách × 12 tháng, chỉ đạt đủ khi mọi hợp đồng đã chuyển sang mức mới', risk: 'Khách so tổng chi phí với nơi khác', owner: 'Vận hành', due: due(60), kpi: 'ANC', kpi_base: f.ancillary, priority: 'low', confidence: 'Thấp' });
    const odd = [], R = new Map(); P.D.readings.forEach(r => { if (bids.includes(r.building_id)) { if (!R.has(r.unit)) R.set(r.unit, []); R.get(r.unit).push(r); } });
    R.forEach((l, u) => { const now = l.find(r => r.key === end), old = l.filter(r => r.key < end).map(r => r.kwh), md = median(old); if (now && old.length >= 4 && md > 20 && now.kwh > md * 2 && now.kwh - md > 100 && P.unit.has(u)) odd.push({ ...P.unit.get(u), kwh: now.kwh, md }); });
    if (odd.length) add({ code: 'METER', title: `Kiểm tra điện ở ${odd.length} căn`, problem: `Số điện tháng ${mk1(end)} gấp hơn 2 lần mức giữa của chính căn đó`, evidence: odd.map(u => `${P.name(u.building_id)}/${u.code}: ${Math.round(u.kwh)} kWh, thường ${Math.round(u.md)}`).join('; '), cause: 'Ghi nhầm chỉ số, rò điện, đổi khách hoặc thêm thiết bị', solution: 'Đọc lại đồng hồ trước khi gửi hoá đơn kỳ tới', how: 'Chưa định lượng được', risk: 'Thấp', owner: 'Vận hành', due: due(7), kpi: 'UTIL', kpi_base: f.elec + f.water, priority: 'medium' });
    if (f.exp.elec && !f.gaps.elec && !f.orphan.length && f.elec < f.exp.elec) add({ code: 'ELEC', title: 'Tiền điện thu không đủ bù tiền điện trả', problem: `Thu của khách ${tr(f.elec)}, trả nhà cung cấp ${tr(f.exp.elec)} tháng ${mk1(end)}`, evidence: `Thiếu ${tr(f.exp.elec - f.elec)}`, cause: 'Điện khu vực chung, rò điện hoặc lệch ngày ghi chỉ số', solution: 'Đối chiếu đồng hồ tổng với tổng đồng hồ phòng của từng toà', saving: (f.exp.elec - f.elec) * 12, how: 'Phần thiếu một tháng × 12, mức tối đa nếu khắc phục hết', risk: 'Một phần là điện chung hợp lý', owner: 'Vận hành', due: due(30), kpi: 'UTIL_R', priority: 'high' });
    bids.forEach(b => {
      const x = facts(P, [b], [end]), t = target(P, 'OER', b); if (!x.costOk || !t || !(pct(x.opex, x.revenue) > t[1])) return; const lr = pct(num(x.exp.rent), x.revenue);
      add({ code: 'OER', title: `Giảm chi phí ở ${P.name(b)}`, problem: `Chi phí vận hành bằng ${p1(pct(x.opex, x.revenue))} doanh thu`, evidence: pareto(OP.map(c => ({ name: CAT[c][0], value: num(x.exp[c]) }))).slice(0, 3).map(r => `${r.name} ${p1(r.share)}`).join(', ') + ' tổng chi phí', cause: lr > 50 ? `Tiền thuê toà chiếm ${p1(lr)} doanh thu` : 'Cần xem từng loại chi', solution: lr > 50 ? 'Đàm phán lại giá thuê toà, hoặc tính phương án trả mặt bằng khi hết hạn' : 'Giảm khoản chi lớn nhất có thể kiểm soát', saving: (x.opex - x.revenue * t[0] / 100) * 12, how: `Đưa chi phí về mục tiêu ${t[0]}% doanh thu`, risk: 'Cắt bảo trì có thể làm khách rời đi', owner: 'Ban giám đốc', due: due(90), kpi: 'OER', kpi_base: pct(x.opex, x.revenue), priority: x.net < 0 ? 'high' : 'medium', b });
    });
    const o = { high: 0, medium: 1, low: 2 }; return out.sort((a, b) => o[a.priority] - o[b.priority] || b.profit_up - a.profit_up);
  }

  /* ---------- Độ đầy đủ dữ liệu ---------- */
  function readiness(P, end) {
    const n = P.ids.length, f = facts(P, P.ids, [end]), pr = (g) => P.ids.filter(b => g(P.prof.get(b) || {})).length, act = P.D.contracts.filter(c => c.status === 'active'), gap = (c) => f.cells - uniq((f.gaps[c] || []).map(x => x[0])).length;
    return [['Hoá đơn tháng ' + mk1(end), f.cells, n, 'toà', 'Doanh thu, lấp đầy', 'invoices.html'], ...P.cfg.required_costs.map(c => [`Chi phí ${CAT[c][0].toLowerCase()} tháng ${mk1(end)}`, gap(c), n, 'toà', 'Lợi nhuận, hoà vốn, điểm hiệu quả', c === 'rent' ? 'analytics-setup.html?tab=profile' : 'finance.html']),
      ['Ngày bắt đầu và kết thúc hợp đồng', act.filter(c => c.start && c.end).length, act.length, 'hợp đồng', 'Thời gian thuê, hợp đồng sắp hết hạn', 'contracts.html'], ['Vốn đầu tư', pr(p => p.capex > 0), n, 'toà', 'ROI, hoàn vốn', 'analytics-setup.html?tab=profile'], ['Hạn thuê toà', pr(p => p.model === 'own' || p.lease_end), n, 'toà', 'Cảnh báo hết hạn thuê toà', 'analytics-setup.html?tab=profile'], ['Khu vực và phân khúc', pr(p => p.district && p.segment), n, 'toà', 'Lọc theo khu vực, phân khúc', 'analytics-setup.html?tab=profile'],
      ['Diện tích', P.ids.filter(b => P.prof.get(b)?.area_total > 0 || (P.units.get(b).length && P.units.get(b).every(x => x.area))).length, n, 'toà', 'Doanh thu trên m²', 'analytics-setup.html?tab=profile'], ['Ngân sách năm ' + end.slice(0, 4), budget(P, P.ids, [end]) ? 1 : 0, 1, 'bộ', 'So thực tế với kế hoạch', 'analytics-setup.html?tab=budget'],
      ['Số liệu marketing 3 tháng gần đây', market(P, range(addM(end, -2), addM(end, 1))).n ? 1 : 0, 1, 'bộ', 'CAC, chuyển đổi, ROAS', 'analytics-setup.html?tab=marketing'], ['Khảo sát khách', P.rec('survey').length ? 1 : 0, 1, 'đợt', 'CSAT, NPS', 'analytics-setup.html?tab=marketing'], ['Giá thuê căn tương đồng', rentIndex(P, P.ids, end) ? 1 : 0, 1, 'bộ', 'Chỉ số giá thuê', 'analytics-market.html']]
      .map(([name, have, need, unit, use, href]) => ({ name, have, need, unit, use, href, pct: need ? have / need * 100 : 0 }));
  }

  global.BI = { prepare, facts, compare, period, ctx, kpi, level, target, score, grade, pvm, corr, pareto, budget, forecast, predict, SERIES, simulate, sensitivity, fromActual, PARAMS, alerts, recommend, rentIndex, readiness, vacancies, spells, receivables, activeCon, stay, retention, cohort, invested, market, loanAt, K, KPI, GROUPS, CAT, OP, DEFAULTS, SCORE,
    u: { addM, diffM, range, days, sum, avg, median, uniq, pct, div, tr, p1, dm, mk: mk1, lastDay, num } };
})(window);
