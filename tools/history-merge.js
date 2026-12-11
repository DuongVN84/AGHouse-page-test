/* Ghép dữ liệu Excel nhiều tháng (master-raw-history.js) vào dữ liệu đang có trong PostgreSQL.
   Chạy bởi tools/migrate-history.ps1 trong Chrome ẩn; website không nạp file này.
   Nguyên tắc: chỉ THÊM, không xoá, không ghi đè. Tháng đã có trong database thì chỉ đối chiếu.
   Ngoại lệ duy nhất: resetPaid đưa số "đã thu" chép lại trong database về 0.
   HistoryMerge.run(raw, state, { paid: 'unknown' | 'settled', resetPaid: bool }) → { ops, expect, issues, summary }
   paid chỉ áp dụng khi cột "Thực thu" không dùng được: unknown = chưa thu, settled = coi các tháng trước đã thu đủ. */
(function (global) {
  'use strict';
  const pad = (n) => String(n).padStart(2, '0');
  const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
  const lastDay = (p) => { const [y, m] = p.split('-').map(Number); return `${p}-${pad(new Date(y, m, 0).getDate())}`; };

  // File ghi sai tháng, đã xác định lại bằng chuỗi chỉ số điện (số cũ tháng này = số mới tháng trước). null = không dùng.
  const FIX = [
    [/^441 DBP\/t1\//, '2025-12', 'Nằm ở thư mục t1 nhưng phiếu ghi tháng 12/2025 và chỉ số điện không nối liền với file sau: nhập là tháng 12/2025'],
    [/^441 DBP\/t2\//, '2026-02', 'Phiếu ghi tháng 01/2026, thư mục là t2. Theo chỉ số điện chỉ cách tháng 4 một tháng: nhập là tháng 2/2026'],
    [/^441 DBP\/t3\//, null, 'Phiếu ghi tháng 04/2026 và chỉ số điện giống hệt file t4: là bản khác của tháng 4, không nhập. Thiếu phiếu tháng 3'],
    [/^53 NBH\/t12\//, '2026-12', 'Phiếu ghi tháng 11/2026 nhưng chỉ số điện nối tiếp file t11: nhập là tháng 12/2026'],
    [/^158 XVNT\/thang 3\/DOANH/, null, 'Tháng 3 có 2 file. Dùng "Bản sao" vì lưu sau và có thêm khoản dọn rác, sơn tường'],
    [/^158 XVNT\/Tháng 6\/Bản sao/, null, null], // lý do ghi bên dưới sau khi so tổng
  ];

  // Một nhóm thuê nhiều phòng ("103 104 105"): dòng gộp đã gồm tiền của từng phòng, dòng lẻ chỉ để ghi đồng hồ → bỏ hoá đơn lẻ, giữ chỉ số lẻ.
  // Các tên gộp khác nhau qua từng tháng là cùng một nhóm → dùng tên của tháng mới nhất.
  function groups(M, issues) {
    [...new Set(M.map(m => m.key))].forEach(key => {
      const list = M.filter(m => m.key === key), last = list.flatMap(m => m.t.rooms).filter(r => /\+./.test(r.code)).pop(); if (!last) return;
      list.forEach(m => m.t.rooms.filter(r => /\+./.test(r.code)).forEach(g => {
        const parts = g.code.split('+'), ids = m.t.rooms.filter(r => parts.includes(r.code)).map(r => r.id), gi = m.t.invoices.find(i => i.room_id === g.id), ones = m.t.invoices.filter(i => ids.includes(i.room_id));
        issues.push(['warning', m.t.buildings[0].name, g.code, 'thuê gộp ' + m.period, `Tiền điện dòng gộp ${gi.subtotal_elec}, cộng các phòng lẻ ${ones.reduce((s, i) => s + i.subtotal_elec, 0)}. Chỉ tính hoá đơn gộp ${gi.total}, bỏ ${ones.length} hoá đơn lẻ (${ones.reduce((s, i) => s + i.total, 0)}) để không tính hai lần`]);
        ones.forEach(i => { i.skip = true; }); m.t.utility_readings = m.t.utility_readings.filter(u => u.room_id !== g.id);
        if (g.code !== last.code) gi.other_note = [gi.other_note, `Gồm phòng ${parts.join(', ')}`].filter(Boolean).join('. ');
        g.code = last.code;
      }));
    });
  }

  function months(raw, issues) { // → [{ key, period, path, t: kết quả MasterImport của riêng tháng đó }]
    const out = [], one = (file) => MasterImport.build({ history: true, files: [file] });
    raw.files.forEach(f => {
      if (f.sheets.some(s => s.kind === 'monthly_revenue')) {
        const t = one(f), b = t.buildings[0]; if (!b) { issues.push(['error', '', '', f.path, 'Không đọc được toà nhà']); return; }
        const [m, y] = b.data_period.split('/'), fix = FIX.find(x => x[0].test(f.path.normalize('NFC')));
        if (fix) issues.push(['warning', b.code, '', f.path, fix[2] || 'Tháng 6 có 2 file chỉ khác tổng tiền phòng 7A. Dùng file có tổng đúng bằng các khoản cộng lại']);
        if (fix && !fix[1]) return;
        out.push({ key: b.code, period: fix ? fix[1] : `${y}-${m}`, path: f.path, t });
        return;
      }
      const all = [...new Set(f.sheets.filter(s => s.kind === 'revenue_history').flatMap(s => s.rows.filter(r => r.r > 5).map(r => String(r.c[1]))))].filter(p => /^20(2[6-9]|[3-9]\d)-\d\d$/.test(p)).sort();
      all.forEach(p => { // sổ Bill: tách từng tháng
        const t = one({ ...f, sheets: f.sheets.map(s => s.kind === 'invoice_template' ? s : { ...s, rows: s.rows.filter(r => r.r <= 5 || String(r.c[1]) === p) }).filter(s => s.kind === 'invoice_template' || s.rows.some(r => r.r > 5)) });
        t.buildings.forEach(b => { const rooms = t.rooms.filter(r => r.building_id === b.id), ids = new Set(rooms.map(r => r.id)), on = (l) => l.filter(x => ids.has(x.room_id));
          out.push({ key: b.code, period: p, path: f.path, t: { ...t, buildings: [b], rooms, contracts: on(t.contracts), invoices: on(t.invoices), utility_readings: on(t.utility_readings) } }); });
      });
    });
    return out.sort((a, b) => a.key.localeCompare(b.key) || a.period.localeCompare(b.period));
  }

  function run(raw, state, opt) {
    const issues = [], ops = [], add = (level, b, room, field, msg) => issues.push([level, b, room, field, msg]);
    const M = months(raw, issues); groups(M, issues); const name = (t) => t.name_missing || /^Khách phòng /.test(t.name) ? '' : fold(t.name);
    const S = { b: state.buildings, r: state.rooms, t: state.tenants, c: state.contracts, i: state.invoices, u: state.utility_readings };
    const sum = { periods: {}, rooms: 0, tenants: 0, contracts: 0, invoices: 0, readings: 0, total: 0, paid: 0, matched: 0, differ: 0, skipped: 0 };
    let n = 1; const create = (c, data) => { const id = `h${n++}`; ops.push({ c, op: 'create', id, data }); return id; };

    [...new Set(M.map(m => m.key))].forEach(key => {
      const list = M.filter(m => m.key === key), seen = new Set();
      list.forEach(m => { if (seen.has(m.period)) throw new Error(`Trùng kỳ ${key} ${m.period} ${m.path}`); seen.add(m.period); });
      sum.periods[key] = list.map(m => m.period);
      const newest = list[list.length - 1], nb = newest.t.buildings[0]; let B = S.b.find(b => b.code === key); const fresh = !B;
      if (fresh) { const { id, source, data_period, owner_id, ...d } = nb; B = { id: create('buildings', { ...d, owner_id: '__OWNER__' }), name: nb.name }; }

      // Cột "Thực thu" giống hệt nhau ở mọi tháng → số cũ chép lại, không phải tiền đã thu
      const seq = list.map(m => m.t.invoices.filter(i => i.paid > 0).map(i => i.paid).join()).filter(Boolean), any = seq.length > 0;
      const stale = seq.length > 2 && new Set(seq).size === 1;
      if (stale) add('error', B.name, '', 'thực thu', `Cột "Thực thu" giống hệt nhau ở ${seq.length} tháng: là số chép lại, không dùng làm tiền đã thu`);
      if (stale && opt.resetPaid) S.i.filter(i => String(i.building_id) === String(B.id) && Number(i.paid) > 0).forEach(i => {
        const x = list.find(m => m.period === `${i.year}-${pad(i.month)}`), r = S.r.find(q => String(q.id) === String(i.room_id)), xr = x && x.t.rooms.find(q => fold(q.code) === fold(r.code)), xi = xr && x.t.invoices.find(q => q.room_id === xr.id);
        if (!xi || Number(i.paid) !== xi.paid) return; // đã sửa tay trên website → giữ nguyên
        const paid = opt.paid === 'settled' && x !== list[list.length - 1] ? Number(i.total) : 0;
        if (paid === Number(i.paid)) return;
        ops.push({ c: 'invoices', op: 'update', id: String(i.id), data: { paid, status: paid ? 'paid' : 'draft' } }); sum.reset = (sum.reset || 0) + 1; sum.resetAmount = (sum.resetAmount || 0) + Number(i.paid) - paid;
      });
      else if (!any) add('warning', B.name, '', 'thực thu', 'Excel không ghi số tiền đã thu');
      sum[key] = { stale, any };

      const codes = [...new Set(list.flatMap(m => m.t.rooms.map(r => r.code)))];
      codes.forEach(code => {
        let room = S.r.find(r => String(r.building_id) === String(B.id) && fold(r.code) === fold(code));
        const rec = list.map(m => { // một dòng của phòng trong một tháng
          const r = m.t.rooms.find(x => x.code === code), c = r && m.t.contracts.find(x => x.room_id === r.id), i = r && m.t.invoices.find(x => x.room_id === r.id);
          if (c && i && fold(c && m.t.tenants.find(x => x.id === c.tenant_id).name) === 'trong') { add('warning', B.name, code, 'phòng trống ' + m.period, `Tên khách ghi "Trống" nhưng có tiền ${i.total}: không lập hoá đơn, chỉ nhập chỉ số`); i.skip = true; i.vacant = true; }
          return c && i ? { p: m.period, r, c, i, t: m.t.tenants.find(x => x.id === c.tenant_id), u: m.t.utility_readings.find(x => x.room_id === r.id), v: m.t.vehicles.filter(x => x.contract_id === c.id) } : null;
        }).filter(Boolean);
        const nr = list.slice().reverse().map(m => m.t.rooms.find(r => r.code === code)).find(Boolean);
        if (!room) {
          const now = rec.length && rec[rec.length - 1].p === newest.period;
          const { id, building_id, current_contract_id, ...d } = nr; room = { id: create('rooms', { ...d, building_id: B.id, status: now && fresh ? 'occupied' : 'vacant' }), fresh: true }; sum.rooms++;
          if (!fresh) add('info', B.name, code, 'phòng', 'Phòng chỉ có ở các tháng trước, thêm vào dạng phòng trống');
        }
        const cur = S.c.find(c => String(c.room_id) === String(room.id) && c.status === 'active'), curT = cur && S.t.find(t => String(t.id) === String(cur.tenant_id));

        // Gom các tháng liên tiếp của cùng một khách (đi từ tháng mới nhất về trước)
        const runs = []; let g = curT ? { own: true, name: name(curT), phone: curT.phone, start: cur.start_date, rec: [] } : null; if (g) runs.push(g);
        rec.slice().reverse().filter(x => !x.i.vacant).forEach(x => {
          const nm = name(x.t), ph = x.t.phone, w = (s) => s.split(' ');
          const same = g && (nm && g.name ? nm === g.name || nm.replace(/ /g, '') === g.name.replace(/ /g, '') || (ph && ph === g.phone) || w(nm).every(k => w(g.name).includes(k)) || w(g.name).every(k => w(nm).includes(k))
            : (!nm && !g.name) || (x.c.start_date && x.c.start_date === g.start) || (ph && ph === g.phone));
          if (!same) { g = { name: nm, phone: ph, start: x.c.start_date, rec: [] }; runs.push(g); }
          if (!g.name && nm) g.name = nm; if (!g.phone) g.phone = ph; g.rec.push(x);
        });
        runs.forEach((run, ri) => {
          if (!run.rec.length) return;
          const top = run.rec[0], first = run.rec[run.rec.length - 1]; let tid, cid, live = false;
          const done = run.rec.map(x => S.i.find(z => String(z.room_id) === String(room.id) && `${z.year}-${pad(z.month)}` === x.p)).find(Boolean); // đã nạp lần trước → dùng lại khách cũ
          if (run.own) { tid = cur.tenant_id; cid = cur.id; }
          else if (done) { tid = done.tenant_id; cid = done.contract_id; }
          else {
            live = ri === 0 && room.fresh && fresh && top.p === newest.period;
            const { id, ...td } = top.t; if (run.rec.some(x => name(x.t)) && !name(top.t)) td.name = run.rec.find(x => name(x.t)).t.name;
            tid = create('tenants', { ...td, phone: run.phone || td.phone }); sum.tenants++;
            const { id: _i, room_id, tenant_id, owner_id, start_date, end_date, ...cd } = top.c; let s = start_date, e = end_date;
            if (!live) { // đã chuyển đi: kết thúc ở tháng cuối còn phiếu thu
              if (!s || s > lastDay(first.p)) s = first.p + '-01'; e = lastDay(top.p);
              cd.status = 'ended'; cd.code = `HD-${key}-${code}-${top.p.replace('-', '')}`; cd.duration_months = null;
              cd.note = `Nạp từ Excel: có phiếu thu ${first.p} đến ${top.p}.` + (end_date && end_date !== e ? ` Excel ghi ngày kết thúc ${end_date.split('-').reverse().join('/')}.` : '');
            }
            cid = create('contracts', { ...cd, room_id: room.id, tenant_id: tid, owner_id: '__OWNER__', start_date: s, end_date: e }); sum.contracts++;
            if (live) top.v.forEach(({ id: _v, tenant_id: _t, contract_id: _c, ...v }) => create('vehicles', { ...v, tenant_id: tid, contract_id: cid }));
            else (sum.moves = sum.moves || []).push(`${B.name}/${code}: ${top.t.name} ${first.p}…${top.p}${runs[ri - 1] ? ' → ' + (runs[ri - 1].own ? curT.name : runs[ri - 1].rec[0].t.name) : ''}`);
          }
          run.rec.forEach(x => {
            const [y, m] = x.p.split('-').map(Number), at = (z) => String(z.room_id) === String(room.id) && z.year == y && z.month == m;
            const oldI = S.i.find(at);
            if (oldI) {
              const bad = ['subtotal_rent', 'subtotal_elec', 'subtotal_water', 'subtotal_other', 'total'].filter(k => Math.round(oldI[k] || 0) !== Math.round(x.i[k] || 0));
              if (x.i.skip && oldI.status !== 'cancelled') add('error', B.name, code, 'tính hai lần ' + x.p, `Database đang có hoá đơn lẻ ${oldI.total} trong khi đã có hoá đơn gộp của nhóm: giữ nguyên, cần xem lại`);
              if (bad.length) { sum.differ++; add('warning', B.name, code, 'đối chiếu ' + x.p, 'Khác database, giữ nguyên database: ' + bad.map(k => `${k} ${oldI[k]} / Excel ${x.i[k]}`).join(', ')); } else sum.matched++;
            } else if (!x.i.skip) {
              const { id, contract_id, room_id, tenant_id, building_id, ...d } = x.i, usable = any && !stale;
              d.year = y; d.month = m; d.code = `INV${y}${pad(m)}-${key}-${code}`; d.due_date = `${x.p}-${pad(Math.min(+d.due_date.slice(8), +lastDay(x.p).slice(8)))}`;
              if (!usable) d.paid = opt.paid === 'settled' && x.p < newest.period ? d.total : 0;
              d.status = d.paid >= d.total && d.total > 0 ? 'paid' : d.paid > 0 ? 'partial' : x.p < newest.period ? 'sent' : 'draft';
              create('invoices', { ...d, contract_id: cid, room_id: room.id, tenant_id: tid, building_id: B.id }); sum.invoices++; sum.total += d.total; sum.paid += d.paid;
            }
          });
          run.rec.concat(ri === runs.length - 1 ? rec.filter(x => x.i.vacant) : []).forEach(x => {
            const [y, m] = x.p.split('-').map(Number), oldU = S.u.find(z => String(z.room_id) === String(room.id) && z.year == y && z.month == m);
            if (!oldU && x.u) {
              const { id, room_id, ...u } = x.u;
              if (u.elec_start === null || u.elec_end === null || u.elec_end < u.elec_start) { sum.skipped++; add('warning', B.name, code, 'chỉ số ' + x.p, `Chỉ số điện không hợp lệ (${u.elec_start} → ${u.elec_end}), không nhập chỉ số; hoá đơn vẫn nhập`); }
              else { create('utility_readings', { ...u, year: y, month: m, room_id: room.id }); sum.readings++; }
            }
          });
        });
        // Ngày hợp đồng đang thiếu trong database nhưng bản _verify đã sửa → bổ sung
        const z = rec.find(x => x.p === newest.period);
        if (cur && z && runs[0].rec[0] === z) {
          const d = {}; ['start_date', 'end_date'].forEach(k => {
            if (!cur[k] && z.c[k]) d[k] = z.c[k]; else if (cur[k] && z.c[k] && cur[k] !== z.c[k]) add('info', B.name, code, k === 'start_date' ? 'ngày bắt đầu' : 'ngày kết thúc', `Database ${cur[k]}, Excel ${z.c[k]}: giữ nguyên database`); });
          if (Object.keys(d).length) { ops.push({ c: 'contracts', op: 'update', id: String(cur.id), data: d }); sum.dates = (sum.dates || 0) + 1; }
        }
        // Chỉ số lặp lại nguyên xi so với tháng trước
        rec.forEach((x, k) => { const p = rec[k - 1]; if (p && x.u && p.u && x.u.elec_end > x.u.elec_start && x.u.elec_start === p.u.elec_start && x.u.elec_end === p.u.elec_end) add('error', B.name, code, 'chỉ số ' + x.p, `Chỉ số điện chép nguyên của ${p.p} (${x.u.elec_start} → ${x.u.elec_end})`); });
      });
    });
    const all = (c) => ops.filter(o => o.c === c && o.op === 'create');
    const f = (c) => state[c].length + all(c).length, add$ = (k) => state.invoices.reduce((s, i) => s + Number(i[k] || 0), 0) - (k === 'paid' ? sum.resetAmount || 0 : 0) + all('invoices').reduce((s, o) => s + Number(o.data[k] || 0), 0);
    return { ops, issues, summary: sum, expect: [f('buildings'), f('rooms'), f('tenants'), f('contracts'), f('vehicles'), f('utility_readings'), f('invoices'), add$('total'), add$('paid')].join('|') };
  }
  global.HistoryMerge = { run, months };
})(window);
