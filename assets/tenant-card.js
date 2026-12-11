/* Cửa sổ "Hồ sơ khách thuê" dùng chung cho Danh sách khách và Theo toà nhà.  TenantCard.open(id, onChange) */
(function (global) {
  'use strict';
  const VEH = { motorbike: 'Xe máy', car: 'Ô tô', bicycle: 'Xe đạp', electric: 'Xe điện' }, GENDER = { male: 'Nam', female: 'Nữ', other: 'Khác' };
  const TT = { pending: ['Chưa khai', 'pill--amber'], done: ['Đã đăng ký', 'pill--green'], removed: ['Không cần nhắc', 'pill--grey'], remove: ['Cần xoá', 'pill--red'] };
  const ST = { active: 'Đang hiệu lực', ended: 'Đã kết thúc', cancelled: 'Đã huỷ' };
  const vehicle = (v) => `${VEH[v.vehicle_type] || 'Xe'} ${v.plate_number || '(chưa có biển số)'}`;
  const place = (r) => r ? `${r.building?.name || ''} / ${r.code}` : '—';
  const join = (...a) => a.filter(Boolean).join(' · ');

  function mount() {
    if (document.getElementById('tenantCard')) return;
    document.body.insertAdjacentHTML('beforeend', `<div class="modal" id="tenantCard"><div class="modal__dialog" role="dialog" aria-modal="true" aria-labelledby="tcName">
      <div class="modal__head"><h3 id="tcName"></h3><button type="button" class="modal__close" aria-label="Đóng" onclick="AG.closeModal('tenantCard')">×</button></div><div id="tcBody"></div></div></div>`);
  }
  async function open(id, onChange) {
    mount(); const $ = (x) => document.getElementById(x), e = AG.esc;
    let t; try { t = (await AG.api('/tenants/' + encodeURIComponent(id))).data; } catch (err) { return AG.toast(err.error?.message || 'Lỗi tải hồ sơ', 'error'); }
    const c = t.active_contract, q = encodeURIComponent(t.id), tt = TT[t.tamtru] || TT.pending;
    const row = (k, v) => `<tr><th>${k}</th><td>${v || '—'}</td></tr>`; // v đã được escape
    $('tcName').textContent = t.name;
    $('tcBody').innerHTML = `
      ${t.missing.length && t.state !== 'left' ? `<div class="info-banner">Hồ sơ còn thiếu: <b>${e(t.missing.join(', '))}</b></div>` : ''}
      <div class="field-table"><table>
        ${row('Số điện thoại', t.phone && `<a href="tel:${e(t.phone)}">${e(t.phone)}</a>`)}
        ${row('Phòng', c ? e(place(c.room)) : t.state === 'left' ? `Đã chuyển đi (${e(place(t.home))})` : 'Chưa xếp phòng')}
        ${row('Ngày sinh · giới tính', e(join(t.dob && AG.fmt.date(t.dob), GENDER[t.gender])))}
        ${t.is_foreigner ? row('Hộ chiếu', e(t.passport_no)) + row('Visa', e(join(t.visa_type, t.visa_expire && 'hết hạn ' + AG.fmt.date(t.visa_expire))))
          : row('Căn cước', e(join(t.cccd, t.cccd_date && 'cấp ' + AG.fmt.date(t.cccd_date))))}
        ${row('Quê quán', e(t.hometown))}${row('Địa chỉ thường trú', e(t.current_address))}
        ${row('Liên hệ khẩn cấp', e(join(t.emergency_contact, t.emergency_phone)))}
        ${c ? row('Tạm trú', `<span class="pill ${tt[1]}">${tt[0]}</span>`) : ''}
        ${row('Phương tiện', t.vehicles.map(v => e(join(vehicle(v), [v.brand, v.color].filter(Boolean).join(', '), AG.fmt.vnd(v.monthly_fee) + '/tháng'))).join('<br>'))}
        ${row('Còn nợ', t.debt > 0 ? `<b>${AG.fmt.vnd(t.debt)}</b>` : 'Không')}
      </table></div>
      <h4 class="tc-title">Hợp đồng</h4>
      ${t.contracts.length ? `<div class="field-table"><table>${t.contracts.map(x => `<tr><th><a href="contract-form.html?id=${encodeURIComponent(x.id)}">${e(x.code || '(chưa có số)')}</a></th><td>${e(place(x.room))}<br>${AG.fmt.date(x.start_date)} – ${AG.fmt.date(x.end_date)} · ${AG.fmt.vnd(x.rent)}</td><td class="cell-muted">${ST[x.status] || ''}</td></tr>`).join('')}</table></div>` : '<p class="cell-muted">Chưa có hợp đồng.</p>'}
      <div class="form-actions">
        ${!t.contracts.length && MockDB.can('tenants', 'delete') ? '<button type="button" class="btn btn--ghost" id="tcDel" style="margin-right:auto">Xoá hồ sơ</button>' : ''}
        ${!c && MockDB.can('contracts', 'create') ? `<a class="btn btn--ghost" href="contract-form.html?tenant_id=${q}">Lập hợp đồng</a>` : ''}
        ${MockDB.can('tenants', 'edit') ? `<a class="btn btn--primary" href="tenant-form.html?id=${q}">Sửa hồ sơ</a>` : ''}
      </div>`;
    if ($('tcDel')) $('tcDel').onclick = async () => {
      if (!await AG.confirmDelete({ what: `hồ sơ khách "${t.name}"`, items: [t.phone && 'Số điện thoại ' + t.phone, 'Thông tin cá nhân và căn cước', t.vehicles.length && `${t.vehicles.length} xe đang gửi`] })) return;
      try { await AG.api('/tenants/' + q, { method: 'DELETE', confirmed: true }); AG.closeModal('tenantCard'); AG.toast('Đã xoá hồ sơ', 'success'); onChange?.(); } catch (err) { AG.toast(err.error?.message || 'Lỗi', 'error'); }
    };
    AG.openModal('tenantCard');
  }
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') AG.closeModal('tenantCard'); });
  global.TenantCard = { open, vehicle, place, TT };
})(window);
