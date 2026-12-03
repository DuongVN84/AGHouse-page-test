/* ============================================================
   AG^House.vn — MockDB (dùng localStorage thay cho REST API)
   Để site chạy được trên GitHub Pages (static) mà vẫn có UI động.
   Khi tích hợp backend thật (Laravel), chỉ cần thay file này.
   ============================================================ */
(function (global) {
  'use strict';

  const PFX = 'aghouse_mock:';
  const read = (k) => { try { return JSON.parse(localStorage.getItem(PFX + k)); } catch(_) { return null; } };
  const write = (k, v) => localStorage.setItem(PFX + k, JSON.stringify(v));
  const uid = (p) => (p || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  /* ---------- Seed data lần đầu ---------- */
  function seed() {
    if (read('_seeded')) return;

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
        paid: Math.random() < 0.4 ? total : 0,
        status: Math.random() < 0.4 ? 'paid' : (Math.random() < 0.5 ? 'sent' : 'draft'),
        due_date: new Date(now.getFullYear(), now.getMonth(), 5).toISOString().slice(0,10),
      });
    });
    write('invoices', invoices);

    // Settings
    write('settings', {
      brand_name: 'AG^House.vn',
      default_elec_price: 3500,
      default_water_price_person: 100000,
      bank_linked: false,
    });

    // Session mặc định = admin
    write('current_user_id', 1);

    write('_seeded', true);
    console.log('[AG^House] MockDB seeded:', { buildings: buildings.length, rooms: rooms.length, tenants: tenants.length, contracts: contracts.length, invoices: invoices.length });
  }

  /* ---------- CRUD helpers ---------- */
  const all = (k) => read(k) || [];
  const get = (k, id) => all(k).find(x => String(x.id) === String(id)) || null;
  function create(k, obj) {
    const list = all(k);
    const item = Object.assign({ id: uid(k[0]), created_at: new Date().toISOString() }, obj);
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

  /* ---------- API fake — mimic REST response shape ---------- */
  function paginate(data, perPage = 50) { return { data: data, current_page: 1, per_page: perPage, total: data.length }; }

  function currentUser() {
    const uid = read('current_user_id');
    return all('users').find(u => u.id === uid) || all('users')[0];
  }
  function currentRole() {
    return all('roles').find(r => r.id === currentUser()?.role_id);
  }
  function can(mod, action = 'view') {
    const role = currentRole(); if (!role) return false;
    if (role.permissions_full || role.slug === 'admin') return true;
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
    await new Promise(r => setTimeout(r, 50)); // mimic network latency
    const m = (opts.method || 'GET').toUpperCase();
    const body = opts.body || {};
    const [base, qs] = path.split('?');
    const params = new URLSearchParams(qs || '');

    // --- Auth ---
    if (base === '/auth/login') {
      const u = all('users').find(x => x.email === body.email);
      if (!u) throw { error: { code: 'INVALID', message: 'Sai email hoặc mật khẩu' } };
      write('current_user_id', u.id);
      return { data: { user: u, token: 'mock_token_' + u.id } };
    }
    if (base === '/auth/me') return { data: currentUser() };
    if (base === '/auth/logout') { write('current_user_id', null); return { data: { message: 'ok' } }; }

    // --- Dashboard ---
    if (base === '/dashboard/overview') {
      const rooms = all('rooms');
      const occupied = rooms.filter(r => r.status === 'occupied').length;
      const invs = all('invoices');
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
          const e = new Date(c.end_date); return e > new Date() && (e - new Date()) < 30*86400000;
        }).length,
        tamtru_overdue: all('tamtru_records').filter(t => t.status === 'pending').length,
        total_tenants: all('tenants').length,
      }};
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
      const { rooms_bulk, ...bData } = body;
      const b = create('buildings', { ...bData, floors: bData.floors });
      let nextId = (all('rooms').at(-1)?.id || 0) + 1;
      (rooms_bulk || []).forEach(cfg => {
        for (let i = 0; i < cfg.rooms_per_floor; i++) {
          const code = cfg.start_number ? String(cfg.start_number + i)
            : (isNaN(cfg.floor) ? cfg.floor.toUpperCase() + (i+1) : cfg.floor + String(i+1).padStart(2,'0'));
          create('rooms', { id: nextId++, building_id: b.id, code, floor: cfg.floor, area: b.default_area, base_price: b.default_price, status: 'vacant', max_tenants: 2 });
        }
      });
      return { data: b };
    }
    if (base.match(/^\/buildings\/\d+$/) && m === 'DELETE') {
      remove('buildings', base.split('/')[2]); return { data: { message: 'deleted' } };
    }

    // --- Rooms ---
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
    if (base === '/tenants' && m === 'POST') {
      const { contract, vehicles, ...tData } = body;
      const t = create('tenants', tData);
      if (contract?.room_id) {
        const c = create('contracts', {
          code: 'HD' + new Date().toISOString().slice(0,10).replace(/-/g,'') + '-' + uid('').slice(-4).toUpperCase(),
          room_id: contract.room_id,
          tenant_id: t.id,
          owner_id: 1,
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
      (vehicles || []).forEach(v => create('vehicles', { ...v, tenant_id: t.id }));
      if (body.declare_tamtru) create('tamtru_records', { tenant_id: t.id, status: 'pending' });
      return { data: t };
    }

    // --- Contracts ---
    if (base === '/contracts') {
      let cs = all('contracts').map(c => ({
        ...c,
        tenant: all('tenants').find(t => t.id === c.tenant_id),
        room: (() => { const r = all('rooms').find(x => x.id === c.room_id); return r ? { ...r, building: all('buildings').find(b => b.id === r.building_id) } : null; })()
      }));
      const tab = params.get('tab') || 'active';
      const today = new Date();
      if (tab === 'active') cs = cs.filter(c => c.status === 'active' && new Date(c.end_date) > today);
      else if (tab === 'ending_soon') cs = cs.filter(c => c.status === 'active' && ((new Date(c.end_date) - today) < 30*86400000) && new Date(c.end_date) > today);
      else if (tab === 'ended') cs = cs.filter(c => c.status === 'ended' || new Date(c.end_date) < today);
      const s = params.get('search')?.toLowerCase() || '';
      if (s) cs = cs.filter(c => c.code.toLowerCase().includes(s) || c.tenant?.name.toLowerCase().includes(s));
      return { data: paginate(cs) };
    }
    if (base.match(/^\/contracts\/\d+\/terminate$/)) {
      const id = base.split('/')[2];
      const c = get('contracts', id);
      update('contracts', id, { status: 'ended', end_date: new Date().toISOString().slice(0,10) });
      if (c) update('rooms', c.room_id, { status: 'vacant', current_contract_id: null });
      return { data: { message: 'ended' } };
    }
    if (base.match(/^\/contracts\/\d+\/export$/)) {
      return { data: { file_path: 'contracts/mock.docx', file_url: '#mock-contract.docx' }};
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
      const created = [];
      contracts.forEach(c => {
        const existing = all('invoices').find(i => i.contract_id === c.id && i.month == month && i.year == year);
        if (existing) return;
        const total = Number(c.rent) + 200000 + 100000;
        const inv = create('invoices', {
          code: 'INV' + year + String(month).padStart(2,'0') + '-' + uid('').slice(-6).toUpperCase(),
          type: 'monthly', contract_id: c.id, room_id: c.room_id, tenant_id: c.tenant_id,
          building_id, month, year,
          subtotal_rent: Number(c.rent), subtotal_elec: 200000, subtotal_water: 100000,
          subtotal_service: 0, subtotal_other: 0, discount: 0, total, paid: 0,
          status: 'draft', due_date: new Date(year, month-1, 5).toISOString().slice(0,10),
        });
        created.push(inv);
      });
      return { data: { created_count: created.length, invoices: created } };
    }
    if (base.match(/^\/invoices\/[\w_]+\/payments$/)) {
      const id = base.split('/')[2];
      const inv = get('invoices', id);
      if (inv) {
        const paid = Number(inv.paid) + Number(body.amount);
        update('invoices', id, { paid, status: paid >= inv.total ? 'paid' : 'partial' });
      }
      return { data: { message: 'ok' } };
    }
    if (base.match(/^\/invoices\/[\w_]+\/send$/)) {
      update('invoices', base.split('/')[2], { status: 'sent' });
      return { data: { message: 'sent' } };
    }

    // --- Utilities readings ---
    if (base === '/utilities/readings' && m === 'POST') {
      body.readings?.forEach(r => create('utility_readings', { ...r, month: body.month, year: body.year }));
      return { data: { saved: body.readings?.length || 0 } };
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
    if (base.match(/^\/tamtru\/[\w_]+\/done$/)) {
      update('tamtru_records', base.split('/')[2], { status: 'done', confirmed_at: new Date().toISOString() });
      return { data: { message: 'ok' } };
    }
    if (base.match(/^\/tamtru\/[\w_]+\/remove$/)) {
      update('tamtru_records', base.split('/')[2], { status: 'removed' });
      return { data: { message: 'ok' } };
    }

    // --- Permissions ---
    if (base === '/permissions/users') {
      if (m === 'POST') {
        const u = create('users', { ...body, is_active: true });
        return { data: u };
      }
      const users = all('users').map(u => ({ ...u, role: all('roles').find(r => r.id === u.role_id) }));
      return { data: paginate(users) };
    }
    if (base === '/permissions/roles') return { data: all('roles').map(r => ({ ...r, permissions: all('permissions').slice(0, r.slug === 'admin' ? all('permissions').length : 20) })) };
    if (base === '/permissions/list') return { data: all('permissions') };

    throw { error: { code: 'NOT_FOUND', message: 'Mock API chưa hỗ trợ: ' + path + ' (' + m + ')' } };
  }

  /* ---------- Reset DB (dev) ---------- */
  function reset() {
    Object.keys(localStorage).forEach(k => { if (k.startsWith(PFX)) localStorage.removeItem(k); });
    seed();
  }

  global.MockDB = { seed, reset, all, get, create, update, remove, api, can, currentUser, currentRole };

  seed();
})(window);
