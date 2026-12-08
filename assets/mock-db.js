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
  const read = (k) => { if (DB) return DB.read(k); try { return JSON.parse(localStorage.getItem(PFX + k)); } catch(_) { return null; } };
  const write = (k, v) => DB ? DB.write(k, v) : localStorage.setItem(PFX + k, JSON.stringify(v));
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
                     'utilities','issues','vehicles','finance','notifications','permissions','settings'];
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
    return { code };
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
    ['name', 'phone', 'dob', 'gender', 'cccd', 'cccd_date', 'cccd_place', 'hometown', 'current_address', 'passport_no', 'visa_type', 'visa_expire']
      .forEach(k => { t[k] = String(x?.[k] ?? '').trim(); });
    t.is_foreigner = !!x?.is_foreigner;
    if (!t.name) throw fail('Thiếu họ tên khách thuê');
    if (t.cccd && !/^(\d{9}|\d{12})$/.test(t.cccd)) throw fail('Số căn cước phải có 12 số (CMND cũ: 9 số)');
    if (strict) {
      if (!t.phone) throw fail('Thiếu số điện thoại khách thuê');
      if (t.is_foreigner ? !t.passport_no : !t.cccd) throw fail(t.is_foreigner ? 'Thiếu số hộ chiếu' : 'Thiếu số căn cước');
      if (!t.is_foreigner && !t.cccd_date) throw fail('Thiếu ngày cấp căn cước');
    }
    return t;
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
    const reading = all('utility_readings').find(x => String(x.room_id) === String(inv.room_id) && x.month == inv.month && x.year == inv.year) || null;
    const settings = read('settings') || {};

    // Mẫu phiếu của toà (đọc từ Excel: PHIEU THU TIEN = mẫu A, "Hoá đơn in" = mẫu B)
    const receipt = Object.assign({ template: 'A', title: 'PHIẾU THU TIỀN NHÀ' }, building?.receipt || {});
    const L = Object.assign({ rent: 'Tiền phòng', elec: 'Điện', water: 'Nước', service: 'Phí dịch vụ', vehicle: 'Chỗ để xe', other: 'Khác:' }, receipt.labels || {});

    // Các dòng của phiếu — đúng thứ tự trên mẫu Excel
    const elecUsed = reading ? Math.max(0, Number(reading.elec_end) - Number(reading.elec_start)) : Number(inv.elec_used) || 0;
    const elecPrice = Number(inv.elec_price) || (elecUsed ? Math.round(Number(inv.subtotal_elec) / elecUsed) : (building?.elec_price ?? settings.default_elec_price ?? 0));
    const persons = Number(inv.num_persons) || Number(reading?.num_persons) || Number(contract?.num_tenants) || 0;
    const waterMeter = !!reading && reading.water_end != null && reading.water_start != null && Number(reading.water_end) > 0;
    const waterQty = waterMeter ? Math.max(0, Number(reading.water_end) - Number(reading.water_start)) : persons;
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
        old: waterMeter ? reading.water_start : null, new: waterMeter ? reading.water_end : null },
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
    if (!reading) add('warning', 'Chỉ số điện', `Chưa ghi chỉ số điện nước tháng ${inv.month}/${inv.year} — không in được chỉ số cũ/mới`);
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
    if (inv.reviewed_at && !isReviewValid(inv)) add('warning', 'Kiểm tra', 'Tổng tiền đã thay đổi sau lần kiểm tra trước — cần kiểm tra lại');

    return {
      invoice: { ...inv, review_valid: isReviewValid(inv) },
      room, building, tenant, contract, reading, lines, receipt, memo,
      elec: reading ? { start: reading.elec_start, end: reading.elec_end, used: elecUsed, price: elecPrice } : null,
      water: waterMeter ? { start: reading.water_start, end: reading.water_end, used: waterQty } : null,
      checks,
    };
  }

  /* ---------- API fake — mimic REST response shape ---------- */
  function paginate(data, perPage = 50) { return { data: data, current_page: 1, per_page: perPage, total: data.length }; }

  // null khi chưa đăng nhập (không fallback về user đầu tiên)
  function currentUser() {
    const id = read('current_user_id');
    if (id === null || id === undefined) return null;
    return all('users').find(u => String(u.id) === String(id)) || null;
  }
  function currentRole() {
    const u = currentUser(); if (!u) return null;
    return all('roles').find(r => String(r.id) === String(u.role_id)) || null;
  }
  function can(mod, action = 'view') {
    const role = currentRole(); if (!role) return false;
    if (role.permissions_full || role.slug === 'admin') return true;
    if (DB) return (role.perms || []).includes(`${mod}:${action}`); // bảng role_permissions
    const prs = all('role_permissions_matrix') || {};
    if (prs[role.id]?.[`${mod}:${action}`]) return true;
    // Fallback: default matrix theo slug
    const defaults = {
      ops_director: ['dashboard','buildings','contracts','tenants','tamtru','invoices','utilities','issues','vehicles','finance','notifications'],
      region_manager: ['dashboard','buildings','contracts','tenants','tamtru','invoices','utilities','issues','vehicles','notifications'],
      site_manager: ['dashboard','buildings','contracts','tenants','tamtru','invoices','utilities','issues','vehicles','notifications'],
      accountant: ['dashboard','invoices','finance','utilities','tenants','contracts'],
      viewer: ['dashboard','buildings','tenants','contracts','invoices','finance'],
    };
    const mods = defaults[role.slug] || [];
    if (!mods.includes(mod)) return false;
    if (action === 'view') return true;
    if (role.slug === 'viewer') return false;
    if (role.slug === 'accountant' && !['invoices','finance','utilities'].includes(mod) && action !== 'view') return false;
    if (role.slug === 'site_manager' && action === 'delete') return false;
    return true;
  }

  async function api(path, opts = {}) {
    if (!DB) await new Promise(r => setTimeout(r, 50)); // mimic network latency
    const m = (opts.method || 'GET').toUpperCase();
    const body = opts.body || {};
    const [base, qs] = path.split('?');
    const params = new URLSearchParams(qs || '');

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
      const rooms = all('rooms');
      const occupied = rooms.filter(r => r.status === 'occupied').length;
      const nowD = new Date();
      const invs = all('invoices').filter(i => i.month == nowD.getMonth() + 1 && i.year == nowD.getFullYear());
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
        tamtru_overdue: all('tamtru_records').filter(t => t.status === 'pending').length,
        total_tenants: all('tenants').length,
      }};
    }
    // Doanh thu N tháng gần nhất, tính từ hoá đơn thật
    if (base === '/dashboard/revenue') {
      const n = Number(params.get('months')) || 6;
      const invs = all('invoices');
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

    // --- Buildings ---
    if (base === '/buildings' && m === 'GET') {
      const bs = all('buildings').map(b => ({
        ...b,
        owner: all('owners').find(o => o.id === b.owner_id),
        rooms: all('rooms').filter(r => r.building_id === b.id)
      }));
      const s = params.get('search')?.toLowerCase() || '';
      return { data: paginate(s ? bs.filter(b => b.name.toLowerCase().includes(s) || b.address.toLowerCase().includes(s)) : bs) };
    }
    if (base === '/buildings' && m === 'POST') {
      const { rooms_bulk, rooms: roomList, ...bData } = body;
      if (!bData.name || !bData.address) throw { error: { code: 'VALIDATION', message: 'Thiếu tên hoặc địa chỉ toà' } };
      if (bData.code && all('buildings').some(x => (x.code || '').toLowerCase() === String(bData.code).toLowerCase()))
        throw { error: { code: 'DUPLICATE', message: 'Mã toà đã tồn tại' } };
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
      return { data: { ...b, rooms: all('rooms').filter(r => String(r.building_id) === String(b.id)) } };
    }
    if (base.match(/^\/buildings\/[\w-]+$/) && (m === 'PUT' || m === 'PATCH')) {
      const id = base.split('/')[2];
      const { rooms, rooms_bulk, id: _ignore, ...patch } = body;
      if (patch.code && all('buildings').some(x => String(x.id) !== String(id) && (x.code || '').toLowerCase() === String(patch.code).toLowerCase()))
        throw { error: { code: 'DUPLICATE', message: 'Mã toà đã tồn tại' } };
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
      // Trạng thái "occupied" chỉ do hợp đồng quyết định
      if ('status' in body && !['occupied', 'reserved'].includes(cur.status)) patch.status = body.status === 'maintenance' ? 'maintenance' : 'vacant';
      return { data: update('rooms', id, patch) };
    }
    if (base.match(/^\/rooms\/[\w-]+$/) && m === 'DELETE') {
      const r = get('rooms', base.split('/')[2]);
      if (!r) throw { error: { code: 'NOT_FOUND', message: 'Không tìm thấy phòng' } };
      if (r.status === 'reserved') throw fail('Phòng đang được đặt cọc, huỷ hợp đồng cọc trước khi xoá', 'CONFLICT');
      if (r.status === 'occupied') throw { error: { code: 'CONFLICT', message: 'Phòng đang có khách thuê, kết thúc hợp đồng trước khi xoá' } };
      remove('rooms', r.id);
      return { data: { message: 'deleted' } };
    }
    if (base === '/rooms') {
      let rs = all('rooms').map(r => ({
        ...r,
        building: all('buildings').find(b => b.id === r.building_id),
        active_contract: all('contracts').find(c => c.id === r.current_contract_id)
      }));
      if (params.get('building_id')) rs = rs.filter(r => r.building_id == params.get('building_id'));
      if (params.get('status')) rs = rs.filter(r => r.status === params.get('status'));
      rs.forEach(r => { if (r.active_contract) r.active_contract.tenant = all('tenants').find(t => t.id === r.active_contract.tenant_id); });
      return { data: paginate(rs) };
    }

    // --- Tenants ---
    if (base === '/tenants' && m === 'GET') {
      let ts = all('tenants').map(t => {
        const c = all('contracts').find(c => c.tenant_id === t.id && c.status === 'active');
        return {
          ...t,
          active_contract: c ? { ...c, room: (() => {
            const r = all('rooms').find(x => x.id === c.room_id);
            return r ? { ...r, building: all('buildings').find(b => b.id === r.building_id) } : null;
          })() } : null,
          vehicles: all('vehicles').filter(v => v.tenant_id === t.id),
        };
      });
      const s = params.get('search')?.toLowerCase() || '';
      if (s) ts = ts.filter(t => t.name.toLowerCase().includes(s) || t.phone.includes(s));
      return { data: paginate(ts) };
    }
    if (base.match(/^\/tenants\/[\w-]+$/) && m === 'GET') {
      const t = get('tenants', base.split('/')[2]);
      if (!t) throw fail('Không tìm thấy khách thuê', 'NOT_FOUND');
      return { data: { ...t, ...await secret('tenant', t) } };
    }
    if (base === '/tenants' && m === 'POST') {
      const { contract, vehicles, ...tData } = body;
      const t = create('tenants', tData);
      let c = null;
      if (contract?.room_id) {
        c = create('contracts', {
          code: 'HD' + new Date().toISOString().slice(0,10).replace(/-/g,'') + '-' + uid('').slice(-4).toUpperCase(),
          room_id: contract.room_id,
          tenant_id: t.id,
          owner_id: all('owners')[0]?.id || 1,
          start_date: contract.start_date,
          end_date: new Date(new Date(contract.start_date).setMonth(new Date(contract.start_date).getMonth() + Number(contract.duration))).toISOString().slice(0,10),
          duration_months: Number(contract.duration),
          rent: Number(contract.rent),
          deposit: Number(contract.deposit || 0),
          payment_day: Number(contract.payment_day || 5),
          status: 'active',
        });
        update('rooms', contract.room_id, { status: 'occupied', current_contract_id: c.id });
      }
      (vehicles || []).forEach(v => create('vehicles', {
        ...v, tenant_id: t.id, contract_id: c?.id || null, active_from: c?.start_date || new Date().toISOString().slice(0,10),
      }));
      if (body.declare_tamtru) create('tamtru_records', { tenant_id: t.id, contract_id: c?.id || null, status: 'pending' });
      return { data: t };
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
      const room = get('rooms', body.room_id);
      if (!room) throw fail('Chưa chọn phòng');
      const heldByThis = src?.kind === 'deposit' && String(src.data.room_id) === String(room.id);
      if (room.status !== 'vacant' && !(room.status === 'reserved' && heldByThis))
        throw fail(`Phòng ${room.code} ${{ occupied: 'đang có khách thuê', reserved: 'đã có người đặt cọc', maintenance: 'đang bảo trì' }[room.status] || 'không trống'}`, 'CONFLICT');
      let t = body.tenant_id ? get('tenants', body.tenant_id) : null;
      if (body.tenant_id && !t) throw fail('Không tìm thấy khách thuê');
      const code = contractCode(body.code, t, v.signed_date);
      t = t ? await saveTenant(t, tf) : create('tenants', tf);
      const c = create('contracts', { ...v, code, room_id: room.id, tenant_id: t.id, owner_id: get('buildings', room.building_id)?.owner_id || all('owners')[0]?.id || 1, status: 'active' });
      update('rooms', room.id, { status: 'occupied', current_contract_id: c.id });
      if (body.declare_tamtru) create('tamtru_records', { tenant_id: t.id, contract_id: c.id, status: 'pending' });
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
        const room = get('rooms', body.room_id), keep = old && String(old.data.room_id) === String(body.room_id);
        if (!room) throw fail('Chưa chọn phòng');
        if (!keep) {
          if (room.status !== 'vacant') throw fail(`Phòng ${room.code} không còn trống`, 'CONFLICT');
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
    if (base === '/invoices/generate') {
      const { building_id, month, year } = body;
      const contracts = all('contracts').filter(c => {
        const r = all('rooms').find(x => x.id === c.room_id);
        return r?.building_id == building_id && c.status === 'active';
      });
      const gs = read('settings') || {};
      const bld = get('buildings', building_id) || {};
      // Giá riêng của toà (form toà nhà) ưu tiên hơn giá mặc định trong Cài đặt
      const st = { ...gs };
      if (bld.elec_price != null) st.default_elec_price = bld.elec_price;
      if (bld.water_mode) st.water_mode = bld.water_mode === 'meter' ? 'meter' : 'per_person';
      if (bld.water_price != null) {
        if (st.water_mode === 'meter') st.default_water_price_m3 = bld.water_price;
        else st.default_water_price_person = bld.water_price;
      }
      const elecPrice = Number(st.default_elec_price) || 0;
      const dueDay = Number(st.invoice_due_day) || 5;
      const readings = all('utility_readings').filter(x => x.month == month && x.year == year);
      const created = [], missingReadings = [];
      contracts.forEach(c => {
        const existing = all('invoices').find(i => String(i.contract_id) === String(c.id) && i.month == month && i.year == year);
        if (existing) return;
        const rd = readings.find(x => String(x.room_id) === String(c.room_id));
        if (!rd) missingReadings.push(c.room_id);
        const elecUsed = rd ? Math.max(0, Number(rd.elec_end) - Number(rd.elec_start)) : 0;
        const waterUsed = rd ? Math.max(0, Number(rd.water_end || 0) - Number(rd.water_start || 0)) : 0;
        const persons = Number(rd?.num_persons) || Number(c.num_tenants) || 1;
        const subElec = elecUsed * elecPrice;
        const subWater = st.water_mode === 'meter'
          ? waterUsed * (Number(st.default_water_price_m3) || 0)
          : persons * (Number(st.default_water_price_person) || 0);
        const vehs = all('vehicles').filter(v => String(v.tenant_id) === String(c.tenant_id) && v.status !== 'inactive');
        const subVehicle = vehs.reduce((s, v) => s + Number(v.monthly_fee || 0), 0);
        const subService = Number(bld.service_fee) || 0;   // phí dịch vụ / quản lý của toà
        const rent = Number(c.rent) || 0;
        const total = rent + subElec + subWater + subService + subVehicle;
        const due = new Date(year, month - 1, Number(bld.payment_day) || dueDay);
        const inv = create('invoices', {
          code: 'INV' + year + String(month).padStart(2,'0') + '-' + uid('').slice(-6).toUpperCase(),
          type: 'monthly', contract_id: c.id, room_id: c.room_id, tenant_id: c.tenant_id,
          building_id, month, year,
          elec_used: elecUsed, elec_price: elecPrice, water_used: waterUsed, num_persons: persons,
          vehicle_count: vehs.length, vehicle_unit: vehs.length ? Math.round(subVehicle / vehs.length) : null, service_unit: subService || null,
          subtotal_rent: rent, subtotal_elec: subElec, subtotal_water: subWater,
          subtotal_service: subService, subtotal_vehicle: subVehicle, subtotal_other: 0, discount: 0, total, paid: 0,
          status: 'draft', due_date: `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`,
        });
        created.push(inv);
      });
      return { data: { created_count: created.length, invoices: created, missing_readings: missingReadings.length } };
    }
    if (base.match(/^\/invoices\/[\w-]+\/payments$/)) {
      const id = base.split('/')[2];
      const inv = get('invoices', id);
      if (inv) {
        const paid = Number(inv.paid) + Number(body.amount);
        update('invoices', id, { paid, status: paid >= inv.total ? 'paid' : 'partial' });
      }
      return { data: { message: 'ok' } };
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
      let vs = all('vehicles').map(v => {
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
      let es = all('finance_entries').map(e => ({
        ...e, building: all('buildings').find(b => String(b.id) === String(e.building_id)) || null,
      }));
      const mo = params.get('month'), yr = params.get('year');
      if (mo && yr) es = es.filter(e => String(e.date).slice(0, 7) === `${yr}-${String(mo).padStart(2, '0')}`);
      if (params.get('type')) es = es.filter(e => e.type === params.get('type'));
      es.sort((a, b) => String(b.date).localeCompare(String(a.date)));
      return { data: paginate(es) };
    }
    if (base === '/finance/entries' && m === 'POST') {
      const amount = Number(body.amount);
      if (!amount || amount <= 0) throw { error: { code: 'VALIDATION', message: 'Số tiền không hợp lệ' } };
      if (!['income', 'expense'].includes(body.type)) throw { error: { code: 'VALIDATION', message: 'Loại không hợp lệ' } };
      return { data: create('finance_entries', {
        type: body.type, building_id: body.building_id || null, category: body.category || '',
        amount, date: body.date || new Date().toISOString().slice(0,10),
        method: body.method || 'cash', description: body.description || '',
      }) };
    }
    if (base.match(/^\/finance\/entries\/[\w-]+$/) && m === 'DELETE') {
      remove('finance_entries', base.split('/')[3]); return { data: { message: 'deleted' } };
    }
    if (base === '/finance/summary') {
      const nowD = new Date();
      const mo = Number(params.get('month')) || nowD.getMonth() + 1;
      const yr = Number(params.get('year')) || nowD.getFullYear();
      const inMonth = (iso) => String(iso).slice(0, 7) === `${yr}-${String(mo).padStart(2, '0')}`;
      const es = all('finance_entries').filter(e => inMonth(e.date));
      const invoiceCollected = all('invoices').filter(i => i.month == mo && i.year == yr)
        .reduce((s, i) => s + Number(i.paid || 0), 0);
      const otherIncome = es.filter(e => e.type === 'income').reduce((s, e) => s + Number(e.amount), 0);
      const expense = es.filter(e => e.type === 'expense').reduce((s, e) => s + Number(e.amount), 0);
      const income = invoiceCollected + otherIncome;
      return { data: { month: mo, year: yr, invoice_collected: invoiceCollected, other_income: otherIncome, income, expense, profit: income - expense } };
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
    if (base === '/tamtru') {
      const tab = params.get('tab') || 'pending';
      let ts = all('tamtru_records').filter(t => t.status === tab).map(t => ({
        ...t,
        tenant: all('tenants').find(x => x.id === t.tenant_id),
        contract: (() => { const c = all('contracts').find(x => x.id === t.contract_id); return c ? { ...c, room: (() => { const r = all('rooms').find(x => x.id === c.room_id); return r ? { ...r, building: all('buildings').find(b => b.id === r.building_id) } : null; })() } : null; })()
      }));
      return { data: paginate(ts) };
    }
    if (base.match(/^\/tamtru\/[\w-]+\/done$/)) {
      update('tamtru_records', base.split('/')[2], { status: 'done', confirmed_at: new Date().toISOString() });
      return { data: { message: 'ok' } };
    }
    if (base.match(/^\/tamtru\/[\w-]+\/remove$/)) {
      update('tamtru_records', base.split('/')[2], { status: 'removed' });
      return { data: { message: 'ok' } };
    }

    // --- Permissions ---
    if (base === '/permissions/users') {
      if (m === 'POST') {
        if (!body.email || !body.name) throw { error: { code: 'VALIDATION', message: 'Thiếu tên hoặc email' } };
        if (all('users').some(x => x.email === body.email))
          throw { error: { code: 'DUPLICATE', message: 'Email đã tồn tại' } };
        const { password, ...rest } = body;
        if (DB) rest.password = password; // máy chủ băm bcrypt; bản demo không lưu mật khẩu
        const u = create('users', { ...rest, role_id: Number(body.role_id) || body.role_id, is_active: true });
        return { data: u };
      }
      const users = all('users').map(u => ({ ...u, role: all('roles').find(r => String(r.id) === String(u.role_id)) }));
      return { data: paginate(users) };
    }
    if (base === '/permissions/roles') return { data: all('roles').map(r => ({ ...r, permissions: DB
      ? all('permissions').filter(p => (r.perms || []).includes(`${p.module}:${p.action}`))
      : all('permissions').slice(0, r.slug === 'admin' ? all('permissions').length : 20) })) };
    if (base === '/permissions/list') return { data: all('permissions') };

    throw { error: { code: 'NOT_FOUND', message: 'Mock API chưa hỗ trợ: ' + path + ' (' + m + ')' } };
  }

  /* ---------- Reset DB (dev) ---------- */
  function reset() {
    if (DB) { alert('Đang dùng PostgreSQL — không reset từ website. Dùng backup/restore của database.'); return; }
    Object.keys(localStorage).forEach(k => { if (k.startsWith(PFX)) localStorage.removeItem(k); });
    seed();
  }

  global.MockDB = { seed, reset, all, get, create, update, remove, api, can, currentUser, currentRole };
  if (DB) global.MockDB.api = DB.wrap(api);

  seed();
})(window);
