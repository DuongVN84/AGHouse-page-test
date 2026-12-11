/* ============================================================
   AG^House.vn — MockDB (dùng localStorage thay cho REST API)
   Để site chạy được trên GitHub Pages (static) mà vẫn có UI động.
   Khi tích hợp backend thật (Laravel), chỉ cần thay file này.
   ============================================================ */
(function (global) {
  'use strict';

  const PFX = 'aghouse_mock:';
  // Có máy chủ PostgreSQL (server/client.js) → lưu ở DB; không có (GitHub Pages) → localStorage
  const DB = global.AG_DB || null;
  // memo: bộ nhớ đệm chỉ bật trong một lần tính chỉ đọc (withMemo), để không parse lại JSON cho từng hoá đơn
  let memo = null;
  const readRaw = (k) => { if (DB) return DB.read(k); try { return JSON.parse(localStorage.getItem(PFX + k)); } catch(_) { return null; } };
  const read = (k) => { if (!memo) return readRaw(k); if (!(k in memo)) memo[k] = readRaw(k); return memo[k]; };
  const write = (k, v) => { memo = null; return DB ? DB.write(k, v) : localStorage.setItem(PFX + k, JSON.stringify(v)); };
  const withMemo = (fn) => { memo = {}; try { return fn(); } finally { memo = null; } };
  const uid = (p) => (p || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  /* ---------- Master data từ Excel (assets/master-raw.js + master-import.js) ---------- */
  // Nguồn dữ liệu hiện tại: 'excel:<thời điểm export>' hoặc 'demo'
  function dataSource() {
    return (global.AG_MASTER_RAW && global.MasterImport)
      ? 'excel:' + global.AG_MASTER_RAW.exported_at + ':v' + (global.MasterImport.VERSION || 1) : 'demo';
  }
  function seedFromMaster() {
    let m;
    try { m = global.MasterImport.build(global.AG_MASTER_RAW); }
    catch (e) { console.error('[AG^House] Lỗi nhập master data, dùng dữ liệu demo:', e); return false; }
    ['buildings', 'rooms', 'tenants', 'contracts', 'vehicles', 'tamtru_records', 'utility_readings', 'invoices']
      .forEach(k => write(k, m[k] || []));
    write('owners', [{ id: 1, name: 'An Gia', phone: '', email: '' }]);
    write('import_report', m.report);
    const elec = m.buildings.map(b => b.elec_price).filter(Boolean);
    const water = m.buildings.map(b => b.water_price).filter(Boolean);
    const common = (arr, d) => arr.length ? arr.sort((a, b) => arr.filter(x => x === b).length - arr.filter(x => x === a).length)[0] : d;
    writeSettings({ default_elec_price: common(elec, 3500), default_water_price_person: common(water, 100000) });
    console.log('[AG^House] Đã nhập master data từ Excel:', m.report.counts, m.report.by_level);
    return true;
  }
  function writeSettings(over = {}) {
    write('settings', Object.assign({
      brand_name: 'AG^House.vn',
      default_elec_price: 3500,
      water_mode: 'per_person',          // 'per_person' | 'meter'
      default_water_price_person: 100000, // ₫/người/tháng
      default_water_price_m3: 18000,      // ₫/m³ khi tính theo đồng hồ
      invoice_due_day: 5,
      reminder_days: '7, 14, 30',
      late_fee_pct: 0,
      require_2fa_admin: false,
      session_timeout_min: 30,
      bank_linked: false,
    }, over));
  }

  /* ---------- Seed data lần đầu ---------- */
  function seed() {
    if (DB) return; // dữ liệu nằm trong PostgreSQL
    let ps = read('permissions'); // trình duyệt đã có dữ liệu từ trước khi có mục Phân tích / Zalo
    [['analytics', 901], ['zalo', 911]].forEach(([m, base]) => {
      if (ps && !ps.some(p => p.module === m)) { ps = [...ps, ...Object.keys(ACTION_NAMES).map((a, i) => ({ id: base + i, module: m, action: a, name: `${a} ${m}` }))]; write('permissions', ps); }
    });
    if (read('_seeded')) {
      // Có file Excel mới export (hoặc chuyển demo ↔ Excel) → nạp lại dữ liệu, giữ phiên đăng nhập
      if (read('_seed_source') === dataSource()) return;
      const keepUser = read('current_user_id');
      Object.keys(localStorage).forEach(k => { if (k.startsWith(PFX)) localStorage.removeItem(k); });
      seed();
      if (keepUser !== null) write('current_user_id', keepUser);
      return;
    }
    write('_seed_source', dataSource());

    // Users
    write('users', [
      { id: 1, name: 'Admin AG^House',       email: 'admin@aghouse.vn',       role_id: 1, is_active: true, last_login_at: new Date().toISOString() },
      { id: 2, name: 'Nguyễn Văn Quản Lý',   email: 'manager@aghouse.vn',     role_id: 4, is_active: true },
      { id: 3, name: 'Trần Thị Kế Toán',     email: 'accountant@aghouse.vn',  role_id: 5, is_active: true },
    ]);

    // Roles
    const ALL = ['view','create','edit','delete','export'];
    write('roles', [
      { id:1, name:'Chủ nhà / Quản trị',  slug:'admin',          is_system:true,  scope_type:'all',      level:100, permissions_full:true },
      { id:2, name:'Giám đốc Vận hành',   slug:'ops_director',   is_system:true,  scope_type:'all',      level:90  },
      { id:3, name:'Quản lý Khu vực',     slug:'region_manager', is_system:true,  scope_type:'region',   level:70  },
      { id:4, name:'Quản lý Toà (Lễ tân)',slug:'site_manager',   is_system:true,  scope_type:'building', level:50  },
      { id:5, name:'Kế toán',             slug:'accountant',     is_system:true,  scope_type:'all',      level:60  },
      { id:6, name:'Xem báo cáo',         slug:'viewer',         is_system:true,  scope_type:'building', level:10  },
    ]);

    // Permissions catalogue
    const modules = ['dashboard','buildings','contracts','tenants','tamtru','invoices',
                     'utilities','issues','vehicles','finance','analytics','zalo','notifications','permissions','settings'];
    const perms = [];
    let pid = 1;
    modules.forEach(m => ALL.forEach(a =>
      perms.push({ id: pid++, module: m, action: a, name: `${a} ${m}` })));
    write('permissions', perms);

    // Owners
    write('owners', [{ id: 1, name: 'Chủ tài khoản (Admin)', phone: '0900000001', email: 'admin@aghouse.vn' }]);

    // Có master data từ Excel → dùng dữ liệu thật thay cho dữ liệu demo ngẫu nhiên
    if (dataSource() !== 'demo' && seedFromMaster()) {
      write('current_user_id', null);
      write('_seeded', true);
      return;
    }

    // Buildings + rooms
    const buildings = [
      { id:1, code:'P07', name:'441 DBP',  address:'441 Điện Biên Phủ, P.11, Bình Thạnh',    owner_id:1, floors:2, default_price:5500000, status:'active' },
      { id:2, code:'P08', name:'158 XVNT', address:'158 Xô Viết Nghệ Tĩnh, P.17, Bình Thạnh', owner_id:1, floors:3, default_price:5500000, status:'active' },
      { id:3, code:'P09', name:'HHT',      address:'220/44 Hoàng Hoa Thám, P.12, Bình Thạnh', owner_id:1, floors:2, default_price:5500000, status:'active' },
    ];
    const rooms = [];
    let roomId = 1;
    buildings.forEach(b => {
      const per = b.id === 2 ? 6 : b.id === 3 ? 5 : 4;
      for (let f = 1; f <= b.floors; f++) {
        for (let r = 1; r <= per; r++) {
          rooms.push({
            id: roomId++,
            building_id: b.id,
            code: String(f) + String(r).padStart(2, '0'),
            floor: String(f),
            area: 25,
            base_price: 5500000,
            status: 'vacant',
            max_tenants: 2
          });
        }
      }
    });
    write('buildings', buildings);
    write('rooms', rooms);

    // Tenants + contracts (15 ngẫu nhiên)
    const firstNames = ['Nguyễn','Trần','Lê','Phạm','Hoàng','Vũ','Đặng','Bùi','Đỗ','Hồ'];
    const lastNames  = ['An','Bình','Châu','Dũng','Hà','Khang','Linh','Minh','Ngọc','Phúc','Quân','Sơn','Trang','Uyên','Vy'];
    const provinces  = ['Hà Nội','Nghệ An','Hải Phòng','Đà Nẵng','Cần Thơ','Thanh Hoá'];
    const tenants = [], contracts = [], vehicles = [], tamtru = [];
    const shuffled = [...rooms].sort(() => Math.random() - 0.5).slice(0, 15);
    shuffled.forEach((room, i) => {
      const tid = i + 1;
      const name = firstNames[Math.floor(Math.random() * firstNames.length)]
        + ' Văn ' + lastNames[Math.floor(Math.random() * lastNames.length)];
      tenants.push({
        id: tid,
        name,
        phone: '09' + String(Math.floor(Math.random() * 100000000)).padStart(8, '0'),
        dob: new Date(Date.now() - (20 + Math.floor(Math.random()*25)) * 365 * 86400000).toISOString().slice(0,10),
        hometown: provinces[Math.floor(Math.random()*provinces.length)],
        is_foreigner: false,
        cccd: String(Math.floor(100000000000 + Math.random() * 900000000000)),
      });
      const startMonth = Math.floor(Math.random() * 6);
      const start = new Date(new Date().getFullYear(), startMonth, 1);
      const end = new Date(start); end.setMonth(end.getMonth() + 12);
      const cid = i + 1;
      contracts.push({
        id: cid,
        code: 'HD' + start.toISOString().slice(0,10).replace(/-/g,'') + '-' + Math.random().toString(36).slice(2,6).toUpperCase(),
        room_id: room.id,
        tenant_id: tid,
        owner_id: 1,
        start_date: start.toISOString().slice(0,10),
        end_date: end.toISOString().slice(0,10),
        duration_months: 12,
        rent: room.base_price,
        deposit: room.base_price,
        payment_day: 5,
        num_tenants: 1 + Math.floor(Math.random()*2),
        status: 'active'
      });
      room.status = 'occupied';
      room.current_contract_id = cid;
      // 70% có xe máy
      if (Math.random() < 0.7) {
        vehicles.push({
          id: uid('v'),
          tenant_id: tid,
          contract_id: cid,
          vehicle_type: 'motorbike',
          plate_number: '59' + 'ABCDE'[Math.floor(Math.random()*5)] + '1-' + Math.floor(Math.random()*100000).toString().padStart(5,'0'),
          brand: ['Honda','Yamaha','SYM','Suzuki'][Math.floor(Math.random()*4)],
          color: ['Đen','Trắng','Đỏ','Xanh','Bạc'][Math.floor(Math.random()*5)],
          monthly_fee: 100000,
          active_from: start.toISOString().slice(0,10),
        });
      }
      // Tạm trú
      tamtru.push({
        id: uid('tt'),
        tenant_id: tid,
        contract_id: cid,
        status: Math.random() < 0.3 ? 'pending' : (Math.random() < 0.5 ? 'done' : 'pending'),
        created_at: start.toISOString(),
      });
    });
    write('tenants', tenants);
    write('contracts', contracts);
    write('rooms', rooms); // ghi lại sau khi gán status 'occupied' + current_contract_id
    write('vehicles', vehicles);
    write('tamtru_records', tamtru);

    // Invoices tháng hiện tại
    const now = new Date();
    const invoices = [];
    contracts.forEach(c => {
      const room = rooms.find(r => r.id === c.room_id);
      const vehFee = vehicles.filter(v => v.contract_id === c.id).reduce((s,v) => s + v.monthly_fee, 0);
      const rent = c.rent;
      const elec = 150000 + Math.floor(Math.random() * 200000);
      const water = 100000;
      const total = rent + elec + water + vehFee;
      const r = Math.random();
      const status = r < 0.4 ? 'paid' : r < 0.7 ? 'sent' : 'draft';
      invoices.push({
        id: uid('inv'),
        code: 'INV' + now.getFullYear() + String(now.getMonth()+1).padStart(2,'0') + '-' + Math.random().toString(36).slice(2,6).toUpperCase(),
        type: 'monthly',
        contract_id: c.id,
        room_id: c.room_id,
        tenant_id: c.tenant_id,
        building_id: room?.building_id,
        month: now.getMonth() + 1,
        year: now.getFullYear(),
        subtotal_rent: rent,
        subtotal_elec: elec,
        subtotal_water: water,
        subtotal_service: vehFee,
        subtotal_other: 0,
        discount: 0,
        total,
        paid: status === 'paid' ? total : 0,
        status,
        due_date: new Date(now.getFullYear(), now.getMonth(), 5).toISOString().slice(0,10),
      });
    });
    write('invoices', invoices);

    // Settings
    writeSettings();

    // Chưa đăng nhập — lần đầu mở sẽ vào trang login
    write('current_user_id', null);

    write('_seeded', true);
    console.log('[AG^House] MockDB seeded:', { buildings: buildings.length, rooms: rooms.length, tenants: tenants.length, contracts: contracts.length, invoices: invoices.length });
  }

  /* ---------- CRUD helpers ---------- */
  const all = (k) => read(k) || [];
  const get = (k, id) => all(k).find(x => String(x.id) === String(id)) || null;
  function create(k, obj) {
    const list = all(k);
    const item = Object.assign({ id: uid(k[0]), created_at: new Date().toISOString() }, obj);
    if (DB) item.id = uid('tmp'); // PostgreSQL cấp id thật khi ghi
    list.push(item); write(k, list); return item;
  }
  function update(k, id, patch) {
    const list = all(k);
    const i = list.findIndex(x => String(x.id) === String(id));
    if (i < 0) return null;
    list[i] = Object.assign({}, list[i], patch, { updated_at: new Date().toISOString() });
    write(k, list); return list[i];
  }
  function remove(k, id) { write(k, all(k).filter(x => String(x.id) !== String(id))); }

  // ID phòng giữ dạng số tăng dần (dữ liệu seed dùng số)
  function nextRoomId() {
    return all('rooms').reduce((mx, r) => Math.max(mx, Number(r.id) || 0), 0) + 1;
  }
  function validateRoom(r, current) {
    const code = String(r.code || '').trim();
    if (!code) throw { error: { code: 'VALIDATION', message: 'Thiếu số phòng' } };
    if (!r.building_id || !get('buildings', r.building_id)) throw { error: { code: 'VALIDATION', message: 'Toà nhà không hợp lệ' } };
    const dup = all('rooms').some(x => String(x.building_id) === String(r.building_id)
      && x.code.toLowerCase() === code.toLowerCase() && (!current || String(x.id) !== String(current.id)));
    if (dup) throw { error: { code: 'DUPLICATE', message: `Phòng ${code} đã tồn tại trong toà này` } };
    if (current && code === current.code) return { code };
    const rs = roomList(), g = current && groupOf(current.id, rs);
    if (g) throw fail(`Phòng ${current.code} nằm trong phòng gộp ${g.code}. Sửa hoặc xoá phòng gộp trước khi đổi số phòng`, 'CONFLICT');
    if (!code.includes('+')) return { code };
    const parts = groupCodes(code), low = parts.map(p => p.toLowerCase());
    if (parts.length < 2 || new Set(low).size !== parts.length) throw fail('Phòng gộp cần ít nhất 2 số phòng khác nhau, cách nhau bằng dấu +. VD: 103+104');
    const found = low.map(p => rs.find(x => String(x.building_id) === String(r.building_id) && x.code.trim().toLowerCase() === p)), none = parts.filter((p, i) => !found[i]);
    if (none.length) throw fail(`Toà này chưa có phòng ${none.join(', ')}. Thêm từng phòng trước rồi mới tạo phòng gộp`);
    if (current && ['occupied', 'reserved'].includes(current.status)) { // nhóm đang thuê lấy thêm phòng → phòng thêm phải trống
      const busy = found.find(p => p.status !== 'vacant' && String(p.group?.id) !== String(current.id));
      if (busy) throw fail(roomBusy(busy), 'CONFLICT');
    }
    return { code: parts.join('+') };
  }

  /* ---------- Phòng gộp (một khách thuê nhiều phòng) ----------
     Phòng có mã "103+104+105" là phòng gộp khi toà có đủ các phòng 103, 104, 105. Không lưu thêm gì, luôn suy ra từ mã phòng:
       phòng gộp: parts = các phòng con; không đếm vào số phòng. Có phòng con đang bận → status 'locked', busy = mã các phòng đó.
       phòng con: khi phòng gộp đã thuê / đã cọc → nhận status và hợp đồng của phòng gộp, group = phòng gộp.
     Đếm phòng, chọn phòng trống, lấp đầy phải dùng roomList() / unitRooms(), không dùng all('rooms'). Không ghi kết quả này xuống kho. */
  const groupCodes = (code) => String(code || '').split('+').map(s => s.trim()).filter(Boolean);
  function roomList() {
    const rs = all('rooms').map(r => ({ ...r })), key = (b, code) => `${b}|${String(code).trim().toLowerCase()}`, at = new Map(rs.map(r => [key(r.building_id, r.code), r])), taken = (r) => ['occupied', 'reserved'].includes(r.status);
    const groups = rs.map(g => { const cs = groupCodes(g.code), ps = cs.length > 1 ? cs.map(c => at.get(key(g.building_id, c))) : []; return ps.length && ps.every(Boolean) ? { g, ps } : null; }).filter(Boolean);
    groups.forEach(({ g, ps }) => { g.parts = ps.map(p => ({ id: p.id, code: p.code })); });
    groups.filter(x => taken(x.g)).forEach(({ g, ps }) => ps.filter(p => !taken(p)).forEach(p => Object.assign(p, { status: g.status, current_contract_id: g.current_contract_id, group: { id: g.id, code: g.code } })));
    groups.filter(x => x.g.status === 'vacant').forEach(({ g, ps }) => { const busy = ps.filter(p => p.status !== 'vacant').map(p => p.code); if (busy.length) Object.assign(g, { status: 'locked', busy }); });
    return rs;
  }
  const unitRooms = () => roomList().filter(r => !r.parts);
  /* Phí dịch vụ (đ/phòng/tháng) và phí xe (đ/xe/tháng): phòng để trống = theo toà.
     Phí xe là giá mặc định khi đăng ký xe mới; hoá đơn tính theo phí đã ghi trên từng xe (vehicles.monthly_fee). */
  const feeNum = (v) => v === '' || v === null || v === undefined || isNaN(v) ? null : Number(v);
  function roomFees(r, b) {
    const s = feeNum(r?.service_fee), v = feeNum(r?.vehicle_fee);
    return { service: s ?? (Number(b?.service_fee) || 0), vehicle: v ?? (Number(b?.vehicle_fee) || 0), service_own: s !== null, vehicle_own: v !== null };
  }
  function feeInput(body, keys) {
    const out = {};
    keys.forEach(k => { if (k in body) {
      const v = feeNum(body[k]);
      if (v !== null && v < 0) throw fail(k === 'vehicle_fee' ? 'Phí xe không được âm' : 'Phí dịch vụ không được âm');
      out[k] = v;
    } });
    return out;
  }
  const groupOf = (id, rs) => rs.find(x => x.parts?.some(p => String(p.id) === String(id)));
  const roomBusy = (r) => `Phòng ${r.code} ` + (r.group ? `${r.status === 'reserved' ? 'đã được đặt cọc' : 'đang cho thuê'} theo phòng gộp ${r.group.code}` : r.busy ? `gồm phòng ${r.busy.join(', ')} chưa trống`
    : { occupied: 'đang có khách thuê', reserved: 'đã có người đặt cọc', maintenance: 'đang bảo trì' }[r.status] || 'không trống');
  // Chỉ số 1 tháng của phòng. Phòng gộp = cộng đồng hồ các phòng con (each: số dùng từng phòng, missing: phòng chưa ghi)
  function readingOf(roomId, month, year, rs = roomList()) {
    const us = all('utility_readings').filter(x => x.month == month && x.year == year), at = (id) => us.find(x => String(x.room_id) === String(id)) || null;
    const own = at(roomId), got = (rs.find(r => String(r.id) === String(roomId))?.parts || []).map(p => ({ code: p.code, u: at(p.id) })), has = got.filter(x => x.u);
    if (!has.length) return own;
    const round = (n) => Math.round(n * 100) / 100, sum = (k) => { const v = has.map(x => x.u[k]).filter(x => x != null && x !== ''); return v.length ? round(v.reduce((s, x) => s + Number(x), 0)) : null; };
    return { ...own, room_id: roomId, month, year, elec_start: sum('elec_start'), elec_end: sum('elec_end'), water_start: own?.water_start ?? sum('water_start'), water_end: own?.water_end ?? sum('water_end'), num_persons: own?.num_persons ?? null,
      each: has.map(x => ({ code: x.code, used: round(x.u.elec_end - x.u.elec_start) })), missing: got.filter(x => !x.u).map(x => x.code) };
  }

  /* ---------- Hợp đồng: tiện ích ---------- */
  const fail = (message, code = 'VALIDATION') => ({ error: { code, message } });
  const isDate = (s) => /^\d{4}-\d\d-\d\d$/.test(s || '') && !isNaN(new Date(s));
  const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const todayIso = () => isoOf(new Date());
  function addMonths(iso, n) { // 31/01 + 1 tháng → 28/02
    const [y, mo, d] = iso.split('-').map(Number), last = new Date(y, mo - 1 + n + 1, 0);
    return isoOf(new Date(last.getFullYear(), last.getMonth(), Math.min(d, last.getDate())));
  }
  const monthsBetween = (a, b) => Math.max(1, Math.round((new Date(b) - new Date(a)) / (30.4375 * 86400000)));

  // strict: hợp đồng thuê (bắt buộc đủ ngày); không strict: hợp đồng cọc
  function contractInput(b, strict) {
    const n = (v) => v === '' || v === null || v === undefined || isNaN(v) ? null : Number(v);
    const v = {
      start_date: b.start_date || null, end_date: b.end_date || null, signed_date: b.signed_date || todayIso(), handover_date: b.handover_date || null,
      rent: n(b.rent), deposit: n(b.deposit) || 0, payment_day: n(b.payment_day) || 5, num_tenants: n(b.num_tenants) || 1, cleaning_fee: n(b.cleaning_fee),
      initial_elec: n(b.initial_elec), initial_water: n(b.initial_water), furniture: String(b.furniture || '').trim(), note: String(b.note || '').trim(),
    };
    if (strict && !isDate(v.start_date)) throw fail('Chưa nhập ngày vào');
    if (strict && !isDate(v.end_date)) throw fail('Chưa nhập ngày kết thúc');
    if (isDate(v.start_date) && isDate(v.end_date)) {
      if (v.end_date <= v.start_date) throw fail('Ngày kết thúc phải sau ngày vào');
      v.duration_months = monthsBetween(v.start_date, v.end_date);
    }
    if (!(v.rent > 0)) throw fail('Chưa nhập giá thuê');
    if (['deposit', 'cleaning_fee', 'initial_elec', 'initial_water'].some(k => v[k] < 0)) throw fail('Số tiền và chỉ số không được âm');
    if (v.payment_day < 1 || v.payment_day > 31) throw fail('Ngày thu tiền không hợp lệ');
    return v;
  }
  function tenantInput(x, strict) {
    const t = {};
    ['name', 'phone', 'dob', 'gender', 'cccd', 'cccd_date', 'cccd_place', 'hometown', 'current_address', 'passport_no', 'visa_type', 'visa_expire', 'emergency_contact', 'emergency_phone']
      .forEach(k => { if (x && k in x) t[k] = String(x[k] ?? '').trim(); }); // form nào không có trường thì giữ nguyên giá trị cũ
    if (x && 'is_foreigner' in x) t.is_foreigner = !!x.is_foreigner;
    if (!t.name) throw fail('Thiếu họ tên khách thuê');
    if (t.cccd && !/^(\d{9}|\d{12})$/.test(t.cccd)) throw fail('Số căn cước phải có 12 số (CMND cũ: 9 số)');
    if (strict) {
      if (!t.phone) throw fail('Thiếu số điện thoại khách thuê');
      if (t.is_foreigner ? !t.passport_no : !t.cccd) throw fail(t.is_foreigner ? 'Thiếu số hộ chiếu' : 'Thiếu số căn cước');
      if (!t.is_foreigner && !t.cccd_date) throw fail('Thiếu ngày cấp căn cước');
    }
    return t;
  }
  /* ---------- Khách thuê & tạm trú: tiện ích ---------- */
  const fold = (s) => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd'); // tìm không dấu
  const byId = (k) => new Map(all(k).map(x => [String(x.id), x]));
  function vehicleInput(list) {
    return (Array.isArray(list) ? list : []).map(v => ({
      id: v.id || null, vehicle_type: ['motorbike', 'car', 'bicycle', 'electric'].includes(v.vehicle_type) ? v.vehicle_type : 'motorbike',
      plate_number: String(v.plate_number || '').trim().toUpperCase().slice(0, 20), brand: String(v.brand || '').trim().slice(0, 50), color: String(v.color || '').trim().slice(0, 30), monthly_fee: Number(v.monthly_fee) || 0,
    })).filter(v => {
      if (v.monthly_fee < 0) throw fail('Phí gửi xe không được âm');
      return v.id || v.plate_number; // dòng mới bỏ trống biển số = không gửi xe; xe cũ chưa có biển số vẫn giữ
    });
  }
  // Mỗi hợp đồng đang hiệu lực luôn có 1 dòng tạm trú; chưa có bản ghi thì coi là "chưa đăng ký" (id tạm "c-<id hợp đồng>")
  function residences() {
    const T = byId('tenants'), R = byId('rooms'), B = byId('buildings'), C = byId('contracts'), last = new Map();
    const recs = all('tamtru_records'); recs.forEach(r => { if (r.contract_id) last.set(String(r.contract_id), r); });
    const full = (r, c) => {
      const room = c && R.get(String(c.room_id)); let deadline = null;
      if (c?.start_date) { const d = new Date(c.start_date + 'T00:00'); d.setDate(d.getDate() + 3); deadline = isoOf(d); }
      return { ...r, contract: c || null, tenant: T.get(String(r.tenant_id)) || null, room: room ? { ...room, building: B.get(String(room.building_id)) } : null, deadline };
    };
    const out = [...C.values()].filter(c => c.status === 'active')
      .map(c => full(last.get(String(c.id)) || { id: 'c-' + c.id, virtual: true, status: 'pending', tenant_id: c.tenant_id, contract_id: c.id }, c));
    last.forEach((r, cid) => { // khách đã rời đi mà còn đăng ký → cần xoá
      const c = C.get(cid); if (c && c.status !== 'active' && ['done', 'remove'].includes(r.status)) out.push(full({ ...r, status: 'remove' }, c));
    });
    return out.filter(r => r.tenant);
  }
  function tenantRows() {
    const R = byId('rooms'), B = byId('buildings'), cs = new Map(), vs = new Map(), tt = new Map(residences().filter(r => r.contract.status === 'active').map(r => [String(r.contract_id), r.status]));
    const push = (map, x) => { const k = String(x.tenant_id); if (!map.has(k)) map.set(k, []); map.get(k).push(x); };
    all('contracts').forEach(c => push(cs, c)); all('vehicles').filter(v => v.status !== 'inactive').forEach(v => push(vs, v));
    const roomOf = (c) => { const r = c && R.get(String(c.room_id)); return r ? { ...r, building: B.get(String(r.building_id)) } : null; };
    return all('tenants').map(t => {
      const mine = cs.get(String(t.id)) || [], c = mine.find(x => x.status === 'active') || null;
      const past = mine.filter(x => x.status === 'ended').sort((a, b) => String(b.end_date).localeCompare(String(a.end_date)))[0] || null;
      const missing = [];
      if (t.name_missing || /^Khách phòng /.test(t.name)) missing.push('Họ tên');
      if (!t.phone) missing.push('SĐT');
      if (t.is_foreigner) { if (!t.passport_no) missing.push('Hộ chiếu'); }
      else { if (!(DB ? t.has_cccd : t.cccd)) missing.push('Số căn cước'); if (!t.cccd_date) missing.push('Ngày cấp'); }
      return { ...t, state: c ? 'living' : past ? 'left' : 'none', missing, home: roomOf(c || past), last_contract: past, tamtru: c ? tt.get(String(c.id)) : null,
        active_contract: c ? { ...c, room: roomOf(c) } : null, vehicles: vs.get(String(t.id)) || [] };
    });
  }

  /* ---------- Thu chi: tiện ích ---------- */
  const FINANCE_CATS = {
    expense: { elec: 'Điện', water: 'Nước', labor: 'Nhân công', repair: 'Bảo trì sửa chữa', supplies: 'Vật tư tiêu hao', rent: 'Thuê mặt bằng', marketing: 'Marketing', interest: 'Lãi vay', tax: 'Thuế, lệ phí', capex: 'Đầu tư tài sản', unusual: 'Bất thường', other: 'Khác' },
    income: { deposit: 'Cọc không hoàn lại', service: 'Dịch vụ thêm', sale: 'Thanh lý đồ', other: 'Khác' },
  };
  // Phiếu thu chi kèm toà nhà; phiếu cũ (danh mục gõ tự do, chưa có kỳ) vẫn đọc được
  function financeRows() {
    const B = byId('buildings');
    return all('finance_entries').map(e => {
      const name = FINANCE_CATS[e.type]?.[e.category];
      return { ...e, amount: Number(e.amount) || 0, category: name ? e.category : 'other', category_name: name || e.category || 'Khác', title: e.title || e.description || e.category || 'Không có tiêu đề',
        period: e.period || String(e.date).slice(0, 7), building: B.get(String(e.building_id)) || null };
    });
  }
  function financeInput(b) {
    const s = (k) => String(b[k] ?? '').trim(), amount = Number(b.amount);
    const v = { type: b.type, category: b.category, amount, title: s('title'), note: s('note'), date: s('date'), period: s('period') || s('date').slice(0, 7), payer: s('payer'), method: b.method === 'transfer' ? 'transfer' : 'cash', building_id: null };
    if (!FINANCE_CATS[v.type]) throw fail('Loại phiếu không hợp lệ');
    if (!(amount > 0) || amount > 1e12 || !Number.isInteger(amount)) throw fail('Số tiền không hợp lệ');
    if (!FINANCE_CATS[v.type][v.category]) throw fail(v.type === 'expense' ? 'Chưa chọn loại chi' : 'Chưa chọn loại thu');
    if (!v.title) throw fail('Chưa nhập tiêu đề');
    if (v.title.length > 255 || v.payer.length > 100 || v.note.length > 2000) throw fail('Nội dung quá dài');
    if (!isDate(v.date)) throw fail('Ngày không hợp lệ');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v.period)) throw fail('Kỳ không hợp lệ');
    if (b.building_id !== 'none') { const x = get('buildings', b.building_id); if (!x) throw fail('Chưa chọn toà nhà'); v.building_id = x.id; }
    if (b.photo && b.photo !== 'remove' && (!/^data:image\/jpeg;base64,/.test(b.photo) || b.photo.length > 3e6)) throw fail('Ảnh hoá đơn không hợp lệ hoặc quá lớn');
    return v;
  }
  // Ảnh hoá đơn: PostgreSQL → web.finance_photos; bản localStorage → IndexedDB (localStorage quá nhỏ)
  const receipt = (mode, fn) => new Promise((ok, no) => {
    const r = indexedDB.open('aghouse_receipts', 1); r.onupgradeneeded = () => r.result.createObjectStore('photos'); r.onerror = () => no(fail('Trình duyệt không cho lưu ảnh'));
    r.onsuccess = () => { const t = r.result.transaction('photos', mode), q = fn(t.objectStore('photos')); t.oncomplete = () => { r.result.close(); ok(q.result); }; t.onerror = t.onabort = () => { r.result.close(); no(fail('Không lưu được ảnh hoá đơn')); }; };
  });
  /* Số liệu 1 tháng của 1 toà (bid = undefined: tất cả; '': khoản chung không thuộc toà nào).
     Doanh thu = tổng hoá đơn của kỳ. Thu = tiền đã thu trên các hoá đơn đó + phiếu thu khác. Chi = phiếu chi của kỳ. */
  function financeData() {
    const list = roomList(), roomB = new Map(list.map(r => [String(r.id), r.building_id])), parts = new Map(list.filter(r => r.parts).map(r => [String(r.id), r.parts.map(p => String(p.id))]));
    const units = (id) => parts.get(String(id)) || [String(id)], us = all('utility_readings'), seen = new Set(us.map(u => `${u.room_id}|${u.year}|${u.month}`));
    // Phòng gộp: đếm theo phòng con; chỉ số ghi ở dòng gộp bỏ qua khi phòng con đã có chỉ số
    return { rooms: list.filter(r => !r.parts), units, inv: all('invoices').filter(i => i.status !== 'cancelled'), fin: financeRows(),
      read: us.filter(u => !parts.get(String(u.room_id))?.some(id => seen.has(`${id}|${u.year}|${u.month}`))).map(r => ({ ...r, building_id: roomB.get(String(r.room_id)) })),
      con: all('contracts').filter(c => c.status !== 'cancelled').map(c => ({ ...c, building_id: roomB.get(String(c.room_id)) })) };
  }
  function financeMonth(D, key, bid) {
    const [y, m] = key.split('-').map(Number), now = todayIso().slice(0, 7), first = key + '-01', last = isoOf(new Date(y, m, 0));
    const mine = (x) => bid === undefined || String(x.building_id ?? '') === String(bid), sum = (l, f) => l.reduce((s, x) => s + (Number(f(x)) || 0), 0);
    const inv = D.inv.filter(i => i.year == y && i.month == m && mine(i)), fin = D.fin.filter(e => e.period === key && mine(e)), read = D.read.filter(r => r.year == y && r.month == m && mine(r));
    const rooms = D.rooms.filter(mine), other = sum(fin.filter(e => e.type === 'income'), e => e.amount), out = fin.filter(e => e.type === 'expense'), paid = sum(inv, i => i.paid), expense = sum(out, e => e.amount);
    // Lấp đầy: tháng này theo trạng thái phòng; tháng trước theo thời hạn hợp đồng; tháng sau chưa có
    const living = new Set(D.con.filter(c => mine(c) && (!c.start_date || c.start_date <= last) && (c.status === 'active' || (c.end_date && c.end_date >= first))).flatMap(c => D.units(c.room_id)));
    const occupied = key > now ? null : key === now ? rooms.filter(r => r.status === 'occupied').length : rooms.filter(r => living.has(String(r.id))).length;
    return { key, revenue: sum(inv, i => i.total), collected: paid, other_income: other, income: paid + other, expense, profit: paid + other - expense, expense_count: out.length,
      rooms_paid: new Set(inv.filter(i => Number(i.paid) > 0).flatMap(i => D.units(i.room_id))).size, debt: sum(inv, i => Math.max(0, i.total - i.paid)),
      kwh: sum(read, r => Math.max(0, r.elec_end - r.elec_start)), elec: sum(inv, i => i.subtotal_elec), water: sum(inv, i => i.subtotal_water),
      occupied, rooms: rooms.length, rate: occupied === null || !rooms.length ? null : Math.round(occupied * 1000 / rooms.length) / 10, invoices: inv.length, entries: fin.length };
  }

  /* ---------- Phân tích kinh doanh: dữ liệu người dùng nhập (bi_records) ----------
     Trường: n = số ≥ 0, s = số có dấu, m = tháng, y = năm, d = ngày, t = chữ, u = đường dẫn, [..] = một trong các giá trị; "!" = bắt buộc.
     KPI không lưu: assets/analytics.js luôn tính lại từ hoá đơn, hợp đồng và sổ thu chi. */
  const BI = {
    config: null, scenario: null,
    profile: { district: 't', segment: 't', model: ['lease', 'own'], lease_rent: 'n', lease_start: 'd', lease_end: 'd', area_total: 'n', capex: 'n', equity: 'n', loan: 'n', loan_rate: 'n', loan_months: 'n', loan_start: 'd', dep_months: 'n', open_date: 'd', note: 't' },
    budget: { year: 'y!', revenue: 'n', expense: 'n', occ: 'n' },
    marketing: { period: 'm!', channel: 't!', cost: 'n', leads: 'n', signed: 'n', revenue: 'n' },
    survey: { period: 'm!', csat: 'n', nps: 's', answers: 'n!' },
    market: { metric: 't!', value: 's!', unit: 't!', period: 't!', area: 't!', segment: 't!', org: 't!', report: 't', url: 'u', published: 'd', accessed: 'd', method: 't', grade: ['A', 'B', 'C', 'D'], status: ['verified', 'press', 'unverified'], value_type: ['actual', 'preliminary', 'forecast', 'asking', 'signed'], use_index: ['', '1'], note: 't' },
    action: { title: 't!', code: 't', problem: 't', evidence: 't', cause: 't', cause_status: ['hypothesis', 'confirmed'], solution: 't!', cost: 'n', revenue_up: 'n', saving: 'n', profit_up: 'n', priority: ['high', 'medium', 'low'], risk: 't', owner: 't!', due: 'd!', kpi: 't', kpi_base: 's', kpi_target: 's', status: ['proposed', 'approved', 'doing', 'done', 'cancelled'], result: 't', approved_by: 't', approved_at: 't' },
  };
  const BI_ONE = { config: () => '', profile: () => '', budget: (d) => d.year }; // mỗi toà (và năm) chỉ một bản ghi: lưu lại là sửa
  function biInput(kind, raw) {
    const spec = BI[kind]; if (spec === undefined) throw fail('Loại dữ liệu không hợp lệ');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail('Dữ liệu không hợp lệ');
    if (JSON.stringify(raw).length > 30000) throw fail('Nội dung quá dài');
    if (!spec) return raw;
    const out = {};
    Object.entries(spec).forEach(([k, t]) => {
      let v = raw[k]; const list = Array.isArray(t), need = !list && t.endsWith('!'), type = list ? '' : t[0];
      if (v === undefined || v === null || String(v).trim() === '') { if (need) throw fail('Còn ô bắt buộc chưa nhập'); out[k] = list ? t[0] : type === 't' || type === 'u' ? '' : null; return; }
      if (list) { if (!t.includes(v)) throw fail('Lựa chọn không hợp lệ'); }
      else if (type === 'n' || type === 's') { v = Number(v); if (!isFinite(v) || (type === 'n' && v < 0)) throw fail('Số nhập vào không hợp lệ'); }
      else if (type === 'y') { v = Number(v); if (!(v >= 2015 && v <= 2100)) throw fail('Năm không hợp lệ'); }
      else if (type === 'm') { if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(v)) throw fail('Tháng không hợp lệ'); }
      else if (type === 'd') { if (!isDate(v)) throw fail('Ngày không hợp lệ'); }
      else if (type === 'u') { v = String(v).trim(); if (!/^https?:\/\/\S+$/i.test(v)) throw fail('Đường dẫn nguồn phải bắt đầu bằng http:// hoặc https://'); }
      else { v = String(v).trim(); if (v.length > 2000) throw fail('Nội dung quá dài'); }
      out[k] = v;
    });
    if (kind === 'profile' && out.lease_start && out.lease_end && out.lease_end <= out.lease_start) throw fail('Ngày hết hạn thuê toà phải sau ngày bắt đầu');
    if (kind === 'profile' && out.loan && (out.loan_rate === null || !out.loan_months || !out.loan_start)) throw fail('Có khoản vay thì cần lãi suất, số tháng vay và ngày vay');
    if (kind === 'budget' && out.occ > 100) throw fail('Tỷ lệ lấp đầy tối đa 100%');
    if (kind === 'marketing' && (out.signed || 0) > (out.leads || 0)) throw fail('Số khách ký hợp đồng không thể nhiều hơn số khách liên hệ');
    if (kind === 'survey' && (out.csat > 5 || Math.abs(out.nps || 0) > 100)) throw fail('CSAT từ 1 đến 5, NPS từ -100 đến 100');
    // Không có đường dẫn nguồn, hoặc chưa kiểm chứng → chỉ được xếp nhóm D
    if (kind === 'market' && (!out.url || out.status === 'unverified')) { if (out.url === '' && out.status !== 'unverified') out.status = 'unverified'; out.grade = 'D'; }
    return out;
  }
  // Số liệu gọn cho assets/analytics.js. Không có tên, số điện thoại hay giấy tờ của khách
  function analyticsData() {
    const list = roomList(), parts = new Map(list.filter(r => r.parts).map(r => [String(r.id), r.parts.map(p => String(p.id))])), units = (id) => parts.get(String(id)) || [String(id)], bOf = new Map(list.map(r => [String(r.id), String(r.building_id)]));
    return {
      today: todayIso(), buildings: all('buildings').map(b => ({ id: String(b.id), code: b.code, name: b.name, address: b.address || '' })),
      units: list.filter(r => !r.parts).map(r => ({ id: String(r.id), building_id: String(r.building_id), code: r.code, floor: r.floor, area: Number(r.area) || null, base_price: Number(r.base_price) || 0, status: r.status, group: r.group?.code || '' })),
      contracts: all('contracts').filter(c => c.status !== 'cancelled' && bOf.has(String(c.room_id))).map(c => ({ id: String(c.id), tenant: String(c.tenant_id), building_id: bOf.get(String(c.room_id)), units: units(c.room_id), start: c.start_date || null, end: c.end_date || null, status: c.status, rent: Number(c.rent) || 0, deposit: Number(c.deposit) || 0 })),
      invoices: all('invoices').filter(i => i.status !== 'cancelled' && bOf.has(String(i.room_id))).map(i => ({ id: String(i.id), tenant: String(i.tenant_id), contract: String(i.contract_id), building_id: bOf.get(String(i.room_id)), units: units(i.room_id), key: `${i.year}-${String(i.month).padStart(2, '0')}`, due: i.due_date || null,
        ...Object.fromEntries(['rent', 'elec', 'water', 'service', 'vehicle', 'other'].map(k => [k, Number(i['subtotal_' + k]) || 0])), discount: Number(i.discount) || 0, total: Number(i.total) || 0, paid: Number(i.paid) || 0 })),
      readings: financeData().read.filter(r => r.building_id != null).map(r => ({ unit: String(r.room_id), building_id: String(r.building_id), key: `${r.year}-${String(r.month).padStart(2, '0')}`, kwh: Math.max(0, r.elec_end - r.elec_start) })),
      entries: all('finance_entries').map(e => ({ type: e.type, category: e.category, amount: Number(e.amount) || 0, key: e.period, building_id: e.building_id == null || e.building_id === 'none' || e.building_id === '' ? '' : String(e.building_id) })),
      records: all('bi_records').map(r => ({ id: r.id, kind: r.kind, building_id: r.building_id == null ? '' : String(r.building_id), data: r.data, created_at: r.created_at })),
    };
  }

  // PostgreSQL chỉ trả CCCD / số tài khoản khi được hỏi riêng (đã mã hoá trong DB)
  const secret = async (kind, rec) => !rec?.id ? {} : DB ? DB.secret(kind, rec.id) : { cccd: rec.cccd || '', ...(kind === 'owner' ? { bank_account: rec.bank_account || '' } : {}) };
  async function saveTenant(t, input) {
    const p = { ...input };
    if (p.cccd === ((await secret('tenant', t)).cccd || '')) delete p.cccd;
    if (p.name !== t.name) p.name_missing = false;
    return update('tenants', t.id, p);
  }
  async function ownerFull(id) {
    const o = (id && get('owners', id)) || all('owners')[0] || null;
    return o ? { ...o, ...await secret('owner', o) } : null;
  }
  // Trả phòng về trống; nếu có contractId thì chỉ trả khi phòng đang gắn đúng hợp đồng đó
  function releaseRoom(roomId, contractId) {
    const r = get('rooms', roomId);
    if (!r || (contractId ? r.current_contract_id && String(r.current_contract_id) !== String(contractId) : r.status !== 'reserved')) return;
    update('rooms', r.id, { status: 'vacant', current_contract_id: null });
  }
  // Số hợp đồng theo mẫu: HD-K<mã khách><ngày ký ddmmyy><số thứ tự>, VD HD-K729102601
  function contractCode(wanted, tenant, signed, prefix = 'HD') {
    const used = new Set([...all('contracts'), ...all('contract_docs').filter(d => d.kind === 'deposit' && d.status === 'open')].map(c => String(c.code).toLowerCase()));
    wanted = String(wanted || '').trim();
    if (wanted) { if (used.has(wanted.toLowerCase())) throw fail(`Số hợp đồng ${wanted} đã tồn tại`, 'DUPLICATE'); return wanted.slice(0, 50); }
    const num = (id) => Number(String(id).match(/^(?:t_)?(\d+)$/)?.[1]) || 0;
    const k = (tenant && num(tenant.id)) || all('tenants').reduce((mx, t) => Math.max(mx, num(t.id)), 0) + 1;
    const [y, mo, d] = (isDate(signed) ? signed : todayIso()).split('-');
    for (let i = 1; ; i++) { const c = `${prefix}-K${k}${d}${mo}${y.slice(2)}${String(i).padStart(2, '0')}`; if (!used.has(c.toLowerCase())) return c; }
  }

  /* ---------- Hoá đơn: dữ liệu in + kiểm tra trước khi gửi ---------- */
  const isReviewValid = (inv) => !!inv.reviewed_at && Number(inv.review_total) === Number(inv.total);
  const vnd = (n) => (Number(n) || 0).toLocaleString('vi-VN') + ' ₫';

  function invoiceDetail(id) {
    const inv = get('invoices', id);
    if (!inv) return null;
    const room = all('rooms').find(r => String(r.id) === String(inv.room_id)) || null;
    const building = all('buildings').find(b => String(b.id) === String(inv.building_id ?? room?.building_id)) || null;
    const tenant = all('tenants').find(t => String(t.id) === String(inv.tenant_id)) || null;
    const contract = all('contracts').find(c => String(c.id) === String(inv.contract_id)) || null;
    let reading = readingOf(inv.room_id, inv.month, inv.year);
    // Phòng gộp: hoá đơn tính theo số điện khác tổng các phòng con (VD nhóm cũ có thêm phòng) → in theo hoá đơn, không in chỉ số cộng
    // Hoá đơn đã sửa số kWh mà không sửa chỉ số → in theo hoá đơn, không in chỉ số cũ/mới mâu thuẫn
    const each = reading?.each, partsMissing = reading?.missing || [];
    const partsUsed = each ? each.reduce((s, x) => s + x.used, 0) : reading && reading.elec_end != null && reading.elec_start != null ? Math.round((reading.elec_end - reading.elec_start) * 100) / 100 : 0;
    const partsDiffer = !!reading && (each || reading.elec_end != null) && inv.elec_used != null && inv.elec_used !== '' && Math.abs(Number(inv.elec_used) - partsUsed) >= 0.01;
    const wRd = reading;   // chỉ số nước vẫn dùng được khi bỏ chỉ số điện
    if (partsDiffer) reading = null;
    const settings = read('settings') || {};

    // Mẫu phiếu của toà (đọc từ Excel: PHIEU THU TIEN = mẫu A, "Hoá đơn in" = mẫu B)
    const receipt = Object.assign({ template: 'A', title: 'PHIẾU THU TIỀN NHÀ' }, building?.receipt || {});
    const L = Object.assign({ rent: 'Tiền phòng', elec: 'Điện', water: 'Nước', service: 'Phí dịch vụ', vehicle: 'Chỗ để xe', other: 'Khác:' }, receipt.labels || {});

    // Các dòng của phiếu — đúng thứ tự trên mẫu Excel
    const elecUsed = reading ? Math.max(0, Number(reading.elec_end) - Number(reading.elec_start)) : Number(inv.elec_used) || 0;
    const elecPrice = Number(inv.elec_price) || (elecUsed ? Math.round(Number(inv.subtotal_elec) / elecUsed) : (building?.elec_price ?? settings.default_elec_price ?? 0));
    const persons = Number(inv.num_persons) || Number(reading?.num_persons) || Number(contract?.num_tenants) || 0;
    const waterMeter = !!wRd && wRd.water_end != null && wRd.water_start != null && Number(wRd.water_end) > 0;
    const waterQty = waterMeter ? Math.max(0, Number(wRd.water_end) - Number(wRd.water_start)) : persons;
    const waterUnit = waterQty ? Math.round(Number(inv.subtotal_water) / waterQty) : Number(inv.water_unit) || 0;
    // Hoá đơn cũ (trước khi tách xe) chỉ có subtotal_service = dịch vụ + xe
    const vehAmt = Number(inv.subtotal_vehicle) || 0;
    const vehCnt = Number(inv.vehicle_count) || 0;
    const svcAmt = Number(inv.subtotal_service) || 0;
    const lines = [
      { key: 'rent', label: L.rent, unit: Number(inv.subtotal_rent) || 0, qty: 1, unitLabel: 'tháng', amount: Number(inv.subtotal_rent) || 0 },
      { key: 'elec', label: L.elec, unit: elecPrice, qty: elecUsed, unitLabel: 'kWh', amount: Number(inv.subtotal_elec) || 0,
        old: reading?.elec_start ?? null, new: reading?.elec_end ?? null },
      { key: 'water', label: L.water, unit: waterUnit, qty: waterQty, unitLabel: waterMeter ? 'm³' : 'người', amount: Number(inv.subtotal_water) || 0,
        old: waterMeter ? wRd.water_start : null, new: waterMeter ? wRd.water_end : null },
      { key: 'service', label: L.service, unit: Number(inv.service_unit) || svcAmt, qty: svcAmt ? 1 : 0, unitLabel: '', amount: svcAmt },
      { key: 'vehicle', label: L.vehicle, unit: Number(inv.vehicle_unit) || (vehCnt ? Math.round(vehAmt / vehCnt) : 0), qty: vehCnt, unitLabel: 'xe', amount: vehAmt },
      { key: 'other', label: L.other + (inv.other_note ? ' ' + inv.other_note : ''), unit: null, qty: null, unitLabel: '', amount: Number(inv.subtotal_other) || 0 },
    ];
    if (Number(inv.discount)) lines.push({ key: 'discount', label: 'Giảm trừ', unit: null, qty: null, unitLabel: '', amount: -Number(inv.discount) });

    // Nội dung chuyển khoản theo đúng cú pháp của mẫu
    const tag = (receipt.memo_pattern || '').match(/<(?:tại\s*)?([^<>]*?)>\s*<tháng>/i);
    const memo = receipt.template === 'B'
      ? `${tenant?.name || ''} thue phong ${room?.code || ''} ${tag ? tag[1].trim() : (building?.code || '')} T${inv.month}`.replace(/\s+/g, ' ').trim()
      : `${room?.code || ''} ${building?.code || ''} T${inv.month}/${inv.year}`.trim();

    // Kiểm tra tự động
    const checks = [];
    const add = (level, field, message) => checks.push({ level, field, message });
    const sum = lines.reduce((s, l) => s + l.amount, 0);
    if (!tenant) add('error', 'Khách thuê', 'Không tìm thấy khách thuê của hoá đơn');
    else {
      if (tenant.name_missing || /^Khách phòng /.test(tenant.name)) add('error', 'Khách thuê', `Tên khách là tên tạm "${tenant.name}" — cập nhật tên thật trước khi gửi`);
      if (!tenant.phone) add('warning', 'SĐT', 'Khách chưa có số điện thoại — không gửi được qua Zalo/SMS');
    }
    if (!room) add('error', 'Phòng', 'Không tìm thấy phòng');
    if (!(Number(inv.total) > 0)) add('error', 'Tổng tiền', 'Tổng tiền bằng 0 hoặc âm');
    if (Math.abs(sum - Number(inv.total)) >= 1) add('error', 'Tổng tiền', `Tổng hoá đơn ${vnd(inv.total)} ≠ cộng các khoản ${vnd(sum)} (lệch ${vnd(Number(inv.total) - sum)})`);
    if (contract && Number(contract.rent) && Number(contract.rent) !== Number(inv.subtotal_rent))
      add('warning', 'Tiền phòng', `Tiền phòng ${vnd(inv.subtotal_rent)} khác giá trong hợp đồng ${vnd(contract.rent)}`);
    if (each) add('info', 'Phòng gộp', `Điện từng phòng: ${each.map(x => `${x.code}: ${x.used.toLocaleString('vi-VN')} kWh`).join(', ')}`);
    if (partsMissing.length) add('warning', 'Chỉ số điện', `Phòng ${partsMissing.join(', ')} chưa ghi chỉ số tháng ${inv.month}/${inv.year}`);
    if (partsDiffer) add('warning', 'Chỉ số điện', `Hoá đơn tính ${Number(inv.elec_used).toLocaleString('vi-VN')} kWh, ${each ? 'cộng đồng hồ các phòng' : 'theo chỉ số đã ghi'} là ${partsUsed.toLocaleString('vi-VN')} kWh`);
    else if (!reading) add('warning', 'Chỉ số điện', `Chưa ghi chỉ số điện nước tháng ${inv.month}/${inv.year} — không in được chỉ số cũ/mới`);
    else {
      if (Number(reading.elec_end) < Number(reading.elec_start)) add('error', 'Chỉ số điện', `Chỉ số mới (${reading.elec_end}) nhỏ hơn chỉ số cũ (${reading.elec_start})`);
      if (!elecUsed) add('warning', 'Chỉ số điện', 'Tiêu thụ điện = 0 — kiểm tra lại chỉ số');
    }
    if (!Number(inv.subtotal_water)) add('warning', 'Nước', 'Tiền nước = 0');
    if (vehAmt && vehCnt && Number(inv.vehicle_unit) && Number(inv.vehicle_unit) * vehCnt !== vehAmt)
      add('warning', 'Gửi xe', `Tiền xe ${vnd(vehAmt)} ≠ ${vehCnt} xe × ${vnd(inv.vehicle_unit)}`);
    if (vehAmt && !vehCnt) add('info', 'Gửi xe', 'Có tiền gửi xe nhưng không rõ số xe — phiếu không in số lượng');
    if (Number(inv.subtotal_other) && !inv.other_note) add('warning', 'Khoản khác', `Có khoản khác ${vnd(inv.subtotal_other)} nhưng không ghi nội dung — khách sẽ không hiểu khoản này`);
    if (!building?.receipt) add('info', 'Mẫu phiếu', 'Toà chưa có mẫu phiếu thu từ Excel — dùng mẫu mặc định');
    if (contract?.end_date && contract.end_date < new Date().toISOString().slice(0, 10))
      add('warning', 'Hợp đồng', `Hợp đồng đã hết hạn ${contract.end_date.split('-').reverse().join('/')} — nên gia hạn`);
    if (!building?.bank_info) add('warning', 'Chuyển khoản', 'Toà nhà chưa có thông tin tài khoản nhận tiền — hoá đơn không có dòng chuyển khoản');
    if (!building?.address) add('warning', 'Địa chỉ', 'Toà nhà chưa có địa chỉ');
    if (Number(inv.paid) > Number(inv.total) && Number(inv.total) > 0)
      add('warning', 'Thanh toán', `Đã thu ${vnd(inv.paid)} > tổng hoá đơn ${vnd(inv.total)} — thu dư ${vnd(Number(inv.paid) - Number(inv.total))}, kiểm tra lại (trả lại khách hoặc trừ tháng sau)`);
    else if (Number(inv.paid) === Number(inv.total) && Number(inv.total) > 0) add('info', 'Thanh toán', 'Hoá đơn đã thu đủ — gửi khách chỉ để xác nhận');
    else if (Number(inv.paid) > 0) add('info', 'Thanh toán', `Đã thu ${vnd(inv.paid)}, còn ${vnd(Number(inv.total) - Number(inv.paid))}`);
    if (inv.reviewed_at && !isReviewValid(inv)) add('warning', 'Kiểm tra', 'Hoá đơn đã thay đổi sau lần kiểm tra trước — cần kiểm tra lại');
    // Hoá đơn nháp lập trước khi sửa phí / giá / chỉ số / xe → số trên hoá đơn đã cũ
    let stale = null;
    if (openInvoices({ invoice_id: inv.id }).length) {
      stale = recalcOne(inv, Object.keys(RECALC_FIELDS), roomList());
      if (stale) stale.changes.forEach(ch => add(manualEdited(inv) ? 'info' : 'warning', ch.label,
        `Hoá đơn tính ${vnd(ch.from)}, theo dữ liệu hiện tại là ${vnd(ch.to)}` + (manualEdited(inv) ? ' (hoá đơn đã sửa tay nên không tự tính lại)' : ' — bấm "↻ Tính lại theo dữ liệu mới"')));
    }
    if (inv.edited_at) add('info', 'Đã sửa', `Sửa lần cuối ${new Date(inv.edited_at).toLocaleString('vi-VN')} bởi ${inv.edited_by || '—'}` + (Array.isArray(inv.edit_log) && inv.edit_log.length ? ` — lý do: ${inv.edit_log[inv.edit_log.length - 1].note}` : ''));

    return {
      invoice: { ...inv, review_valid: isReviewValid(inv) },
      room, building, tenant, contract, reading, lines, receipt, memo, meter: wRd || null,
      stale: stale && !manualEdited(inv) ? { changes: stale.changes, total: stale.total } : null,
      elec: reading ? { start: reading.elec_start, end: reading.elec_end, used: elecUsed, price: elecPrice } : null,
      water: waterMeter ? { start: wRd.water_start, end: wRd.water_end, used: waterQty } : null,
      checks,
    };
  }

  /* ---------- Tính tiền hoá đơn: một nguồn cho cả lúc tạo và lúc tính lại ---------- */
  // Giá điện nước áp cho toà: giá riêng của toà (form toà nhà) ưu tiên hơn giá mặc định trong Cài đặt
  function bldPrices(bld) {
    const gs = read('settings') || {}, meter = bld?.water_mode ? bld.water_mode === 'meter' : gs.water_mode === 'meter';
    const has = (x) => x !== null && x !== undefined && x !== '';
    return {
      elec: Number(has(bld?.elec_price) ? bld.elec_price : gs.default_elec_price) || 0, meter,
      water: Number(has(bld?.water_price) ? bld.water_price : meter ? gs.default_water_price_m3 : gs.default_water_price_person) || 0,
      dueDay: Number(gs.invoice_due_day) || 5,
    };
  }
  // Các khoản của hoá đơn tháng (month, year) cho hợp đồng c ở phòng roomId. rd = null khi chưa ghi chỉ số
  function billParts(c, roomId, month, year, rlist = roomList()) {
    const room = rlist.find(r => String(r.id) === String(roomId)) || null, bld = get('buildings', room?.building_id) || {}, P = bldPrices(bld);
    const rd = readingOf(roomId, month, year, rlist), hasRd = !!rd && !rd.missing?.length && rd.elec_end != null && rd.elec_start != null;
    const elecUsed = rd ? Math.max(0, Math.round((Number(rd.elec_end) - Number(rd.elec_start)) * 100) / 100) || 0 : 0;
    const waterUsed = rd ? Math.max(0, Math.round((Number(rd.water_end || 0) - Number(rd.water_start || 0)) * 100) / 100) || 0 : 0;
    const persons = Number(rd?.num_persons) || Number(c?.num_tenants) || 1;
    const vehs = all('vehicles').filter(v => String(v.tenant_id) === String(c?.tenant_id) && v.status !== 'inactive');
    const vehAmt = vehs.reduce((s, v) => s + Number(v.monthly_fee || 0), 0);
    return {
      room, bld, rd, hasRd, prices: P,
      rent: Number(c?.rent) || 0,
      service: roomFees(room, bld).service,
      elec: { used: elecUsed, price: P.elec, amount: Math.round(elecUsed * P.elec) },
      water: P.meter ? { mode: 'meter', qty: waterUsed, unit: P.water, amount: Math.round(waterUsed * P.water) } : { mode: 'person', qty: persons, unit: P.water, amount: Math.round(persons * P.water) },
      vehicle: { count: vehs.length, unit: vehs.length ? Math.round(vehAmt / vehs.length) : null, amount: vehAmt },
    };
  }

  /* ---------- Tính lại hoá đơn nháp khi dữ liệu nguồn thay đổi ----------
     Chỉ hoá đơn còn "mở": nháp, chưa thu, chưa gửi, thuộc kỳ mới nhất của toà. Hoá đơn đã sửa tay thì bỏ qua (liệt kê để người dùng biết).
     fields: rent (giá hợp đồng) | service (phí dịch vụ) | elec, water (chỉ số + giá) | vehicle (xe đăng ký). */
  const RECALC_FIELDS = { rent: 'Tiền phòng', service: 'Phí dịch vụ', elec: 'Tiền điện', water: 'Tiền nước', vehicle: 'Phí gửi xe' };
  const manualEdited = (inv) => Array.isArray(inv.edit_log) && inv.edit_log.some(e => !e.auto);
  // Chỉ hoá đơn do website lập (/invoices/generate, mã INVyyyymm-XXXXXX). Hoá đơn nhập từ Excel (INVyyyymm-<toà>-<phòng>)
  // mang số thật của file (phí từng phòng, giá điện bậc...) mà công thức ở đây không tái tạo được → không bao giờ tự tính lại
  const appMade = (inv) => !inv.imported && /^INV\d{6}-[A-Z0-9]{6}$/.test(String(inv.code || ''));
  function openInvoices(scope) {
    const invs = all('invoices'), rooms = byId('rooms'), contracts = byId('contracts'), per = (i) => Number(i.year) * 12 + Number(i.month);
    const newest = new Map();
    invs.forEach(i => { if (i.status !== 'cancelled') { const b = String(i.building_id ?? rooms.get(String(i.room_id))?.building_id); newest.set(b, Math.max(newest.get(b) || 0, per(i))); } });
    return invs.filter(i => {
      if (i.status !== 'draft' || Number(i.paid) > 0 || i.sent_at || !appMade(i)) return false;
      const b = String(i.building_id ?? rooms.get(String(i.room_id))?.building_id);
      if (per(i) !== newest.get(b)) return false;
      if (scope.invoice_id != null && String(i.id) !== String(scope.invoice_id)) return false;
      if (scope.building_id != null && b !== String(scope.building_id)) return false;
      if (scope.contract_id != null && String(i.contract_id) !== String(scope.contract_id)) return false;
      if (scope.tenant_id != null && String(i.tenant_id) !== String(scope.tenant_id)) return false;
      if (scope.month != null && (i.month != scope.month || i.year != scope.year)) return false;
      if (scope.room_id != null) {   // phòng con của phòng gộp: hoá đơn nằm ở phòng gộp
        const g = groupOf(scope.room_id, roomList());
        if (String(i.room_id) !== String(scope.room_id) && !(g && String(i.room_id) === String(g.id))) return false;
      }
      return !!contracts.get(String(i.contract_id)) || !scope.need_contract;
    });
  }
  // Số mới của từng khoản; khoản điện/nước chỉ tính lại khi đã có chỉ số đủ (không bao giờ đưa về 0 vì thiếu chỉ số)
  function recalcOne(inv, fields, rlist) {
    const c = get('contracts', inv.contract_id), p = billParts(c, inv.room_id, inv.month, inv.year, rlist), patch = {}, changes = [];
    const set = (part, from, to, extra) => { if (Math.round(Number(from) || 0) !== Math.round(Number(to) || 0)) changes.push({ field: part, label: RECALC_FIELDS[part], from: Number(from) || 0, to: Number(to) || 0 }); Object.assign(patch, extra); };
    if (fields.includes('rent') && c) set('rent', inv.subtotal_rent, p.rent, { subtotal_rent: p.rent });
    if (fields.includes('service')) set('service', inv.subtotal_service, p.service, { subtotal_service: p.service, service_unit: p.service || null });
    if (fields.includes('elec') && p.hasRd) set('elec', inv.subtotal_elec, p.elec.amount, { subtotal_elec: p.elec.amount, elec_used: p.elec.used, elec_price: p.elec.price });
    if (fields.includes('water') && (p.water.mode === 'person' || p.hasRd))
      set('water', inv.subtotal_water, p.water.amount, p.water.mode === 'meter' ? { subtotal_water: p.water.amount, water_used: p.water.qty, water_unit: p.water.unit } : { subtotal_water: p.water.amount, num_persons: p.water.qty, water_used: null, water_unit: p.water.unit });
    if (fields.includes('vehicle') && c) set('vehicle', inv.subtotal_vehicle, p.vehicle.amount, { subtotal_vehicle: p.vehicle.amount, vehicle_count: p.vehicle.count, vehicle_unit: p.vehicle.unit });
    if (!changes.length) return null;
    const m = { ...inv, ...patch }, total = ['subtotal_rent', 'subtotal_elec', 'subtotal_water', 'subtotal_service', 'subtotal_vehicle', 'subtotal_other'].reduce((s, k) => s + (Number(m[k]) || 0), 0) - (Number(m.discount) || 0);
    return { patch: { ...patch, total }, changes, from_total: Number(inv.total) || 0, total };
  }
  function recalcPreview(scope, fields) {
    const rlist = roomList(), R = byId('rooms'), B = byId('buildings'), T = byId('tenants');
    const items = [], skipped = [];
    openInvoices(scope).forEach(inv => {
      const r = recalcOne(inv, fields, rlist); if (!r) return;
      const row = { id: inv.id, code: inv.code, month: inv.month, year: inv.year, room: R.get(String(inv.room_id))?.code || '', building: B.get(String(inv.building_id))?.name || '',
        tenant: T.get(String(inv.tenant_id))?.name || '', changes: r.changes, from_total: r.from_total, total: r.total, reviewed: !!inv.reviewed_at };
      (manualEdited(inv) ? skipped : items).push(row);
    });
    return { items, skipped };
  }

  /* ---------- API fake — mimic REST response shape ---------- */
  function paginate(data, perPage = 50) { return { data: data, current_page: 1, per_page: perPage, total: data.length }; }

  // null khi chưa đăng nhập (không fallback về user đầu tiên)
  function currentUser() {
    const id = read('current_user_id');
    if (id === null || id === undefined) return null;
    return all('users').find(u => String(u.id) === String(id) && u.is_active !== false) || null;
  }
  function currentRole() {
    const u = currentUser(); if (!u) return null;
    return all('roles').find(r => String(r.id) === String(u.role_id)) || null;
  }

  /* ---------- Phân quyền ----------
     Quyền là chuỗi 'module:action'. users.perms (nếu có) là quyền riêng và thay hẳn quyền của vai trò; null → theo roles.perms.
     Vai trò quản trị luôn có đủ quyền. PostgreSQL kiểm tra lại bằng web.can(). */
  const MODULE_NAMES = {
    dashboard: 'Tổng quan', buildings: 'Toà nhà & phòng', contracts: 'Hợp đồng', tenants: 'Khách thuê', tamtru: 'Tạm trú', invoices: 'Hoá đơn', utilities: 'Điện nước',
    issues: 'Sự cố', vehicles: 'Phương tiện', finance: 'Thu chi', analytics: 'Phân tích', zalo: 'CSKH (Zalo/Telegram)', permissions: 'Phân quyền', settings: 'Cài đặt',
  };
  const ACTION_NAMES = { view: 'Xem', create: 'Thêm', edit: 'Sửa', delete: 'Xoá', export: 'Xuất file' };
  const isAdmin = (role) => !!role && (!!role.permissions_full || role.slug === 'admin');
  const rolePerms = (role) => role?.perms || (DB ? [] : defaultPerms(role?.slug)); // bản localStorage: chưa chỉnh thì dùng bộ mặc định
  function can(mod, action = 'view') {
    const role = currentRole(); if (!role) return false;
    return isAdmin(role) || (currentUser().perms || rolePerms(role)).includes(`${mod}:${action}`);
  }
  // Bỏ quyền lạ; có thao tác thì phải có quyền xem; phân quyền chỉ quản trị được sửa (tránh tự nâng quyền)
  function cleanPerms(list) {
    if (!Array.isArray(list)) throw fail('Danh sách quyền không hợp lệ');
    const s = new Set(list); list.forEach(p => s.add(String(p).split(':')[0] + ':view'));
    return all('permissions').map(p => `${p.module}:${p.action}`).filter(p => s.has(p) && (!p.startsWith('permissions:') || p === 'permissions:view'));
  }
  // Mọi lệnh ghi đều phải có quyền tương ứng
  function guard(base, m) {
    const seg = base.split('/')[1], mod = { rooms: 'buildings', 'contract-docs': 'contracts', owner: 'settings' }[seg] || seg;
    if (mod === 'permissions') { if (!isAdmin(currentRole())) throw fail('Chỉ tài khoản quản trị được thay đổi người dùng và phân quyền', 'FORBIDDEN'); return; }
    const act = m === 'DELETE' ? 'delete' : m === 'POST' && /^\/([\w-]+|invoices\/generate|finance\/entries|analytics\/records)$/.test(base) && base !== '/settings' ? 'create' : 'edit';
    if (!can(mod, act)) throw fail(`Tài khoản của bạn không có quyền "${ACTION_NAMES[act]}" ở mục ${MODULE_NAMES[mod] || mod}`, 'FORBIDDEN');
  }
  // Bộ quyền gợi ý theo vai trò
  function defaultPerms(slug) {
    const defaults = {
      ops_director: ['dashboard','buildings','contracts','tenants','tamtru','invoices','utilities','issues','vehicles','finance','analytics','notifications'],
      region_manager: ['dashboard','buildings','contracts','tenants','tamtru','invoices','utilities','issues','vehicles','notifications'],
      site_manager: ['dashboard','buildings','contracts','tenants','tamtru','invoices','utilities','issues','vehicles','notifications'],
      accountant: ['dashboard','invoices','finance','utilities','tenants','contracts'],
      viewer: ['dashboard','buildings','tenants','contracts','invoices','finance'],
    };
    const ok = (mod, action) => action === 'view' || !(slug === 'viewer' || (slug === 'accountant' && !['invoices', 'finance', 'utilities'].includes(mod)) || (slug === 'site_manager' && action === 'delete'));
    return (defaults[slug] || []).flatMap(mod => Object.keys(ACTION_NAMES).filter(a => ok(mod, a)).map(a => `${mod}:${a}`));
  }

  async function api(path, opts = {}) {
    if (!DB) await new Promise(r => setTimeout(r, 50)); // mimic network latency
    const m = (opts.method || 'GET').toUpperCase();
    const body = opts.body || {};
    const [base, qs] = path.split('?');
    const params = new URLSearchParams(qs || '');
    if (m !== 'GET' && !base.startsWith('/auth/')) guard(base, m);

    // --- Auth ---
    if (base === '/auth/login') {
      const u = all('users').find(x => x.email === body.email);
      if (!u) throw { error: { code: 'INVALID', message: 'Sai email hoặc mật khẩu' } };
      if (u.is_active === false) throw { error: { code: 'INACTIVE', message: 'Tài khoản đã bị khoá' } };
      write('current_user_id', u.id);
      update('users', u.id, { last_login_at: new Date().toISOString() });
      return { data: { user: u, token: 'mock_token_' + u.id } };
    }
    if (base === '/auth/me') return { data: currentUser() };
    if (base === '/auth/logout') { write('current_user_id', null); return { data: { message: 'ok' } }; }

    // --- Dashboard ---
    if (base === '/dashboard/overview') {
      const rooms = unitRooms();
      const occupied = rooms.filter(r => r.status === 'occupied').length;
      const nowD = new Date();
      const invs = all('invoices').filter(i => i.status !== 'cancelled' && i.month == nowD.getMonth() + 1 && i.year == nowD.getFullYear());
      const total = invs.reduce((s,i) => s + Number(i.total), 0);
      const paid = invs.reduce((s,i) => s + Number(i.paid), 0);
      return { data: {
        buildings: all('buildings').length,
        rooms: rooms.length,
        occupancy_rate: rooms.length ? Math.round(occupied * 100 / rooms.length * 10) / 10 : 0,
        revenue_month: total,
        collected_month: paid,
        outstanding: total - paid,
        unpaid_invoices: invs.filter(i => i.status !== 'paid').length,
        contracts_ending_soon: all('contracts').filter(c => {
          if (c.status !== 'active' || !c.end_date) return false;
          const e = new Date(c.end_date); return e > new Date() && (e - new Date()) < 30*86400000;
        }).length,
        contracts_overdue: all('contracts').filter(c => c.status === 'active' && c.end_date && new Date(c.end_date) < new Date()).length,
        import_issues: (() => { const r = read('import_report'); return r ? { error: r.by_level?.error || 0, warning: r.by_level?.warning || 0 } : null; })(),
        tamtru_overdue: residences().filter(r => r.status === 'pending').length,
        total_tenants: all('tenants').length,
      }};
    }
    // Doanh thu N tháng gần nhất, tính từ hoá đơn thật
    if (base === '/dashboard/revenue') {
      const n = Number(params.get('months')) || 6;
      const invs = all('invoices').filter(i => i.status !== 'cancelled');
      const out = [];
      for (let i = n - 1; i >= 0; i--) {
        const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i);
        const month = d.getMonth() + 1, year = d.getFullYear();
        const list = invs.filter(x => x.month == month && x.year == year);
        out.push({
          month, year,
          total: list.reduce((s, x) => s + Number(x.total || 0), 0),
          paid: list.reduce((s, x) => s + Number(x.paid || 0), 0),
        });
      }
      return { data: out };
    }
    // Dashboard: một kỳ (YYYY-MM) + 12 tháng trước đó, tất cả toà hoặc 1 toà. Chỉ đọc; mọi số lấy từ financeMonth()
    // Kỳ mặc định = tháng gần nhất (≤ tháng hiện tại) có hoá đơn — dữ liệu thật thường chưa có hoá đơn tháng mới
    if (base === '/dashboard/summary' && m === 'GET') {
      return { data: withMemo(() => {
        const D = financeData(), B = byId('buildings'), ym = (i) => `${i.year}-${String(i.month).padStart(2, '0')}`;
        const bid = params.get('building') || undefined, mine = (x) => !bid || String(x.building_id) === String(bid);
        const periods = [...new Set(D.inv.map(ym))].sort(), nowKey = todayIso().slice(0, 7);
        let key = params.get('month');
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(key || '')) key = periods.filter(p => p <= nowKey).pop() || periods[periods.length - 1] || nowKey;
        const keys = Array.from({ length: 12 }, (_, n) => addMonths(key + '-01', n - 11).slice(0, 7));
        const months = keys.map(k => ({ ...financeMonth(D, k, bid), label: `T${Number(k.slice(5))}/${k.slice(2, 4)}` }));
        const prevKey = keys[10], today = todayIso();
        const inv = D.inv.filter(i => ym(i) === key && mine(i)), sum = (l, f) => l.reduce((s, x) => s + (Number(f(x)) || 0), 0);
        // Cơ cấu doanh thu: gộp còn 4 nhóm (4 màu biểu đồ); "Khác" = phần còn lại để tổng khớp doanh thu
        const rent = sum(inv, i => i.subtotal_rent), util = sum(inv, i => (Number(i.subtotal_elec) || 0) + (Number(i.subtotal_water) || 0));
        const svc = sum(inv, i => (Number(i.subtotal_service) || 0) + (Number(i.subtotal_vehicle) || 0)), total = sum(inv, i => i.total);
        const mix = [{ key: 'rent', label: 'Tiền phòng', amount: rent }, { key: 'util', label: 'Điện nước', amount: util },
          { key: 'svc', label: 'Dịch vụ & gửi xe', amount: svc }, { key: 'other', label: 'Khác', amount: Math.max(0, total - rent - util - svc) }];
        // Tình trạng thu tiền của kỳ: số hoá đơn và số tiền
        const st = { paid: [], partial: [], unpaid: [], overdue: [] };
        inv.forEach(i => { const t = Number(i.total) || 0, p = Number(i.paid) || 0;
          if (t > 0 && p >= t) st.paid.push(i); else if (p > 0) st.partial.push(i);
          else if (i.due_date && String(i.due_date).slice(0, 10) < today) st.overdue.push(i); else st.unpaid.push(i); });
        const status = Object.entries(st).map(([k, l]) => ({ key: k, count: l.length, amount: sum(l, i => k === 'paid' ? i.total : Math.max(0, i.total - i.paid)) }));
        const buildings = [...B.values()].filter(mine).map(b => {
          const c = financeMonth(D, key, b.id), p = financeMonth(D, prevKey, b.id);
          return { id: b.id, name: b.name, ...c, prev_revenue: p.revenue, prev_rate: p.rate };
        });
        return { key, building: bid || null, periods, months, cur: months[11], prev: months[10], mix, status, buildings, finance: can('finance', 'view') };
      }) };
    }

    // --- Buildings ---
    if (base === '/buildings' && m === 'GET') {
      const units = unitRooms();
      const bs = all('buildings').map(b => ({
        ...b,
        owner: all('owners').find(o => o.id === b.owner_id),
        rooms: units.filter(r => r.building_id === b.id)
      }));
      const s = params.get('search')?.toLowerCase() || '';
      return { data: paginate(s ? bs.filter(b => b.name.toLowerCase().includes(s) || b.address.toLowerCase().includes(s)) : bs) };
    }
    if (base === '/buildings' && m === 'POST') {
      const { rooms_bulk, rooms: roomList, ...bData } = body;
      if (!bData.name || !bData.address) throw { error: { code: 'VALIDATION', message: 'Thiếu tên hoặc địa chỉ toà' } };
      if (bData.code && all('buildings').some(x => (x.code || '').toLowerCase() === String(bData.code).toLowerCase()))
        throw { error: { code: 'DUPLICATE', message: 'Mã toà đã tồn tại' } };
      Object.assign(bData, feeInput(bData, ['service_fee', 'vehicle_fee']));
      const b = create('buildings', bData);
      // Ưu tiên danh sách phòng tường minh [{code, floor}] (form gửi đúng như preview)
      const list = [];
      if (Array.isArray(roomList)) roomList.forEach(r => list.push({ code: String(r.code), floor: String(r.floor) }));
      else (rooms_bulk || []).forEach(cfg => {
        for (let i = 0; i < cfg.rooms_per_floor; i++) {
          const code = cfg.start_number ? String(cfg.start_number + i)
            : (isNaN(cfg.floor) ? cfg.floor.toUpperCase() + (i+1) : cfg.floor + String(i+1).padStart(2,'0'));
          list.push({ code, floor: cfg.floor });
        }
      });
      list.forEach(r => create('rooms', {
        id: nextRoomId(), building_id: b.id, code: r.code, floor: r.floor,
        area: b.default_area || null, base_price: b.default_price || 0, status: 'vacant', max_tenants: 2,
      }));
      return { data: b };
    }
    if (base.match(/^\/buildings\/[\w-]+$/) && m === 'GET') {
      const b = get('buildings', base.split('/')[2]);
      if (!b) throw { error: { code: 'NOT_FOUND', message: 'Không tìm thấy toà nhà' } };
      return { data: { ...b, rooms: unitRooms().filter(r => String(r.building_id) === String(b.id)) } };
    }
    if (base.match(/^\/buildings\/[\w-]+$/) && (m === 'PUT' || m === 'PATCH')) {
      const id = base.split('/')[2];
      const { rooms, rooms_bulk, id: _ignore, ...patch } = body;
      if (patch.code && all('buildings').some(x => String(x.id) !== String(id) && (x.code || '').toLowerCase() === String(patch.code).toLowerCase()))
        throw { error: { code: 'DUPLICATE', message: 'Mã toà đã tồn tại' } };
      Object.assign(patch, feeInput(patch, ['service_fee', 'vehicle_fee']));
      const b = update('buildings', id, patch);
      if (!b) throw { error: { code: 'NOT_FOUND', message: 'Không tìm thấy toà nhà' } };
      return { data: b };
    }
    if (base.match(/^\/buildings\/[\w-]+$/) && m === 'DELETE') {
      const id = base.split('/')[2];
      const rooms = all('rooms').filter(r => String(r.building_id) === String(id));
      if (rooms.some(r => r.status === 'reserved')) throw fail('Toà còn phòng đang được đặt cọc, không thể xoá', 'CONFLICT');
      if (rooms.some(r => r.status === 'occupied'))
        throw { error: { code: 'CONFLICT', message: 'Toà còn phòng đang có khách thuê, không thể xoá' } };
      const roomIds = new Set(rooms.map(r => String(r.id)));
      write('rooms', all('rooms').filter(r => !roomIds.has(String(r.id))));
      remove('buildings', id);
      return { data: { message: 'deleted' } };
    }

    // --- Rooms ---
    if (base === '/rooms' && m === 'POST') {
      const v = validateRoom(body, null);
      const r = create('rooms', {
        id: nextRoomId(), building_id: body.building_id, code: v.code, floor: String(body.floor || ''),
        area: body.area !== '' && body.area != null ? Number(body.area) : null,
        base_price: Number(body.base_price) || 0, max_tenants: Number(body.max_tenants) || 2,
        status: body.status === 'maintenance' ? 'maintenance' : 'vacant',
        ...feeInput(body, ['service_fee', 'vehicle_fee']),
      });
      return { data: r };
    }
    if (base.match(/^\/rooms\/[\w-]+$/) && (m === 'PUT' || m === 'PATCH')) {
      const id = base.split('/')[2];
      const cur = get('rooms', id);
      if (!cur) throw { error: { code: 'NOT_FOUND', message: 'Không tìm thấy phòng' } };
      const v = validateRoom({ ...cur, ...body }, cur);
      const patch = { code: v.code };
      if ('floor' in body) patch.floor = String(body.floor || '');
      if ('area' in body) patch.area = body.area !== '' && body.area != null ? Number(body.area) : null;
      if ('base_price' in body) patch.base_price = Number(body.base_price) || 0;
      if ('max_tenants' in body) patch.max_tenants = Number(body.max_tenants) || 1;
      Object.assign(patch, feeInput(body, ['service_fee', 'vehicle_fee']));
      // Trạng thái "occupied" chỉ do hợp đồng quyết định (kể cả hợp đồng của phòng gộp)
      if ('status' in body && !['occupied', 'reserved'].includes(roomList().find(r => String(r.id) === String(id)).status)) patch.status = body.status === 'maintenance' ? 'maintenance' : 'vacant';
      return { data: update('rooms', id, patch) };
    }
    if (base.match(/^\/rooms\/[\w-]+$/) && m === 'DELETE') {
      const r = get('rooms', base.split('/')[2]);
      if (!r) throw { error: { code: 'NOT_FOUND', message: 'Không tìm thấy phòng' } };
      if (r.status === 'reserved') throw fail('Phòng đang được đặt cọc, huỷ hợp đồng cọc trước khi xoá', 'CONFLICT');
      if (r.status === 'occupied') throw { error: { code: 'CONFLICT', message: 'Phòng đang có khách thuê, kết thúc hợp đồng trước khi xoá' } };
      const grp = groupOf(r.id, roomList());
      if (grp) throw fail(`Phòng ${r.code} nằm trong phòng gộp ${grp.code}. Sửa hoặc xoá phòng gộp trước`, 'CONFLICT');
      remove('rooms', r.id);
      return { data: { message: 'deleted' } };
    }
    if (base === '/rooms') {
      let rs = roomList().map(r => ({
        ...r,
        building: all('buildings').find(b => b.id === r.building_id),
        active_contract: all('contracts').find(c => c.id === r.current_contract_id)
      }));
      if (params.get('building_id')) rs = rs.filter(r => r.building_id == params.get('building_id'));
      if (params.get('status')) rs = rs.filter(r => r.status === params.get('status'));
      // Số xe đang gửi = xe còn hiệu lực của khách đứng tên hợp đồng (như lúc lập hoá đơn). Phòng con của phòng gộp: tính ở phòng gộp
      const vehBy = new Map();
      all('vehicles').filter(v => v.status !== 'inactive').forEach(v => { const k = String(v.tenant_id); vehBy.set(k, (vehBy.get(k) || []).concat(v)); });
      rs.forEach(r => {
        if (r.active_contract) r.active_contract.tenant = all('tenants').find(t => t.id === r.active_contract.tenant_id);
        r.fees = roomFees(r, r.building);
        const vs = r.active_contract && !r.group ? vehBy.get(String(r.active_contract.tenant_id)) || [] : null;
        r.vehicle_count = vs ? vs.length : null;
        r.vehicle_total = vs ? vs.reduce((s, v) => s + (Number(v.monthly_fee) || 0), 0) : null;
      });
      return { data: paginate(rs) };
    }

    // --- Tenants ---
    // Không có tab → tất cả khách (dùng cho ô chọn khách). tab: living | missing | no_tamtru | none | left
    if (base === '/tenants' && m === 'GET') {
      const every = tenantRows(), bid = params.get('building_id');
      const scope = bid ? every.filter(t => String(t.home?.building?.id) === bid) : every;
      const tabs = {
        living: scope.filter(t => t.state === 'living'), missing: scope.filter(t => t.state !== 'left' && t.missing.length),
        no_tamtru: scope.filter(t => t.state === 'living' && t.tamtru === 'pending'), none: scope.filter(t => t.state === 'none'), left: scope.filter(t => t.state === 'left'),
      };
      let list = params.get('tab') ? tabs[params.get('tab')] || [] : scope;
      const at = (t) => `${t.home?.building?.name || '~'} ${t.home?.code || ''} ${t.name}`; // theo toà, phòng
      if (params.get('tab')) list.sort((a, b) => at(a).localeCompare(at(b), 'vi', { numeric: true }));
      const s = fold(params.get('search'));
      if (s) list = list.filter(t => fold([t.name, t.phone, t.home?.code, t.home?.building?.name].join(' ')).includes(s));
      return { data: { ...paginate(list), counts: Object.fromEntries(Object.entries(tabs).map(([k, v]) => [k, v.length])), rooms: new Set(tabs.living.map(t => String(t.home?.id))).size } };
    }
    // Khách theo từng toà: mọi phòng của toà (kể cả phòng trống) kèm khách đang ở
    if (base === '/tenants/by-building' && m === 'GET') {
      const byRoom = new Map();
      tenantRows().filter(t => t.state === 'living').forEach(t => { const k = String(t.home?.id); byRoom.set(k, [...(byRoom.get(k) || []), t]); });
      const rooms = roomList(), num = (x) => /^\d+$/.test(x || '') ? Number(x) : -1;
      return { data: all('buildings').map(b => {
        // Phòng gộp đang thuê: 1 dòng thay cho các phòng con. Số phòng vẫn đếm theo phòng con
        const own = rooms.filter(r => String(r.building_id) === String(b.id)), units = own.filter(r => !r.parts), has = (id) => byRoom.has(String(id));
        const rs = own.filter(r => r.parts ? has(r.id) : has(r.id) || !r.group || !has(r.group.id))
          .sort((x, y) => num(x.floor) - num(y.floor) || String(x.code).localeCompare(String(y.code), 'vi', { numeric: true }))
          .map(r => ({ id: r.id, code: r.code, floor: r.floor, status: r.status, parts: r.parts, tenants: byRoom.get(String(r.id)) || [] }));
        const ts = rs.flatMap(r => r.tenants);
        return { id: b.id, code: b.code, name: b.name, address: b.address, rooms: rs, tenant_count: ts.length, room_count: units.length, occupied: units.filter(r => has(r.id) || (r.group && has(r.group.id))).length,
          people: ts.reduce((n, t) => n + (Number(t.active_contract.num_tenants) || 1), 0) };
      }) };
    }
    if (base.match(/^\/tenants\/[\w-]+$/) && m === 'GET') {
      const t = tenantRows().find(x => String(x.id) === base.split('/')[2]);
      if (!t) throw fail('Không tìm thấy khách thuê', 'NOT_FOUND');
      const mine = (k) => all(k).filter(x => String(x.tenant_id) === String(t.id)), bs = all('buildings');
      const contracts = mine('contracts').map(c => { const r = get('rooms', c.room_id); return { ...c, room: r && { ...r, building: bs.find(b => String(b.id) === String(r.building_id)) } }; })
        .sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)));
      const debt = mine('invoices').filter(i => i.status !== 'cancelled').reduce((s, i) => s + Math.max(0, Number(i.total) - Number(i.paid)), 0);
      return { data: { ...t, ...await secret('tenant', t), contracts, debt } };
    }
    if (base === '/tenants' && m === 'POST') {
      const tf = tenantInput(body.tenant || body, true), vs = vehicleInput(body.vehicles), c = body.contract;
      const dup = all('tenants').find(t => t.phone && t.phone === tf.phone);
      if (dup && !body.allow_duplicate) throw fail(`Số điện thoại ${tf.phone} đã có ở khách "${dup.name}"`, 'DUP_PHONE');
      let t, contract = null;
      if (c?.room_id) { // dùng chung nghiệp vụ lập hợp đồng (kiểm tra phòng, số hợp đồng, tạm trú)
        contract = (await api('/contracts', { method: 'POST', body: { ...c, tenant: tf, declare_tamtru: !!body.declare_tamtru } })).data;
        t = get('tenants', contract.tenant_id);
      } else t = create('tenants', tf);
      vs.forEach(({ id, ...v }) => create('vehicles', { ...v, tenant_id: t.id, contract_id: contract?.id || null, active_from: contract?.start_date || todayIso(), status: 'active' }));
      return { data: { ...t, contract } };
    }
    if (base.match(/^\/tenants\/[\w-]+$/) && m === 'PUT') {
      const t = get('tenants', base.split('/')[2]);
      if (!t) throw fail('Không tìm thấy khách thuê', 'NOT_FOUND');
      const tf = tenantInput(body.tenant, false), vs = vehicleInput(body.vehicles); // hồ sơ cũ có thể còn thiếu giấy tờ
      const c = all('contracts').find(x => String(x.tenant_id) === String(t.id) && x.status === 'active');
      await saveTenant(t, tf);
      if (Array.isArray(body.vehicles)) {
        all('vehicles').filter(v => String(v.tenant_id) === String(t.id) && v.status !== 'inactive' && !vs.some(x => String(x.id) === String(v.id)))
          .forEach(v => update('vehicles', v.id, { status: 'inactive' }));
        vs.forEach(({ id, ...v }) => {
          const old = id && get('vehicles', id);
          if (old && String(old.tenant_id) === String(t.id)) update('vehicles', id, v);
          else create('vehicles', { ...v, tenant_id: t.id, contract_id: c?.id || null, active_from: todayIso(), status: 'active' });
        });
      }
      return { data: get('tenants', t.id) };
    }
    if (base.match(/^\/tenants\/[\w-]+$/) && m === 'DELETE') {
      const t = get('tenants', base.split('/')[2]), own = (k) => all(k).filter(x => String(x.tenant_id) === String(t.id));
      if (!t) throw fail('Không tìm thấy khách thuê', 'NOT_FOUND');
      if (own('contracts').length || own('invoices').length) throw fail('Khách đã có hợp đồng hoặc hoá đơn nên phải giữ hồ sơ. Khi khách rời đi, hãy kết thúc hợp đồng.', 'CONFLICT');
      own('vehicles').forEach(v => update('vehicles', v.id, { status: 'inactive' }));
      remove('tenants', t.id);
      return { data: { message: 'deleted' } };
    }

    // --- Contracts ---
    // Hợp đồng thuê: bảng contracts. Bản nháp & hợp đồng cọc: bảng contract_docs (không lẫn vào HĐ đang thu tiền).
    if (base === '/contracts' && m === 'GET') {
      const today = todayIso(), soon = addMonths(today, 1);
      const withRoom = (id) => { const r = get('rooms', id); return r ? { ...r, building: get('buildings', r.building_id) } : null; };
      const cs = all('contracts').map(c => ({ ...c, tenant: get('tenants', c.tenant_id), room: withRoom(c.room_id), is_overdue: c.status === 'active' && !!c.end_date && c.end_date < today }));
      const docs = all('contract_docs').filter(d => d.status === 'open').map(d => ({
        ...d, tenant: d.data.tenant || {}, room: withRoom(d.data.room_id), start_date: d.data.start_date, end_date: d.kind === 'deposit' ? d.data.hold_until : d.data.end_date,
        deposit: d.data.deposit, is_overdue: d.kind === 'deposit' && !!d.data.hold_until && d.data.hold_until < today }));
      const tabs = {
        active: cs.filter(c => c.status === 'active'),
        // Sắp hết = còn ≤ 1 tháng hoặc đã quá hạn, cần gia hạn / thanh lý
        ending_soon: cs.filter(c => c.status === 'active' && c.end_date && c.end_date <= soon),
        ended: cs.filter(c => c.status === 'ended' || c.status === 'cancelled'),
        deposit: docs.filter(d => d.kind === 'deposit'),
        draft: docs.filter(d => d.kind === 'draft'),
      };
      let list = tabs[params.get('tab') || 'active'] || [];
      const s = (params.get('search') || '').trim().toLowerCase();
      if (s) list = list.filter(c => [c.code, c.tenant?.name, c.tenant?.phone, c.room?.code, c.room?.building?.name].join(' ').toLowerCase().includes(s));
      return { data: { ...paginate(list), counts: Object.fromEntries(Object.entries(tabs).map(([k, v]) => [k, v.length])) } };
    }
    if (base === '/contracts' && m === 'POST') {
      const src = body.doc_id ? get('contract_docs', body.doc_id) : null;
      const tf = tenantInput(body.tenant, true), v = contractInput(body, true);
      const room = roomList().find(r => String(r.id) === String(body.room_id));
      if (!room) throw fail('Chưa chọn phòng');
      const heldByThis = src?.kind === 'deposit' && String(src.data.room_id) === String(room.id);
      if (room.status !== 'vacant' && !(room.status === 'reserved' && heldByThis))
        throw fail(roomBusy(room), 'CONFLICT');
      let t = body.tenant_id ? get('tenants', body.tenant_id) : null;
      if (body.tenant_id && !t) throw fail('Không tìm thấy khách thuê');
      const code = contractCode(body.code, t, v.signed_date);
      t = t ? await saveTenant(t, tf) : create('tenants', tf);
      const c = create('contracts', { ...v, code, room_id: room.id, tenant_id: t.id, owner_id: get('buildings', room.building_id)?.owner_id || all('owners')[0]?.id || 1, status: 'active' });
      update('rooms', room.id, { status: 'occupied', current_contract_id: c.id });
      // Tắt nhắc → ghi rõ là không cần khai, vì hợp đồng mới mặc định nằm ở "Chưa đăng ký"
      if ('declare_tamtru' in body && can('tamtru', 'create')) create('tamtru_records', { tenant_id: t.id, contract_id: c.id, ...(body.declare_tamtru ? { status: 'pending' } : { status: 'removed', note: 'Không cần nhắc khai tạm trú' }) });
      if (src) {
        update('contract_docs', src.id, { status: 'converted' });
        // Khách cọc phòng này nhưng ký phòng khác → trả phòng đã giữ
        if (src.kind === 'deposit' && !heldByThis) releaseRoom(src.data.room_id);
      }
      return { data: c };
    }
    if (base.match(/^\/contracts\/[\w-]+$/) && m === 'GET') {
      const c = get('contracts', base.split('/')[2]);
      if (!c) throw fail('Không tìm thấy hợp đồng', 'NOT_FOUND');
      const t = get('tenants', c.tenant_id) || {}, room = get('rooms', c.room_id), building = room ? get('buildings', room.building_id) : null;
      return { data: { contract: c, room, building, tenant: { ...t, ...await secret('tenant', t) }, owner: await ownerFull(c.owner_id) } };
    }
    if (base.match(/^\/contracts\/[\w-]+$/) && m === 'PUT') {
      const c = get('contracts', base.split('/')[2]);
      if (!c) throw fail('Không tìm thấy hợp đồng', 'NOT_FOUND');
      const v = contractInput(body, true), t = get('tenants', c.tenant_id);
      const code = body.code && body.code.trim() !== c.code ? contractCode(body.code) : c.code;
      if (t) await saveTenant(t, tenantInput(body.tenant, false)); // khách nhập từ Excel có thể còn thiếu CCCD / SĐT
      return { data: update('contracts', c.id, { ...v, code }) };
    }
    if (base.match(/^\/contracts\/[\w-]+\/renew$/) && m === 'POST') {
      const c = get('contracts', base.split('/')[2]);
      if (!c || c.status !== 'active') throw fail('Chỉ gia hạn được hợp đồng đang hiệu lực');
      const end = body.end_date || '', rent = Number(body.rent);
      if (!c.start_date) throw fail('Hợp đồng chưa có ngày bắt đầu — bấm Sửa để bổ sung trước khi gia hạn');
      if (!isDate(end) || end <= (c.end_date || c.start_date)) throw fail('Ngày kết thúc mới phải sau ngày kết thúc hiện tại');
      if (!(rent > 0)) throw fail('Giá thuê không hợp lệ');
      return { data: update('contracts', c.id, { end_date: end, rent, duration_months: monthsBetween(c.start_date, end) }) };
    }
    if (base.match(/^\/contracts\/[\w-]+\/terminate$/)) {
      const c = get('contracts', base.split('/')[2]), today = todayIso();
      if (!c) throw fail('Không tìm thấy hợp đồng', 'NOT_FOUND');
      if (c.status !== 'active') throw fail('Hợp đồng này đã kết thúc');
      // Chưa tới ngày vào ở → huỷ, giữ nguyên thời hạn; còn lại → kết thúc hôm nay (hoặc giữ ngày hết hạn nếu đã qua)
      if (c.start_date && c.start_date >= today) update('contracts', c.id, { status: 'cancelled' });
      else update('contracts', c.id, { status: 'ended', end_date: c.end_date && c.end_date < today ? c.end_date : today });
      releaseRoom(c.room_id, c.id);
      // Khách đã đăng ký tạm trú → chuyển sang "cần xoá tạm trú"
      all('tamtru_records')
        .filter(t => String(t.contract_id) === String(c.id) && t.status === 'done')
        .forEach(t => update('tamtru_records', t.id, { status: 'remove' }));
      return { data: { message: 'ended' } };
    }

    // --- Bản nháp & hợp đồng cọc ---
    if (base === '/contract-docs' && m === 'POST' || base.match(/^\/contract-docs\/[\w-]+$/) && m === 'PUT') {
      const old = m === 'PUT' ? get('contract_docs', base.split('/')[2]) : null;
      if (m === 'PUT' && old?.status !== 'open') throw fail('Không tìm thấy bản nháp / hợp đồng cọc', 'NOT_FOUND');
      const kind = old ? old.kind : body.kind === 'deposit' ? 'deposit' : 'draft';
      const { kind: _k, doc_id, ...data } = body;
      if (kind === 'deposit') {
        Object.assign(data, contractInput(body, false), { tenant: tenantInput(body.tenant, true) });
        if (!(data.deposit > 0)) throw fail('Chưa nhập tiền cọc');
        if (!isDate(body.hold_until)) throw fail('Chưa nhập hạn giữ phòng');
        if (isDate(data.signed_date) && body.hold_until < data.signed_date) throw fail('Hạn giữ phòng phải sau ngày ký');
        const room = roomList().find(r => String(r.id) === String(body.room_id)), keep = old && String(old.data.room_id) === String(body.room_id);
        if (!room) throw fail('Chưa chọn phòng');
        if (!keep) {
          if (room.status !== 'vacant') throw fail(roomBusy(room), 'CONFLICT');
          if (old) releaseRoom(old.data.room_id);
          update('rooms', room.id, { status: 'reserved' });
        }
      }
      const code = kind === 'draft' ? (body.code || '').trim() : old?.code === (body.code || '').trim() && old ? old.code
        : contractCode(body.code, body.tenant_id ? get('tenants', body.tenant_id) : null, data.signed_date, 'HDC');
      data.code = code;
      const rec = old ? update('contract_docs', old.id, { code, data }) : create('contract_docs', { kind, status: 'open', code, data });
      return { data: rec };
    }
    if (base.match(/^\/contract-docs\/[\w-]+$/) && m === 'GET') {
      const d = get('contract_docs', base.split('/')[2]);
      if (!d) throw fail('Không tìm thấy bản nháp / hợp đồng cọc', 'NOT_FOUND');
      const room = get('rooms', d.data.room_id), building = room ? get('buildings', room.building_id) : null;
      const tenant = { ...d.data.tenant, ...await secret('doc', { id: d.id, cccd: d.data.tenant?.cccd }) };
      return { data: { doc: d, contract: { ...d.data, code: d.code }, room, building, tenant, owner: await ownerFull(building?.owner_id) } };
    }
    if (base.match(/^\/contract-docs\/[\w-]+\/cancel$/) && m === 'POST') {
      const d = get('contract_docs', base.split('/')[2]);
      if (d?.status !== 'open') throw fail('Không tìm thấy bản nháp / hợp đồng cọc', 'NOT_FOUND');
      update('contract_docs', d.id, { status: 'cancelled' });
      if (d.kind === 'deposit') releaseRoom(d.data.room_id);
      return { data: { message: 'ok' } };
    }

    // --- Chủ nhà (Bên A trên hợp đồng) ---
    if (base === '/owner' && m === 'GET') return { data: await ownerFull(params.get('id')) };
    if (base === '/owner' && m === 'PUT') {
      const o = get('owners', body.id) || all('owners')[0];
      if (!o) throw fail('Chưa có chủ nhà trong hệ thống');
      const p = {};
      ['name', 'phone', 'address', 'cccd', 'cccd_date', 'cccd_place', 'bank_holder', 'bank_account', 'bank_name'].forEach(k => { if (k in body) p[k] = String(body[k] ?? '').trim(); });
      if ('name' in p && !p.name) throw fail('Thiếu họ tên chủ nhà');
      if (p.cccd && !/^(\d{9}|\d{12})$/.test(p.cccd)) throw fail('Số căn cước phải có 12 số (CMND cũ: 9 số)');
      const cur = await secret('owner', o);
      ['cccd', 'bank_account'].forEach(k => { if (p[k] === (cur[k] || '')) delete p[k]; });
      update('owners', o.id, p);
      return { data: { message: 'ok' } };
    }

    // --- Invoices ---
    if (base === '/invoices') {
      let is = all('invoices').map(i => ({
        ...i,
        room: all('rooms').find(r => r.id === i.room_id),
        tenant: all('tenants').find(t => t.id === i.tenant_id),
        building: all('buildings').find(b => b.id === i.building_id),
      }));
      if (params.get('month')) is = is.filter(i => i.month == params.get('month'));
      if (params.get('year')) is = is.filter(i => i.year == params.get('year'));
      return { data: paginate(is) };
    }
    // Kết quả kiểm tra tự động của mọi hoá đơn trong tháng (để tổng hợp theo toà). Cùng quy tắc với GET /invoices/:id
    if (base === '/invoices/checks' && m === 'GET') {
      const mo = params.get('month'), yr = params.get('year');
      return { data: withMemo(() => all('invoices').filter(i => i.month == mo && i.year == yr && i.status !== 'cancelled').map(i => {
        const cs = invoiceDetail(i.id)?.checks || [], err = cs.filter(c => c.level === 'error'), warn = cs.filter(c => c.level === 'warning');
        return { id: i.id, building_id: i.building_id, errors: err.length, warnings: warn.length, messages: [...err, ...warn].map(c => `${c.field}: ${c.message}`) };
      })) };
    }
    // Hoá đơn nháp lệch với dữ liệu hiện tại (sau khi sửa phí phòng/toà, giá hợp đồng, chỉ số, xe...). Chỉ xem, không ghi
    const recalcArgs = (src) => {
      const scope = {}; ['invoice_id', 'building_id', 'room_id', 'contract_id', 'tenant_id', 'month', 'year'].forEach(k => { const v = src(k); if (v !== null && v !== undefined && v !== '') scope[k] = v; });
      const fields = String(src('fields') || Object.keys(RECALC_FIELDS).join(',')).split(',').filter(f => f in RECALC_FIELDS);
      return { scope, fields };
    };
    if (base === '/invoices/recalc' && m === 'GET') {
      const { scope, fields } = recalcArgs(k => params.get(k));
      return { data: withMemo(() => recalcPreview(scope, fields)) };
    }
    // Áp dụng: tính lại đúng các hoá đơn đã chọn (server tự tính, không nhận số từ trang)
    if (base === '/invoices/recalc' && m === 'POST') {
      const { fields } = recalcArgs(k => Array.isArray(body[k]) ? body[k].join(',') : body[k]);
      const ids = new Set((body.ids || []).map(String)), why = String(body.reason || 'Dữ liệu nguồn thay đổi').slice(0, 160);
      const u = currentUser(), at = new Date().toISOString(), rlist = roomList(), done = [];
      openInvoices({}).filter(i => ids.has(String(i.id)) && !manualEdited(i)).forEach(inv => {
        const r = recalcOne(inv, fields, rlist); if (!r) return;
        const log = (Array.isArray(inv.edit_log) ? inv.edit_log : []).concat({ at, by: u?.name || '', by_id: u?.id ?? null, note: 'Tự tính lại: ' + why, auto: true, changes: r.changes.concat({ field: 'total', label: 'Tổng', from: r.from_total, to: r.total }) }).slice(-20);
        update('invoices', inv.id, { ...r.patch, edit_log: log, ...(inv.reviewed_at ? { review_total: null } : {}), image_file: null, image_saved_at: null });
        done.push({ id: inv.id, code: inv.code, from_total: r.from_total, total: r.total });
      });
      return { data: { updated: done.length, invoices: done } };
    }
    if (base === '/invoices/generate') {
      const { building_id, month, year } = body;
      const contracts = all('contracts').filter(c => {
        const r = all('rooms').find(x => x.id === c.room_id);
        return r?.building_id == building_id && c.status === 'active';
      });
      const bld = get('buildings', building_id) || {};
      const dueDay = bldPrices(bld).dueDay;
      // Phòng gộp đang thuê: chỉ lập 1 hoá đơn gộp, bỏ qua hợp đồng lẻ còn sót của phòng con
      const rlist = roomList(), active = new Set(contracts.map(c => String(c.room_id)));
      const inGroup = new Set(rlist.filter(r => r.parts && active.has(String(r.id))).flatMap(r => r.parts.map(p => String(p.id))));
      const created = [], missingReadings = [], grouped = [];
      let existingCount = 0;
      contracts.forEach(c => {
        if (inGroup.has(String(c.room_id))) return grouped.push(c.room_id);
        const existing = all('invoices').find(i => String(i.contract_id) === String(c.id) && i.month == month && i.year == year);
        if (existing) { existingCount++; return; }
        const p = billParts(c, c.room_id, month, year, rlist);
        if (!p.rd || p.rd.missing?.length) missingReadings.push(c.room_id);
        const total = p.rent + p.elec.amount + p.water.amount + p.service + p.vehicle.amount;
        const due = new Date(year, month - 1, Number(bld.payment_day) || dueDay);
        const inv = create('invoices', {
          code: 'INV' + year + String(month).padStart(2,'0') + '-' + uid('').slice(-6).toUpperCase(),
          type: 'monthly', contract_id: c.id, room_id: c.room_id, tenant_id: c.tenant_id,
          building_id, month, year,
          elec_used: p.elec.used, elec_price: p.elec.price, num_persons: p.water.mode === 'person' ? p.water.qty : (Number(p.rd?.num_persons) || Number(c.num_tenants) || 1),
          water_used: p.water.mode === 'meter' ? p.water.qty : null, water_unit: p.water.unit,
          vehicle_count: p.vehicle.count, vehicle_unit: p.vehicle.unit, service_unit: p.service || null,
          subtotal_rent: p.rent, subtotal_elec: p.elec.amount, subtotal_water: p.water.amount,
          subtotal_service: p.service, subtotal_vehicle: p.vehicle.amount, subtotal_other: 0, discount: 0, total, paid: 0,
          status: 'draft', due_date: `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`,
        });
        created.push(inv);
      });
      return { data: { building_id, created_count: created.length, existing_count: existingCount, invoices: created, missing_readings: missingReadings.length, skipped_grouped: grouped.length } };
    }
    if (/^\/invoices\/[\w-]+\/(payments|review|send)$/.test(base) && get('invoices', base.split('/')[2])?.status === 'cancelled')
      throw { error: { code: 'CANCELLED', message: 'Hoá đơn này đã huỷ nên không ghi thu, kiểm tra hay gửi được' } };
    if (base.match(/^\/invoices\/[\w-]+\/payments$/)) {
      const id = base.split('/')[2];
      const inv = get('invoices', id);
      if (inv) {
        const paid = Number(inv.paid) + Number(body.amount);
        update('invoices', id, { paid, status: paid >= inv.total ? 'paid' : 'partial' });
      }
      return { data: { message: 'ok' } };
    }
    /* Sửa hoá đơn sai. Server tính lại mọi khoản từ số lượng × đơn giá rồi cập nhật các dữ liệu liên quan:
       - chỉ số điện nước của phòng tháng đó (nếu chọn cập nhật chỉ số) và chỉ số đầu tháng sau nếu nó đang nối tiếp chỉ số cũ;
       - trạng thái thu tiền theo tổng mới; kết quả kiểm tra bị huỷ (phải kiểm tra lại), ảnh đã xuất không còn đúng;
       - lịch sử sửa (edit_log). Thu chi, phân tích, nhắc nợ CSKH đọc thẳng từ hoá đơn nên tự cập nhật. */
    if (base.match(/^\/invoices\/[\w-]+$/) && m === 'PUT') {
      const id = base.split('/')[2], inv = get('invoices', id);
      if (!inv) throw fail('Không tìm thấy hoá đơn', 'NOT_FOUND');
      if (inv.status === 'cancelled') throw fail('Hoá đơn đã huỷ, không sửa được', 'CANCELLED');
      const note = String(body.note || '').trim();
      if (!note) throw fail('Ghi lý do sửa hoá đơn');
      const num = (k, def = 0) => { const v = feeNum(body[k]); if (v === null) return def; if (v < 0) throw fail('Số tiền, số lượng và chỉ số không được âm'); return v; };
      const money = (q, u) => Math.round(q * u);
      const rd = body.reading && typeof body.reading === 'object' ? body.reading : null;
      const R = rd ? { elec_start: feeNum(rd.elec_start), elec_end: feeNum(rd.elec_end), water_start: feeNum(rd.water_start), water_end: feeNum(rd.water_end) } : null;
      if (R && R.elec_start != null && R.elec_end != null && R.elec_end < R.elec_start) throw fail('Chỉ số điện mới nhỏ hơn chỉ số cũ');
      if (R && R.water_start != null && R.water_end != null && R.water_end < R.water_start) throw fail('Chỉ số nước mới nhỏ hơn chỉ số cũ');
      const waterMeter = body.water_mode === 'meter';
      const v = {
        subtotal_rent: num('subtotal_rent'),
        elec_used: R && R.elec_start != null && R.elec_end != null ? Math.round((R.elec_end - R.elec_start) * 100) / 100 : num('elec_used'),
        elec_price: num('elec_price'),
        subtotal_service: num('subtotal_service'),
        vehicle_count: Math.round(num('vehicle_count')), vehicle_unit: num('vehicle_unit'),
        subtotal_other: num('subtotal_other'), other_note: String(body.other_note || '').trim().slice(0, 120),
        discount: num('discount'),
      };
      const wq = waterMeter ? (R && R.water_start != null && R.water_end != null ? Math.round((R.water_end - R.water_start) * 100) / 100 : num('water_used')) : Math.round(num('num_persons'));
      Object.assign(v, waterMeter ? { water_used: wq } : { num_persons: wq, water_used: null }, { water_unit: num('water_unit') });
      v.subtotal_elec = money(v.elec_used, v.elec_price);
      v.subtotal_water = money(wq, v.water_unit);
      v.subtotal_vehicle = money(v.vehicle_count, v.vehicle_unit);
      v.service_unit = v.subtotal_service || null;
      if (v.subtotal_other && !v.other_note) throw fail('Ghi nội dung cho khoản khác để khách hiểu');
      v.total = v.subtotal_rent + v.subtotal_elec + v.subtotal_water + v.subtotal_service + v.subtotal_vehicle + v.subtotal_other - v.discount;
      if (!(v.total > 0)) throw fail('Tổng hoá đơn phải lớn hơn 0');
      if (body.due_date !== undefined) { if (body.due_date && !isDate(body.due_date)) throw fail('Hạn thanh toán không hợp lệ'); v.due_date = body.due_date || null; }

      // Chỉ số điện nước: chỉ sửa được trên phòng thật (phòng gộp ghi chỉ số ở từng phòng con, trang Điện nước)
      const warnings = [], rlist = roomList(), room = rlist.find(r => String(r.id) === String(inv.room_id));
      const readingOps = [];
      if (R && body.update_reading) {
        if (room?.parts) throw fail(`Phòng gộp ${room.code}: chỉ số ghi ở từng phòng con, sửa ở trang Điện nước`);
        if (!can('utilities', 'edit')) throw fail('Tài khoản của bạn không có quyền sửa chỉ số điện nước. Bỏ chọn "Cập nhật chỉ số" hoặc nhờ người có quyền', 'FORBIDDEN');
        const cur = all('utility_readings').find(x => String(x.room_id) === String(inv.room_id) && x.month == inv.month && x.year == inv.year);
        const patch = {}; ['elec_start', 'elec_end', 'water_start', 'water_end'].forEach(k => { if (R[k] != null) patch[k] = R[k]; });
        if (!waterMeter && wq) patch.num_persons = wq;
        readingOps.push(() => cur ? update('utility_readings', cur.id, patch) : create('utility_readings', { room_id: inv.room_id, month: Number(inv.month), year: Number(inv.year), ...patch }));
        // Chỉ số đầu tháng sau đang nối tiếp chỉ số cuối cũ → nối theo chỉ số mới
        const nm = Number(inv.month) === 12 ? 1 : Number(inv.month) + 1, ny = Number(inv.month) === 12 ? Number(inv.year) + 1 : Number(inv.year);
        const next = all('utility_readings').find(x => String(x.room_id) === String(inv.room_id) && x.month == nm && x.year == ny);
        if (next) {
          const np = {};
          if (cur && R.elec_end != null && Number(next.elec_start) === Number(cur.elec_end) && Number(cur.elec_end) !== R.elec_end) np.elec_start = R.elec_end;
          if (cur && R.water_end != null && next.water_start != null && Number(next.water_start) === Number(cur.water_end) && Number(cur.water_end) !== R.water_end) np.water_start = R.water_end;
          if (Object.keys(np).length) {
            readingOps.push(() => update('utility_readings', next.id, np));
            const ni = all('invoices').find(x => String(x.room_id) === String(inv.room_id) && x.month == nm && x.year == ny && x.status !== 'cancelled');
            warnings.push(`Đã nối chỉ số đầu tháng ${nm}/${ny} theo chỉ số mới` + (ni ? ` — hoá đơn ${ni.code} tháng ${nm}/${ny} cần sửa lại tiền điện nước` : ''));
          }
        }
      }

      // Trạng thái thu tiền theo tổng mới
      const paid = Number(inv.paid) || 0;
      let status = inv.status;
      if (paid > 0 && paid >= v.total) status = 'paid';
      else if (paid > 0) status = 'partial';
      else if (inv.status === 'paid' || inv.status === 'partial') status = inv.sent_at ? 'sent' : 'draft';
      if (paid > v.total) warnings.push(`Đã thu ${vnd(paid)} nhiều hơn tổng mới ${vnd(v.total)} — thu dư ${vnd(paid - v.total)}`);
      if (inv.sent_at) warnings.push('Hoá đơn đã gửi khách — kiểm tra lại rồi gửi bản mới');

      // Lịch sử sửa: chỉ ghi các khoản thực sự đổi
      const LBL = { subtotal_rent: 'Tiền phòng', subtotal_elec: 'Tiền điện', elec_used: 'Số điện', elec_price: 'Giá điện', subtotal_water: 'Tiền nước', subtotal_service: 'Phí dịch vụ',
        subtotal_vehicle: 'Phí xe', vehicle_count: 'Số xe', subtotal_other: 'Khoản khác', other_note: 'Nội dung khoản khác', discount: 'Giảm trừ', total: 'Tổng', due_date: 'Hạn thanh toán' };
      const changes = Object.keys(LBL).filter(k => k in v && String(inv[k] ?? '') !== String(v[k] ?? '') && !(Number(inv[k] || 0) === Number(v[k] || 0) && k !== 'other_note' && k !== 'due_date'))
        .map(k => ({ field: k, label: LBL[k], from: inv[k] ?? null, to: v[k] ?? null }));
      if (R && body.update_reading) changes.push({ field: 'reading', label: 'Chỉ số điện nước', from: null, to: R });
      if (!changes.length) throw fail('Không có gì thay đổi');
      const u = currentUser(), at = new Date().toISOString();
      const log = (Array.isArray(inv.edit_log) ? inv.edit_log : []).concat({ at, by: u?.name || '', by_id: u?.id ?? null, note, changes }).slice(-20);
      readingOps.forEach(f => f());
      const out = update('invoices', id, { ...v, status, edited_at: at, edited_by: u?.name || '', edit_log: log,
        // Đã kiểm tra trước đó → phải kiểm tra lại; ảnh PNG đã xuất là bản cũ
        ...(inv.reviewed_at ? { review_total: null } : {}), image_file: null, image_saved_at: null });
      return { data: { invoice: out, changes, warnings } };
    }
    // Chi tiết 1 hoá đơn + dữ liệu để in + kết quả kiểm tra tự động
    if (base.match(/^\/invoices\/[\w-]+$/) && m === 'GET') {
      const d = invoiceDetail(base.split('/')[2]);
      if (!d) throw { error: { code: 'NOT_FOUND', message: 'Không tìm thấy hoá đơn' } };
      return { data: d };
    }
    // Ghi nhận đã kiểm tra (người kiểm tra, thời điểm, kết quả, tên file ảnh đã xuất)
    if (base.match(/^\/invoices\/[\w-]+\/review$/) && m === 'POST') {
      const id = base.split('/')[2];
      const d = invoiceDetail(id);
      if (!d) throw { error: { code: 'NOT_FOUND', message: 'Không tìm thấy hoá đơn' } };
      if (d.checks.some(c => c.level === 'error') && !body.accept_errors)
        throw { error: { code: 'HAS_ERRORS', message: 'Hoá đơn còn lỗi — sửa dữ liệu hoặc xác nhận chấp nhận lỗi' } };
      const u = currentUser();
      const inv = update('invoices', id, {
        reviewed_at: new Date().toISOString(), reviewed_by: u?.name || '', reviewed_by_id: u?.id ?? null,
        review_result: d.checks.some(c => c.level === 'error') ? 'error_accepted' : d.checks.some(c => c.level === 'warning') ? 'warning' : 'ok',
        review_note: body.note || '',
        review_total: d.invoice.total,             // tổng tiền tại thời điểm duyệt — đổi sau đó thì phải duyệt lại
        image_file: body.image_file || d.invoice.image_file || null,
        image_saved_at: body.image_file ? new Date().toISOString() : (d.invoice.image_saved_at || null),
      });
      return { data: inv };
    }
    // Ghi nhận đã xuất ảnh (không đổi trạng thái kiểm tra)
    if (base.match(/^\/invoices\/[\w-]+\/image$/) && m === 'POST') {
      const inv = update('invoices', base.split('/')[2], { image_file: body.image_file, image_saved_at: new Date().toISOString() });
      if (!inv) throw { error: { code: 'NOT_FOUND', message: 'Không tìm thấy hoá đơn' } };
      return { data: inv };
    }
    if (base.match(/^\/invoices\/[\w-]+\/send$/)) {
      const id = base.split('/')[2];
      const inv = get('invoices', id);
      if (!inv) throw { error: { code: 'NOT_FOUND', message: 'Không tìm thấy hoá đơn' } };
      if (!isReviewValid(inv))
        throw { error: { code: 'NOT_REVIEWED', message: inv.reviewed_at
          ? 'Hoá đơn đã thay đổi sau khi kiểm tra — cần kiểm tra lại trước khi gửi'
          : 'Hoá đơn chưa được kiểm tra — mở "Kiểm tra" trước khi gửi khách' } };
      update('invoices', id, { status: inv.status === 'paid' || inv.status === 'partial' ? inv.status : 'sent', sent_at: new Date().toISOString() });
      return { data: { message: 'sent' } };
    }

    // --- Utilities readings ---
    if (base === '/utilities/readings' && m === 'GET') {
      let rs = all('utility_readings');
      if (params.get('month')) rs = rs.filter(r => r.month == params.get('month'));
      if (params.get('year')) rs = rs.filter(r => r.year == params.get('year'));
      if (params.get('building_id')) {
        const ids = new Set(all('rooms').filter(r => String(r.building_id) === params.get('building_id')).map(r => String(r.id)));
        rs = rs.filter(r => ids.has(String(r.room_id)));
      }
      return { data: rs };
    }
    if (base === '/utilities/readings' && m === 'POST') {
      // Upsert theo (phòng, tháng, năm) — lưu lại không tạo bản ghi trùng
      (body.readings || []).forEach(r => {
        const ex = all('utility_readings').find(x =>
          String(x.room_id) === String(r.room_id) && x.month == body.month && x.year == body.year);
        if (ex) update('utility_readings', ex.id, r);
        else create('utility_readings', { ...r, month: body.month, year: body.year });
      });
      return { data: { saved: body.readings?.length || 0 } };
    }

    // --- Vehicles ---
    if (base === '/vehicles' && m === 'GET') {
      let vs = all('vehicles').filter(v => v.status !== 'inactive').map(v => {
        const t = all('tenants').find(x => String(x.id) === String(v.tenant_id));
        const c = all('contracts').find(x => String(x.tenant_id) === String(v.tenant_id) && x.status === 'active');
        const r = c ? all('rooms').find(x => String(x.id) === String(c.room_id)) : null;
        return { ...v, tenant: t || null, room: r ? { ...r, building: all('buildings').find(b => String(b.id) === String(r.building_id)) } : null };
      });
      const s = params.get('search')?.toLowerCase() || '';
      if (s) vs = vs.filter(v => (v.plate_number || '').toLowerCase().includes(s) || (v.tenant?.name || '').toLowerCase().includes(s));
      return { data: paginate(vs) };
    }

    // --- Issues (sự cố) ---
    if (base === '/issues' && m === 'GET') {
      let is = all('issues').map(i => {
        const r = all('rooms').find(x => String(x.id) === String(i.room_id));
        return { ...i, room: r || null, building: all('buildings').find(b => String(b.id) === String(i.building_id)) || null };
      });
      const counts = { all: is.length, new: 0, in_progress: 0, done: 0 };
      is.forEach(i => { if (counts[i.status] !== undefined) counts[i.status]++; });
      const status = params.get('status');
      if (status && status !== 'all') is = is.filter(i => i.status === status);
      is.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return { data: { ...paginate(is), counts } };
    }
    if (base === '/issues' && m === 'POST') {
      if (!body.title) throw { error: { code: 'VALIDATION', message: 'Thiếu tiêu đề' } };
      const n = all('issues').length + 1;
      const i = create('issues', {
        code: 'SC' + String(n).padStart(4, '0'),
        title: body.title, description: body.description || '',
        building_id: body.building_id || null, room_id: body.room_id || null,
        priority: body.priority || 'medium', assignee: body.assignee || '',
        cost: Number(body.cost) || 0, status: 'new',
      });
      return { data: i };
    }
    if (base.match(/^\/issues\/[\w-]+$/) && (m === 'PUT' || m === 'PATCH')) {
      const id = base.split('/')[2];
      const patch = { ...body };
      if ('cost' in patch) patch.cost = Number(patch.cost) || 0;
      const i = update('issues', id, patch);
      if (!i) throw { error: { code: 'NOT_FOUND', message: 'Không tìm thấy sự cố' } };
      return { data: i };
    }

    // --- Finance (sổ quỹ) ---
    if (base === '/finance/entries' && m === 'GET') {
      const every = financeRows(), P = (k) => params.get(k), s = fold(P('search'));
      const list = every.filter(e => (!P('from') || e.date >= P('from')) && (!P('to') || e.date <= P('to')) && (!P('payer') || e.payer === P('payer'))
        && (!P('building_id') || (P('building_id') === 'none' ? !e.building : String(e.building_id) === P('building_id')))
        && (!s || fold([e.title, e.note, e.category_name, e.payer, e.building?.name, e.amount].join(' ')).includes(s)));
      const es = P('type') ? list.filter(e => e.type === P('type')) : list;
      es.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.created_at).localeCompare(String(a.created_at)));
      // Gợi ý người chi: tài khoản, chủ nhà và những tên đã dùng
      const payers = [...new Set([currentUser()?.name, ...all('owners').map(o => o.name), ...all('users').map(u => u.name), ...every.map(e => e.payer)].filter(Boolean))];
      return { data: { ...paginate(es), counts: { expense: list.filter(e => e.type === 'expense').length, income: list.filter(e => e.type === 'income').length }, sum: es.reduce((t, e) => t + e.amount, 0), payers, used_payers: [...new Set(every.map(e => e.payer).filter(Boolean))] } };
    }
    if (base === '/finance/entries' && m === 'POST') {
      const v = financeInput(body), id = DB ? null : uid('f');
      if (DB) return { data: create('finance_entries', body.photo && body.photo !== 'remove' ? { ...v, photo: body.photo } : v) };
      const has_photo = !!body.photo && body.photo !== 'remove';
      if (has_photo) await receipt('readwrite', s => s.put(body.photo, id));
      return { data: create('finance_entries', { id, ...v, has_photo, recorded_by: currentUser()?.name || '' }) };
    }
    if (base.match(/^\/finance\/entries\/[\w-]+(\/photo)?$/)) {
      const [, , , id, sub] = base.split('/'), e = get('finance_entries', id);
      if (!e) throw fail('Không tìm thấy phiếu', 'NOT_FOUND');
      if (sub) { // ảnh hoá đơn chỉ tải khi mở xem
        const photo = !e.has_photo ? null : DB ? (await DB.secret('receipt', id)).photo : await receipt('readonly', s => s.get(id));
        if (!photo) throw fail('Phiếu này không có ảnh hoá đơn', 'NOT_FOUND');
        return { data: { photo } };
      }
      if (m === 'PUT') {
        const p = { ...financeInput(body), type: e.type };
        if (body.photo && DB) p.photo = body.photo;
        else if (body.photo) { p.has_photo = body.photo !== 'remove'; await receipt('readwrite', s => p.has_photo ? s.put(body.photo, id) : s.delete(id)); }
        return { data: update('finance_entries', e.id, p) };
      }
      if (m === 'DELETE') {
        if (!DB && e.has_photo) await receipt('readwrite', s => s.delete(id)).catch(() => {});
        remove('finance_entries', e.id); return { data: { message: 'deleted' } };
      }
      if (m === 'GET') return { data: financeRows().find(x => String(x.id) === id) };
    }
    // Số liệu đầu trang Sổ thu chi: tháng đang xem, cơ cấu chi phí, 6 tháng gần nhất
    if (base === '/finance/overview') {
      const key = params.get('month') || todayIso().slice(0, 7), D = financeData(), now = financeMonth(D, key), out = D.fin.filter(e => e.type === 'expense' && e.period === key);
      const cats = Object.entries(FINANCE_CATS.expense).map(([code, name]) => ({ code, name, amount: out.filter(e => e.category === code).reduce((s, e) => s + e.amount, 0) }));
      return { data: { ...now, cats, top: cats.reduce((a, c) => c.amount > (a?.amount || 0) ? c : a, null), months: [5, 4, 3, 2, 1, 0].map(n => financeMonth(D, addMonths(key + '-01', -n).slice(0, 7))) } };
    }
    if (base === '/finance/report') {
      const from = params.get('from') || '', to = params.get('to') || '', bid = params.get('building_id') || undefined, keys = [];
      if (![from, to].every(k => /^\d{4}-(0[1-9]|1[0-2])$/.test(k)) || from > to) throw fail('Khoảng tháng không hợp lệ');
      for (let k = from; k <= to && keys.length < 36; k = addMonths(k + '-01', 1).slice(0, 7)) keys.push(k);
      const D = financeData(), B = byId('buildings'), mine = (x) => !bid || String(x.building_id) === bid, today = todayIso(), soon = addMonths(today, 1), end = keys[keys.length - 1];
      const bs = [...B.values()].filter(b => !bid || String(b.id) === bid).map(b => ({ id: b.id, name: b.name, ...financeMonth(D, end, b.id) })), general = financeMonth(D, end, '');
      const rooms = D.rooms.filter(mine), active = D.con.filter(c => c.status === 'active' && mine(c)), roomIds = new Set(all('rooms').filter(mine).map(r => String(r.id)));
      const left = (r) => D.con.filter(c => c.status === 'ended' && c.end_date && (String(c.room_id) === String(r.id) || D.units(c.room_id).includes(String(r.id)))).map(c => c.end_date).sort().pop() || null;
      const vacant = rooms.filter(r => r.status === 'vacant').map(r => ({ code: r.code, building: B.get(String(r.building_id))?.name || '', since: left(r) })).sort((a, b) => (a.since || '9999').localeCompare(b.since || '9999'));
      const occupied = rooms.filter(r => r.status === 'occupied').length;
      return { data: {
        months: keys.map(k => financeMonth(D, k, bid)), buildings: !bid && general.entries ? [...bs, { id: '', name: 'Khoản chung', ...general }] : bs,
        now: { rooms: rooms.length, occupied, rate: rooms.length ? Math.round(occupied * 1000 / rooms.length) / 10 : 0, ending: active.filter(c => c.end_date && c.end_date >= todayIso() && c.end_date <= soon).length, expired: active.filter(c => c.end_date && c.end_date < todayIso()).length, vacant: vacant.length, longest: vacant[0] || null,
          deposits: active.reduce((s, c) => s + (Number(c.deposit) || 0), 0) + all('contract_docs').filter(d => d.kind === 'deposit' && d.status === 'open' && roomIds.has(String(d.data.room_id))).reduce((s, d) => s + (Number(d.data.deposit) || 0), 0) },
      } };
    }
    /* Dữ liệu cho trang Xuất dữ liệu. Mỗi loại cần quyền xem mục đó (khách thuê: quyền xuất) → không có quyền thì trả null.
       from/to lọc hợp đồng còn hiệu lực trong khoảng, hoá đơn và chỉ số theo kỳ, thu chi theo ngày, sự cố theo ngày báo. */
    if (base === '/export/data') {
      if (!can('finance', 'export')) throw fail('Tài khoản của bạn không có quyền xuất dữ liệu', 'FORBIDDEN');
      const ids = new Set((params.get('buildings') || '').split(',').filter(Boolean)), from = params.get('from') || '', to = params.get('to') || '9999';
      const B = byId('buildings'), R = byId('rooms'), T = new Map(tenantRows().map(t => [String(t.id), t]));
      const inB = (id) => !ids.size || ids.has(String(id)), room = (id) => { const r = R.get(String(id)); return r ? { ...r, building: B.get(String(r.building_id)) } : null; };
      const inMonth = (x) => { const k = `${x.year}-${String(x.month).padStart(2, '0')}`; return k >= from.slice(0, 7) && k <= to.slice(0, 7); };
      const byRoom = (a, b) => `${a.room?.building?.name || '~'} ${a.room?.code || ''}`.localeCompare(`${b.room?.building?.name || '~'} ${b.room?.code || ''}`, 'vi', { numeric: true });
      const withRoom = (k) => all(k).map(x => ({ ...x, room: room(x.room_id), tenant: T.get(String(x.tenant_id)) || null }));
      const give = (ok, fn) => ok ? fn() : null;
      return { data: {
        buildings: give(can('buildings'), () => [...B.values()].filter(b => inB(b.id)).map(b => ({ ...b, rooms: unitRooms().filter(r => String(r.building_id) === String(b.id)).map(r => ({ ...r, tenant: T.get(String(all('contracts').find(c => c.status === 'active' && String(c.room_id) === String(r.group?.id ?? r.id))?.tenant_id))?.name || '' }))
          .sort((a, c) => String(a.code).localeCompare(String(c.code), 'vi', { numeric: true })) }))),
        tenants: give(can('tenants', 'export'), () => [...T.values()].filter(t => !ids.size || (t.home && inB(t.home.building_id))).map(t => ({ ...t, room: t.home })).sort(byRoom)),
        contracts: give(can('contracts'), () => withRoom('contracts').filter(c => inB(c.room?.building_id) && (!c.start_date || c.start_date <= to) && (c.status === 'active' || !c.end_date || c.end_date >= from)).sort(byRoom)),
        invoices: give(can('invoices'), () => withRoom('invoices').filter(i => i.status !== 'cancelled' && inB(i.building_id) && inMonth(i)).sort((a, b) => a.year - b.year || a.month - b.month || byRoom(a, b))),
        finance: financeRows().filter(e => (!ids.size || (e.building && inB(e.building_id))) && e.date >= from && e.date <= to).sort((a, b) => a.date.localeCompare(b.date)),
        readings: give(can('utilities'), () => withRoom('utility_readings').filter(r => inB(r.room?.building_id) && inMonth(r)).sort((a, b) => a.year - b.year || a.month - b.month || byRoom(a, b))),
        vehicles: give(can('vehicles'), () => all('vehicles').filter(v => v.status !== 'inactive').map(v => { const t = T.get(String(v.tenant_id)); return { ...v, tenant: t || null, room: t?.home || null }; }).filter(v => !ids.size || (v.room && inB(v.room.building_id))).sort(byRoom)),
        issues: give(can('issues'), () => all('issues').map(i => ({ ...i, room: room(i.room_id), building: B.get(String(i.building_id)) })).filter(i => { const d = i.created_at ? isoOf(new Date(i.created_at)) : ''; i.day = d; return (!ids.size || inB(i.building_id)) && d >= from && d <= to; })),
      } };
    }

    // --- Phân tích kinh doanh ---
    if (base === '/analytics/data') { if (!can('analytics')) throw fail('Tài khoản của bạn chưa có quyền xem mục Phân tích', 'FORBIDDEN'); return { data: analyticsData() }; }
    if (base === '/analytics/records' && m === 'POST') {
      const kind = body.kind, data = biInput(kind, body.data), bid = body.building_id ? get('buildings', body.building_id)?.id : null;
      if ((body.building_id && bid === undefined) || (kind === 'profile' && !bid)) throw fail('Chưa chọn toà nhà');
      const same = BI_ONE[kind] && all('bi_records').find(r => r.kind === kind && String(r.building_id ?? '') === String(bid ?? '') && BI_ONE[kind](r.data) === BI_ONE[kind](data));
      if (same && !can('analytics', 'edit')) throw fail('Tài khoản của bạn không có quyền "Sửa" ở mục Phân tích', 'FORBIDDEN');
      if (kind === 'action') data.status = 'proposed'; // mọi đề xuất phải qua người có quyền Sửa duyệt
      return { data: same ? update('bi_records', same.id, { data }) : create('bi_records', { kind, building_id: bid, data }) };
    }
    if (base.match(/^\/analytics\/records\/[\w-]+$/) && ['PUT', 'DELETE'].includes(m)) {
      const r = get('bi_records', base.split('/')[3]); if (!r) throw fail('Không tìm thấy dữ liệu', 'NOT_FOUND');
      if (m === 'DELETE') { remove('bi_records', r.id); return { data: { message: 'deleted' } }; }
      const data = biInput(r.kind, body.data);
      if (r.kind === 'action') Object.assign(data, ['approved', 'doing', 'done'].includes(data.status) ? r.data.approved_by ? { approved_by: r.data.approved_by, approved_at: r.data.approved_at } : { approved_by: currentUser().name, approved_at: new Date().toISOString() } : { approved_by: '', approved_at: '' });
      return { data: update('bi_records', r.id, { data }) };
    }

    // --- Báo cáo nhập dữ liệu Excel ---
    if (base === '/import/report') return { data: read('import_report') };

    // --- Settings ---
    if (base === '/settings' && m === 'GET') return { data: read('settings') || {} };
    if (base === '/settings' && (m === 'PUT' || m === 'POST')) {
      const s = Object.assign({}, read('settings') || {}, body);
      write('settings', s);
      return { data: s };
    }

    // --- Tạm trú ---
    if (base === '/tamtru' && m === 'GET') {
      const list = residences(), tabs = Object.fromEntries(['pending', 'remove', 'done'].map(k => [k, list.filter(r => r.status === k)]));
      const bid = params.get('building_id'), s = fold(params.get('search'));
      let out = tabs[params.get('tab') || 'pending'] || [];
      if (bid) out = out.filter(r => String(r.room?.building?.id) === bid);
      if (s) out = out.filter(r => fold([r.tenant?.name, r.tenant?.phone, r.room?.code, r.room?.building?.name].join(' ')).includes(s));
      const key = (r) => (r.status === 'done' ? r.expires_at : r.deadline) || '9999'; // hạn gần nhất lên đầu
      out.sort((a, b) => key(a).localeCompare(key(b)));
      return { data: { ...paginate(out), counts: Object.fromEntries(Object.entries(tabs).map(([k, v]) => [k, v.length])) } };
    }
    if (base.match(/^\/tamtru\/[\w-]+$/) && m === 'GET') {
      const r = residences().find(x => String(x.id) === base.split('/')[2]);
      if (!r) throw fail('Không tìm thấy hồ sơ tạm trú', 'NOT_FOUND');
      return { data: { ...r, tenant: { ...r.tenant, ...await secret('tenant', r.tenant) }, owner: all('owners')[0] || null } };
    }
    if (base.match(/^\/tamtru\/[\w-]+\/(done|remove)$/) && m === 'POST') {
      const [, , id, act] = base.split('/'), r = residences().find(x => String(x.id) === id);
      if (!r) throw fail('Không tìm thấy hồ sơ tạm trú', 'NOT_FOUND');
      const now = new Date().toISOString();
      if (act === 'done' && body.expires_at && (!isDate(body.expires_at) || body.expires_at < todayIso())) throw fail('Hạn tạm trú phải từ hôm nay trở đi');
      const p = act === 'remove' ? { status: 'removed' } : {
        status: 'done', confirmed_at: now, submitted_at: now, expires_at: body.expires_at || null,
        submitted_by: body.submitted_by === 'tenant' ? 'tenant' : 'manager', submission_method: ['vneid', 'paper', 'zalo'].includes(body.submission_method) ? body.submission_method : 'vneid' };
      // Khách có hợp đồng nhưng chưa có bản ghi tạm trú → tạo khi đánh dấu
      if (r.virtual) create('tamtru_records', { tenant_id: r.tenant_id, contract_id: r.contract_id, ...p }); else update('tamtru_records', r.id, p);
      return { data: { message: 'ok' } };
    }

    // --- Permissions ---
    if (base === '/permissions/users') {
      if (m === 'POST') {
        if (!body.email || !body.name) throw { error: { code: 'VALIDATION', message: 'Thiếu tên hoặc email' } };
        if (all('users').some(x => x.email === body.email))
          throw { error: { code: 'DUPLICATE', message: 'Email đã tồn tại' } };
        if (!get('roles', body.role_id)) throw fail('Chưa chọn vai trò');
        const { name, email, password } = body, rest = { name, email };
        if (DB) rest.password = password; // máy chủ băm bcrypt; bản demo không lưu mật khẩu
        const u = create('users', { ...rest, role_id: Number(body.role_id) || body.role_id, is_active: true });
        return { data: u };
      }
      const users = all('users').map(u => ({ ...u, role: all('roles').find(r => String(r.id) === String(u.role_id)) }));
      return { data: paginate(users) };
    }
    // Sửa tài khoản. Đổi vai trò → bỏ quyền riêng, dùng quyền của vai trò mới
    if (base.match(/^\/permissions\/users\/[\w-]+$/) && m === 'PUT') {
      const u = get('users', base.split('/')[3]), role = get('roles', body.role_id), active = !!body.is_active, name = String(body.name || '').trim();
      if (!u) throw fail('Không tìm thấy tài khoản', 'NOT_FOUND');
      if (!name) throw fail('Thiếu họ tên');
      if (!role) throw fail('Chưa chọn vai trò');
      if (String(u.id) === String(currentUser().id) && (!active || !isAdmin(role))) throw fail('Không thể tự khoá hoặc tự hạ quyền tài khoản đang đăng nhập', 'CONFLICT');
      const p = { name, role_id: role.id, is_active: active };
      if (String(role.id) !== String(u.role_id)) p.perms = null;
      if (body.password) { if (body.password.length < 8) throw fail('Mật khẩu cần ít nhất 8 ký tự'); if (DB) p.password = body.password; }
      const { password: _pw, ...saved } = update('users', u.id, p);
      return { data: saved };
    }
    // Ma trận quyền: của vai trò, hoặc riêng cho một người (perms = null → theo vai trò)
    if (base.match(/^\/permissions\/(roles|users)\/[\w-]+\/perms$/) && m === 'PUT') {
      const [, , kind, id] = base.split('/'), rec = get(kind, id);
      if (!rec) throw fail('Không tìm thấy vai trò hoặc tài khoản', 'NOT_FOUND');
      if (isAdmin(kind === 'roles' ? rec : get('roles', rec.role_id))) throw fail('Vai trò quản trị luôn có đủ quyền', 'CONFLICT');
      return { data: update(kind, id, { perms: kind === 'users' && body.perms === null ? null : cleanPerms(body.perms) }) };
    }
    if (base === '/permissions/roles') return { data: all('roles').map(r => ({ ...r, is_admin: isAdmin(r), suggested: defaultPerms(r.slug),
      perms: isAdmin(r) ? all('permissions').map(p => `${p.module}:${p.action}`) : rolePerms(r) })) };
    if (base === '/permissions/list') return { data: all('permissions') };

    throw { error: { code: 'NOT_FOUND', message: 'Mock API chưa hỗ trợ: ' + path + ' (' + m + ')' } };
  }

  /* ---------- Reset DB (dev) ---------- */
  function reset() {
    if (DB) { alert('Đang dùng PostgreSQL — không reset từ website. Dùng backup/restore của database.'); return; }
    Object.keys(localStorage).forEach(k => { if (k.startsWith(PFX)) localStorage.removeItem(k); });
    seed();
  }

  global.MockDB = { seed, reset, all, get, create, update, remove, api, can, currentUser, currentRole, isAdmin: () => isAdmin(currentRole()), FINANCE_CATS, MODULE_NAMES, ACTION_NAMES };
  if (DB) global.MockDB.api = DB.wrap(api);

  seed();
})(window);
