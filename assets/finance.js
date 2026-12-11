/* Dùng chung cho các trang Thu chi: kỳ tháng, màu, biểu đồ cột và vòng (không thư viện). */
(function (global) {
  'use strict';
  // Màu theo loại chi (cố định, không đổi theo thứ hạng). Đã kiểm tra phân biệt được với người mù màu; "Khác" dùng màu trung tính.
  const COLORS = { income: '#3A7A3A', expense: '#C98A1E', cats: { elec: '#C4673F', water: '#2F78A8', labor: '#B88A1C', repair: '#8E5BA6', supplies: '#4F8A3F', rent: '#C2557F', marketing: '#4450C8', interest: '#8A3214', tax: '#C24FC4', capex: '#842084', unusual: '#CC2B2B', other: '#86837B' } };
  const pad = (n) => String(n).padStart(2, '0'), iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = iso(new Date()), thisMonth = today.slice(0, 7);
  const add = (key, n) => { const [y, m] = key.split('-').map(Number); return iso(new Date(y, m - 1 + n, 1)).slice(0, 7); };
  const label = (key) => { const [y, m] = key.split('-'); return `Tháng ${+m}/${y}`; };
  const bounds = (key) => { const [y, m] = key.split('-').map(Number); return [`${key}-01`, iso(new Date(y, m, 0))]; };
  // Danh sách <option> từ tháng mới nhất về trước
  const options = (sel, from = add(thisMonth, -35), to = add(thisMonth, 1)) => {
    const out = []; if (sel < from) from = sel; if (sel > to) to = sel;
    for (let k = to; k >= from; k = add(k, -1)) out.push(`<option value="${k}" ${k === sel ? 'selected' : ''}>${label(k)}</option>`);
    return out.join('');
  };
  // Số tiền gọn cho trục và biểu đồ: 1,2 tỷ · 198 tr · 500 k
  const short = (n) => {
    const a = Math.abs(n), f = (v, u) => v.toLocaleString('vi-VN', { maximumFractionDigits: v < 10 ? 1 : 0 }) + u;
    return (n < 0 ? '−' : '') + (a >= 1e9 ? f(a / 1e9, ' tỷ') : a >= 1e6 ? f(a / 1e6, ' tr') : a >= 1e3 ? f(a / 1e3, ' k') : f(a, ''));
  };
  function nice(max) { // mốc trục tròn số, 4 khoảng
    if (!(max > 0)) return 0; const p = 10 ** Math.floor(Math.log10(max / 4)), s = [1, 2, 2.5, 5, 10].find(k => k * p * 4 >= max); return s * p * 4;
  }

  /* bars(el, { keys: ['2026-12'], series: [{ name, color, values }], fmt, axis, caps }) — cột theo tháng, rê chuột hoặc bấm Tab để xem số */
  function bars(el, { keys, series, fmt, axis = short, caps = false }) {
    const top = nice(Math.max(0, ...series.flatMap(s => s.values))), many = new Set(keys.map(k => k.slice(0, 4))).size > 1;
    const step = Math.max(1, Math.ceil(30 / (((el.clientWidth || 600) - 48) / keys.length))), lab = (i) => (keys.length - 1 - i) % step === 0; // chỗ hẹp thì bỏ bớt nhãn tháng
    const ticks = top ? [4, 3, 2, 1, 0] : [0];
    el.className = 'bars'; el.innerHTML = `<div class="bars__y" aria-hidden="true">${ticks.map(t => `<span style="bottom:${t * 25}%">${AG.esc(axis(top * t / 4))}</span>`).join('')}</div>
      <div class="bars__plot">${ticks.map(t => `<i class="bars__grid" style="bottom:${t * 25}%"></i>`).join('')}
      ${keys.map((k, i) => `<div class="bars__c" tabindex="0" role="img" data-i="${i}" aria-label="${AG.esc(label(k) + ': ' + series.map(s => `${s.name} ${fmt(s.values[i])}`).join(', '))}">
        ${series.map(s => `<b style="height:${top ? Math.max(s.values[i] > 0 ? 1 : 0, s.values[i] / top * 100) : 0}%;background:${s.color}">${caps && s.values[i] > 0 ? `<em>${AG.esc(AG.fmt.num(Math.round(s.values[i])))}</em>` : ''}</b>`).join('')}
        <span class="bars__x ${k === thisMonth ? 'is-now' : ''}">${lab(i) ? `T${+k.slice(5)}${many && (i < step || keys[i - step].slice(0, 4) !== k.slice(0, 4)) ? `<br>${k.slice(0, 4)}` : ''}` : ''}</span></div>`).join('')}
      <div class="bars__tip" hidden></div></div>`;
    const tip = el.querySelector('.bars__tip'), plot = el.querySelector('.bars__plot');
    const show = (e) => {
      const c = e.target.closest('.bars__c'); if (!c) return; const i = +c.dataset.i;
      tip.innerHTML = `<strong>${label(keys[i])}</strong>${series.map(s => `<div><i style="background:${s.color}"></i>${AG.esc(s.name)}<b>${AG.esc(fmt(s.values[i]))}</b></div>`).join('')}`; tip.hidden = false;
      const mid = c.offsetLeft + c.offsetWidth / 2; tip.style.left = Math.max(0, Math.min(plot.clientWidth - tip.offsetWidth, mid - tip.offsetWidth / 2)) + 'px';
    };
    const hide = () => { tip.hidden = true; };
    el.onmouseover = show; plot.addEventListener('focusin', show); plot.addEventListener('focusout', hide); el.onmouseleave = hide;
  }
  const legend = (series) => series.map(s => `<span><i style="background:${s.color}"></i>${AG.esc(s.name)}</span>`).join('');

  /* donut(el, [{ name, value, color }], chữ giữa, chữ nhỏ) — số liệu chi tiết nằm ở danh sách bên cạnh */
  function donut(el, parts, big, small) {
    const R = 42, C = 2 * Math.PI * R, sum = parts.reduce((s, p) => s + p.value, 0), on = parts.filter(p => p.value > 0), gap = on.length > 1 ? 2 : 0; let pos = 0;
    el.innerHTML = `<svg viewBox="0 0 110 110" role="img" aria-label="${AG.esc(sum ? on.map(p => `${p.name} ${Math.round(p.value / sum * 100)}%`).join(', ') : 'Chưa có khoản chi')}">
      <circle cx="55" cy="55" r="${R}" fill="none" stroke="var(--concrete-200)" stroke-width="${sum ? 0 : 12}"/>
      ${on.map(p => { const len = p.value / sum * C, s = `<circle cx="55" cy="55" r="${R}" fill="none" stroke="${p.color}" stroke-width="12" stroke-dasharray="${Math.max(.8, len - gap)} ${C}" stroke-dashoffset="${-pos}" transform="rotate(-90 55 55)"><title>${AG.esc(`${p.name}: ${AG.fmt.vnd(p.value)}`)}</title></circle>`; pos += len; return s; }).join('')}
      <text x="55" y="55" text-anchor="middle" font-size="13" font-weight="800" fill="var(--text-900)">${AG.esc(big)}</text><text x="55" y="68" text-anchor="middle" font-size="8.5" fill="var(--text-500)">${AG.esc(small)}</text></svg>`;
  }

  // Thu nhỏ ảnh hoá đơn trước khi lưu (cạnh dài tối đa 1600px, JPEG)
  async function photo(file) {
    let img; try { img = await createImageBitmap(file); } catch (_) { throw new Error('Không đọc được ảnh này. Hãy chọn ảnh JPG hoặc PNG.'); }
    const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', .8);
  }
  global.Fin = { COLORS, today, thisMonth, add, label, bounds, options, short, bars, legend, donut, photo };
})(window);
