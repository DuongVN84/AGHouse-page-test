/* Giao diện dùng chung của các trang Phân tích (window.BU): bộ lọc, thẻ chỉ số, biểu đồ, form nhập. Không thư viện.
   Cần nạp trước: aghouse.js, finance.js, analytics.js. Số liệu chỉ lấy từ BI, file này không tự tính chỉ số nào. */
(function (global) {
  'use strict';
  const $ = (id) => document.getElementById(id), esc = (s) => AG.esc(String(s ?? '')), U = BI.u, KEY = 'ag_bi_filter';
  const C = { main: '#3A7A3A', second: '#C98A1E', up: '#2F78A8', down: '#C4673F', grey: '#86837B' }; // up/down phân biệt được khi mù màu đỏ–lục, và luôn kèm hướng cột + nhãn
  const n1 = (v) => v.toLocaleString('vi-VN', { maximumFractionDigits: 1 }).replace('-', '−'), vnd = (v) => AG.fmt.vnd(Math.round(v)).replace('-', '−');
  const fmt = (v, unit, full) => v === null || v === undefined ? '–' : unit === '₫' ? (full ? vnd(v) : U.tr(v)) : unit === '%' ? U.p1(v) : unit ? `${n1(v)} ${unit}` : n1(v);
  const LV = { good: ['pill--green', '✓ Đạt mục tiêu'], warn: ['pill--amber', '! Cần theo dõi'], bad: ['pill--red', '▲ Nghiêm trọng'] };
  const pill = (lv, text) => LV[lv] ? `<span class="pill ${LV[lv][0]}">${esc(text || LV[lv][1])}</span>` : '';
  const err = (e) => AG.toast(e.error?.message || e.message || 'Có lỗi xảy ra', 'error');
  const none = (title, text, href, cta) => `<div class="bi-none"><b>${esc(title)}</b>${text ? `<span>${esc(text)}</span>` : ''}${href ? `<a href="${esc(href)}">${esc(cta)}</a>` : ''}</div>`;

  /* ---------- Bộ lọc ---------- */
  let P = null, S = { type: 'month', end: '', bid: '', area: '', seg: '' }, opt = null;
  const TYPES = { month: 'Tháng', quarter: 'Quý', ytd: 'Luỹ kế năm', ttm: '12 tháng gần nhất', year: 'Cả năm' };
  function resolve() {
    const ok = (b) => { const p = P.prof.get(b) || {}; return (!S.bid || S.bid === b) && (!S.area || p.district === S.area) && (!S.seg || p.segment === S.seg); };
    const bids = P.ids.filter(ok), per = BI.period(S.type, S.end); return { ...S, bids, per, all: bids.length === P.ids.length, name: S.bid ? P.name(S.bid) : bids.length === P.ids.length ? 'Toàn doanh nghiệp' : `${bids.length} toà đã lọc` };
  }
  function drawFilter() {
    const el = $('filter'); if (!el) return; const val = (k) => U.uniq(P.ids.map(b => P.prof.get(b)?.[k]).filter(Boolean)).sort(), o = (l, s) => l.map(([v, t]) => `<option value="${esc(v)}" ${v === s ? 'selected' : ''}>${esc(t)}</option>`).join(''), f = (k, n, h) => `<label class="field"><span class="field__label">${n}</span><select class="field__select" data-f="${k}">${h}</select></label>`, areas = val('district'), segs = val('segment');
    el.className = 'card rp-filter no-print'; el.innerHTML = (opt.period === false ? '' : f('type', 'Kỳ báo cáo', o(Object.entries(TYPES), S.type)) + f('end', S.type === 'month' ? 'Tháng' : 'Đến tháng', o(P.keys.slice().reverse().map(k => [k, 'Tháng ' + U.mk(k) + (P.coverage(k) < .999 ? ` (mới có ${Math.round(P.coverage(k) * 100)}%)` : '')]), S.end)))
      + f('bid', 'Toà nhà', o([['', 'Tất cả toà nhà'], ...P.D.buildings.map(b => [b.id, b.name])], S.bid)) + (areas.length ? f('area', 'Khu vực', o([['', 'Tất cả'], ...areas.map(x => [x, x])], S.area)) : '') + (segs.length ? f('seg', 'Phân khúc', o([['', 'Tất cả'], ...segs.map(x => [x, x])], S.seg)) : '');
    el.onchange = (e) => { S[e.target.dataset.f] = e.target.value; if (e.target.dataset.f === 'bid') S.area = S.seg = ''; else if (['area', 'seg'].includes(e.target.dataset.f)) S.bid = ''; go(); };
  }
  function go() { try { sessionStorage.setItem(KEY, JSON.stringify(S)); } catch (_) { /* bộ nhớ phiên bị chặn: chỉ mất việc nhớ bộ lọc */ } drawFilter(); opt.render(P, resolve()); }
  async function reload() { P = BI.prepare((await AG.api('/analytics/data')).data); return P; }
  /* start({ render(P, S), period: false nếu không cần chọn kỳ }) */
  async function start(o) {
    opt = o; try { await reload(); } catch (e) { const m = $('main'); if (m) m.innerHTML = none('Không tải được số liệu', e.error?.message || e.message); return; }
    if (!P.ids.length || !P.keys.length) { const m = $('main'); if (m) { m.innerHTML = none('Chưa có số liệu để phân tích', 'Cần có toà nhà, phòng và hoá đơn trước.', 'invoices.html', 'Mở trang Hoá đơn'); if (!o.empty) return; } }
    try { S = { ...S, ...JSON.parse(sessionStorage.getItem(KEY) || '{}') }; } catch (_) { /* dữ liệu lọc cũ hỏng: dùng mặc định */ }
    if (!TYPES[S.type]) S.type = 'month'; if (!P.keys.includes(S.end)) S.end = P.latest; if (!P.ids.includes(S.bid)) S.bid = ''; ['area', 'seg'].forEach((k, i) => { const f = ['district', 'segment'][i]; if (S[k] && !P.ids.some(b => P.prof.get(b)?.[f] === S[k])) S[k] = ''; });
    go(); let t, w = innerWidth; addEventListener('resize', () => { if (innerWidth === w) return; w = innerWidth; clearTimeout(t); t = setTimeout(() => opt.render(P, resolve()), 200); });
  }
  const refresh = async () => { await reload(); go(); };

  /* ---------- Thẻ chỉ số ---------- */
  function delta(x, code) { // so kỳ trước trên cùng các toà có dữ liệu hai kỳ
    const same = x.bids.filter(b => [...x.per.prev, ...x.per.keys].every(k => x.P.cell(b, k).has)); if (!same.length) return null;
    const a = BI.kpi(BI.ctx(x.P, same, { ...x.per, keys: x.per.prev }), code), b = BI.kpi(BI.ctx(x.P, same, x.per), code); if (a.v === null || b.v === null) return null;
    const rate = b.unit === '%', part = same.length < x.bids.length; if (!rate && !a.v) return null; const p = rate ? b.v - a.v : (b.v - a.v) / Math.abs(a.v) * 100;
    return { d: p, text: Math.abs(p) < .05 ? 'Không đổi' : `${p > 0 ? '+' : ''}${rate ? n1(p) + ' điểm %' : U.p1(p)}`, part };
  }
  const NOW = ['MRR', 'ARR', 'VAC_DAYS', 'ALOS', 'LEASE_TIME', 'BAD', 'GROWTH', 'YOY', 'GROWTH3', 'YTD', 'TTM', 'RETENTION', 'CHURN', 'AR', 'NPV', 'RENEW']; // không so kỳ trước: đã là so sánh, hoặc là trạng thái hôm nay
  function card(x, code) {
    const k = BI.kpi(x, code), d = NOW.includes(code) || k.v === null ? null : delta(x, code), lv = BI.level(k);
    return `<div class="kpi-card" title="${esc(`${k.vi} (${k.en}): ${k.formula}`)}"><div class="kpi-label">${esc(k.vi)}</div>${k.v === null ? `<div class="bi-miss">Chưa đủ dữ liệu</div><div class="kpi-sub">${esc(k.why)}</div>`
      : `<div class="kpi-value" ${k.unit === '₫' ? `title="${esc(vnd(k.v))}"` : ''}>${esc(fmt(k.v, k.unit))}</div><div class="kpi-sub">${[lv && pill(lv), k.t?.[0] != null && `Mục tiêu ${k.dir < 0 ? '≤' : '≥'} ${esc(fmt(k.t[0], k.unit))}`, d && `${esc(d.text)} so với ${esc(x.per.vs)}${d.part ? ' (các toà đủ dữ liệu hai kỳ)' : ''}`].filter(Boolean).join('<br>')}</div>`}</div>`;
  }
  const cards = (x, codes) => `<div class="kpi-grid kpi-grid--4">${codes.map(c => card(x, c)).join('')}</div>`;

  /* ---------- Biểu đồ ---------- */
  function ticks(lo, hi, n = 4) { if (hi === lo) { hi += Math.abs(hi) * .05 || 1; lo -= Math.abs(lo) * .05; } const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 2.5, 5, 10].find(k => k * p >= raw) * p, out = []; for (let v = Math.floor(lo / s) * s; v < hi + s * .999; v += s) out.push(v); return out; }
  /* line(el, { labels, series: [{ name, color, values, dash, lo, hi }], fmt, axis, zero, min, max }) — rê chuột hoặc phím ← → để xem số. null = đứt nét */
  function line(el, { labels, series, fmt: f, axis = f, zero = false, min = -Infinity, max = Infinity }) {
    const all = series.flatMap(s => [...s.values, ...(s.lo || []), ...(s.hi || [])]).filter(v => v !== null && v !== undefined); if (!all.length) { el.innerHTML = none('Chưa có số liệu'); return; }
    const W = Math.max(260, el.clientWidth || 600), H = 230, L = 56, R = 14, T = 12, B = 26, tk = ticks(Math.max(min, Math.min(...all, ...(zero ? [0] : []))), Math.min(max, Math.max(...all, ...(zero ? [0] : [])))).filter(v => v <= max + 1e-9 && v >= min - 1e-9), y0 = Math.min(tk[0], ...all), y1 = Math.max(tk[tk.length - 1], ...all), n = labels.length;
    const X = (i) => n < 2 ? (L + W - R) / 2 : L + i * (W - L - R) / (n - 1), Y = (v) => T + (y1 - v) / (y1 - y0 || 1) * (H - T - B), step = Math.max(1, Math.ceil(n * 52 / (W - L - R)));
    const path = (vs) => { let p = '', on = false; vs.forEach((v, i) => { if (v === null || v === undefined) { on = false; return; } p += `${on ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`; on = true; }); return p; };
    const band = (s) => { const i = s.lo.map((v, j) => v === null || v === undefined ? -1 : j).filter(j => j >= 0); return i.length ? `<path d="M${i.map(j => `${X(j).toFixed(1)} ${Y(s.hi[j]).toFixed(1)}`).join('L')}L${i.slice().reverse().map(j => `${X(j).toFixed(1)} ${Y(s.lo[j]).toFixed(1)}`).join('L')}Z" fill="${s.color}" opacity=".14"/>` : ''; };
    const lone = (s) => s.values.map((v, i) => v !== null && v !== undefined && (s.values[i - 1] ?? null) === null && (s.values[i + 1] ?? null) === null ? `<circle cx="${X(i)}" cy="${Y(v)}" r="4" fill="${s.color}"/>` : '').join('');
    el.className = 'bi-line'; el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" tabindex="0" role="img" aria-label="${esc(series.map(s => { const l = s.values.map((v, i) => [v, i]).filter(x => x[0] !== null && x[0] !== undefined); return l.length ? `${s.name}: từ ${f(l[0][0])} (${labels[l[0][1]]}) đến ${f(l[l.length - 1][0])} (${labels[l[l.length - 1][1]]})` : s.name; }).join('; '))}">
      ${tk.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--border-soft)"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${esc(axis(v))}</text>`).join('')}
      ${labels.map((l, i) => (n - 1 - i) % step ? '' : `<text x="${X(i)}" y="${H - 6}" text-anchor="${i === n - 1 && n > 1 ? 'end' : 'middle'}">${esc(l)}</text>`).join('')}
      ${series.filter(s => s.lo).map(band).join('')}${series.map(s => `<path d="${path(s.values)}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" ${s.dash ? 'stroke-dasharray="5 5"' : ''}/>${lone(s)}`).join('')}<g class="bi-cross"></g></svg><div class="bars__tip" hidden></div>`;
    const svg = el.querySelector('svg'), g = el.querySelector('.bi-cross'), tip = el.querySelector('.bars__tip'); let at = n - 1;
    const show = (i) => {
      at = i; const l = series.filter(s => (s.values[i] ?? null) !== null); g.innerHTML = `<line x1="${X(i)}" x2="${X(i)}" y1="${T}" y2="${H - B}" stroke="var(--concrete-400)"/>` + l.map(s => `<circle cx="${X(i)}" cy="${Y(s.values[i])}" r="4.5" fill="${s.color}" stroke="#fff" stroke-width="2"/>`).join('');
      tip.innerHTML = `<strong>${esc(labels[i])}</strong>${l.length ? l.map(s => `<div><i style="background:${s.color}"></i>${esc(s.name)}<b>${esc(f(s.values[i]))}</b></div>${(s.lo?.[i] ?? null) !== null ? `<div>Khoảng 80%<b>${esc(f(s.lo[i]))} – ${esc(f(s.hi[i]))}</b></div>` : ''}`).join('') : '<div>Chưa đủ dữ liệu</div>'}`;
      tip.hidden = false; tip.style.top = '0'; const w = tip.offsetWidth; tip.style.left = Math.max(0, X(i) + w + 16 > W ? X(i) - w - 12 : X(i) + 12) + 'px';
    }, hide = () => { tip.hidden = true; g.innerHTML = ''; };
    svg.onpointermove = (e) => { const r = svg.getBoundingClientRect(); show(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) * W / r.width - L) / ((W - L - R) / Math.max(1, n - 1)))))); };
    svg.onpointerleave = hide; svg.onfocus = () => svg.matches(':focus-visible') && show(at); svg.onblur = hide; svg.onkeydown = (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); show(Math.max(0, Math.min(n - 1, at + d))); } };
  }
  /* hbars(el, [{ name, value, color, note }], fmt) — cột ngang; có số âm thì trục 0 nằm giữa */
  function hbars(el, rows, f, empty = 'Chưa có số liệu') {
    if (!rows.length) { el.innerHTML = none(empty); return; } const neg = rows.some(r => r.value < 0), m = Math.max(...rows.map(r => Math.abs(r.value))) || 1;
    el.className = 'hbars' + (neg ? ' hbars--div' : ''); el.innerHTML = rows.map(r => { const w = Math.abs(r.value) / m * (neg ? 50 : 100); return `<div class="hbars__r" title="${esc(`${r.name}: ${f(r.value)}${r.note ? ' · ' + r.note : ''}`)}"><span>${r.href ? `<a href="${esc(r.href)}">${esc(r.name)}</a>` : esc(r.name)}</span><i><b class="${r.value < 0 ? 'is-neg' : ''}" style="width:${w.toFixed(1)}%;${neg ? (r.value < 0 ? `right:50%` : `left:50%`) : 'left:0'};background:${r.color || (neg ? (r.value < 0 ? C.down : C.up) : C.main)}"></b></i><em>${esc(f(r.value))}${r.note ? `<small>${esc(r.note)}</small>` : ''}</em></div>`; }).join('');
  }
  // Cột hai phía cho phân tích độ nhạy: rows = [{ name, lo, hi }]
  function tornado(el, rows, f) {
    const m = Math.max(...rows.flatMap(r => [Math.abs(r.lo), Math.abs(r.hi)])) || 1, bar = (v, c, t) => `<b title="${esc(`${t}: ${f(v)}`)}" class="${v < 0 ? 'is-neg' : ''}" style="width:${(Math.abs(v) / m * 50).toFixed(1)}%;${v < 0 ? 'right' : 'left'}:50%;background:${c}"></b>`;
    el.className = 'hbars hbars--div hbars--two'; el.innerHTML = rows.map(r => `<div class="hbars__r"><span>${esc(r.name)}</span><i>${bar(r.lo, C.second, 'Giảm')}${bar(r.hi, C.up, 'Tăng')}</i><em>${esc(f(r.lo))}<small>${esc(f(r.hi))}</small></em></div>`).join('');
  }
  const legend = (series) => series.map(s => `<span><i style="background:${s.color}${s.dash ? ';opacity:.6' : ''}"></i>${esc(s.name)}</span>`).join('');
  const table = (heads, rows, cls = 'num') => `<div class="table-wrap" style="margin:0"><table class="data ${cls}"><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr ${r.cls ? `class="${r.cls}"` : ''}>${(r.cells || r).map(c => `<td>${c}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${heads.length}">${none('Chưa có dữ liệu')}</td></tr>`}</tbody></table></div>`;
  const box = (title, body, right = '', cls = '') => `<div class="card ${cls}"><div class="fin-head"><h3>${esc(title)}</h3>${right}</div>${body}</div>`;

  /* ---------- Form nhập ----------
     fields: [{ k, label, type: money|num|date|month|select|text|area|url, opts: [[v, tên]], req, hint, wide }] */
  const money = (s) => { const d = String(s ?? '').replace(/\D/g, ''); return d ? Number(d) : null; };
  function input(f, v) {
    const a = `name="${f.k}" ${f.req ? 'required' : ''} class="field__${f.type === 'select' ? 'select' : f.type === 'area' ? 'textarea' : 'input'}"`, x = v ?? '';
    const c = f.type === 'select' ? `<select ${a}>${f.opts.map(([o, t]) => `<option value="${esc(o)}" ${String(o) === String(x) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>` : f.type === 'area' ? `<textarea ${a} rows="2" maxlength="2000">${esc(x)}</textarea>`
      : f.type === 'money' ? `<input ${a} inputmode="numeric" data-money autocomplete="off" value="${x === '' ? '' : esc(Math.round(x).toLocaleString('vi-VN'))}"/>` : `<input ${a} type="${{ num: 'number', date: 'date', month: 'month', url: 'url' }[f.type] || 'text'}" ${f.type === 'num' ? 'step="any"' : ''} ${f.list ? `list="${f.list}"` : ''} maxlength="500" value="${esc(x)}"/>`;
    return `<label class="field" ${f.wide || f.type === 'area' ? 'style="grid-column:1/-1"' : ''}><span class="field__label">${esc(f.label)}${f.req ? ' <span class="req">*</span>' : ''}</span>${c}${f.hint ? `<span class="field__hint">${esc(f.hint)}</span>` : ''}</label>`;
  }
  const readForm = (form, fields) => Object.fromEntries(fields.map(f => { const v = form.elements[f.k].value.trim(); return [f.k, v === '' ? (['money', 'num', 'date'].includes(f.type) ? null : '') : f.type === 'money' ? money(v) : f.type === 'num' ? Number(v) : v]; }));
  document.addEventListener('input', (e) => { if (!e.target.matches?.('[data-money]')) return; const n = money(e.target.value); e.target.value = n === null ? '' : n.toLocaleString('vi-VN'); });
  function form({ title, fields, value = {}, note, save, ok = 'Lưu' }) {
    let m = $('biModal'); if (!m) { m = document.createElement('div'); m.className = 'modal'; m.id = 'biModal'; document.body.append(m); }
    m.innerHTML = `<div class="modal__dialog" style="max-width:720px" role="dialog" aria-modal="true" aria-labelledby="biT"><div class="modal__head"><h3 id="biT">${esc(title)}</h3><button type="button" class="modal__close" aria-label="Đóng">×</button></div>${note ? `<p class="cell-muted" style="margin-bottom:12px">${esc(note)}</p>` : ''}<form novalidate><div class="form-grid form-grid--2">${fields.map(f => input(f, value[f.k])).join('')}</div><div class="form-actions"><button type="button" class="btn btn--ghost" data-x>Huỷ</button><button class="btn btn--primary">${esc(ok)}</button></div></form></div>`;
    const close = () => AG.closeModal('biModal'), fm = m.querySelector('form'), back = document.activeElement; m.querySelector('.modal__close').onclick = m.querySelector('[data-x]').onclick = () => { close(); back?.focus?.(); }; m.onkeydown = (e) => { if (e.key === 'Escape') close(); };
    fm.onsubmit = async (e) => { e.preventDefault(); const bad = fields.find(f => f.req && !fm.elements[f.k].value.trim()) || fields.find(f => !fm.elements[f.k].validity.valid); if (bad) { fm.elements[bad.k].focus(); return AG.toast(`Kiểm tra lại ô "${bad.label}"`, 'error'); } const b = fm.querySelector('.btn--primary'); b.disabled = true; try { await save(readForm(fm, fields)); close(); } catch (x) { err(x); } finally { b.disabled = false; } };
    AG.openModal('biModal'); fm.querySelector('input,select,textarea')?.focus();
  }
  const put = (kind, building_id, data, id) => AG.api(id ? `/analytics/records/${encodeURIComponent(id)}` : '/analytics/records', { method: id ? 'PUT' : 'POST', body: id ? { data } : { kind, building_id, data } });
  async function del(id, what, items) { if (!await AG.confirmDelete({ what, items })) return; try { await AG.api(`/analytics/records/${encodeURIComponent(id)}`, { method: 'DELETE', confirmed: true }); AG.toast('Đã xoá', 'success'); await refresh(); } catch (e) { err(e); } }
  function tabs(el, list, cur, on) { el.className = 'tabs no-print bi-tabs'; el.setAttribute('role', 'tablist'); el.innerHTML = Object.entries(list).map(([k, t]) => `<button type="button" role="tab" aria-selected="${k === cur}" class="tab ${k === cur ? 'is-on' : ''}" data-t="${k}">${esc(t)}</button>`).join(''); el.onclick = (e) => { const t = e.target.closest('[data-t]'); if (t) on(t.dataset.t); }; }
  // Ghi chú độ phủ: kỳ có toà chưa lập hoá đơn thì phải nói rõ
  function coverage(f) { return !f.noInv.length ? '' : `<div class="banner banner--warning" style="margin-bottom:14px"><div><strong>Số liệu kỳ này chưa đủ.</strong> Mới có hoá đơn cho ${f.cells}/${f.want} lượt toà × tháng. Thiếu: ${esc(Object.entries(f.noInv.reduce((o, [b, k]) => { (o[P.name(b)] = o[P.name(b)] || []).push(U.mk(k)); return o; }, {})).slice(0, 6).map(([n, l]) => `${n} (${l.length > 3 ? l.length + ' tháng' : l.join(', ')})`).join(', '))}. Phần thiếu không được tính là phòng trống.</div></div>`; }
  global.BU = { $, esc, C, fmt, n1, vnd, pill, LV, err, none, start, refresh, get P() { return P; }, state: () => resolve(), set: (o) => { Object.assign(S, o); go(); }, card, cards, delta, line, hbars, tornado, legend, table, box, form, input, readForm, money, put, del, tabs, coverage, TYPES };
})(window);
