/* Thông tin chủ nhà (Bên A): thanh nhắc khi còn thiếu + cửa sổ bổ sung. Dùng ở trang Hợp đồng và Soạn hợp đồng.
   ContractOwner.mount(onSaved) — chèn thanh nhắc vào đầu nội dung trang. */
(function (global) {
  'use strict';
  const NEED = [['address', 'Địa chỉ (theo căn cước)'], ['cccd', 'Số căn cước'], ['cccd_date', 'Ngày cấp căn cước'], ['phone', 'Số điện thoại']];
  const HIDE = 'ag_owner_later';
  let onSaved = null;

  async function refresh() {
    const { data: o } = await AG.api('/owner');
    document.getElementById('ownerBanner')?.remove();
    if (!o || !MockDB.can('settings', 'edit')) return o;
    const miss = NEED.filter(([k]) => !o[k]).map(x => x[1]);
    let later = false; try { later = sessionStorage.getItem(HIDE) === '1'; } catch (_) {}
    if (!miss.length || later) return o;
    const d = document.createElement('div');
    d.className = 'banner'; d.id = 'ownerBanner';
    d.innerHTML = `<div class="banner__left"><span class="banner__icon">🪪</span><div><strong>Thông tin chủ nhà chưa đủ.</strong> Còn thiếu: ${AG.esc(miss.join(', '))}. Bổ sung để hợp đồng tự điền Bên cho thuê.</div></div>
      <div class="banner__actions"><button type="button" class="btn btn--primary">Bổ sung</button><button type="button" class="btn btn--ghost">Để sau</button></div>`;
    const [a, b] = d.querySelectorAll('button');
    a.addEventListener('click', open);
    b.addEventListener('click', () => { try { sessionStorage.setItem(HIDE, '1'); } catch (_) {} d.remove(); });
    document.querySelector('.content').prepend(d);
    return o;
  }

  async function open() {
    const { data: o } = await AG.api('/owner');
    if (!o) return AG.toast('Chưa có chủ nhà trong hệ thống', 'error');
    let m = document.getElementById('ownerModal');
    if (!m) {
      m = document.createElement('div'); m.className = 'modal'; m.id = 'ownerModal';
      const f = (name, label, attr = '') => `<label class="field"><span class="field__label">${label}</span><input class="field__input" name="${name}" ${attr}/></label>`;
      m.innerHTML = `<div class="modal__dialog"><div class="modal__head"><h3>Thông tin chủ nhà (Bên cho thuê)</h3><button type="button" class="modal__close" aria-label="Đóng">×</button></div>
        <form><div class="form-grid form-grid--2">${f('name', 'Họ tên <span class="req">*</span>', 'required')}${f('phone', 'Số điện thoại', 'type="tel"')}
        ${f('cccd', 'Số căn cước', 'inputmode="numeric" maxlength="12"')}${f('cccd_date', 'Ngày cấp', 'type="date"')}${f('cccd_place', 'Nơi cấp')}${f('address', 'Địa chỉ thường trú (theo căn cước)')}</div>
        <p class="field__hint" style="margin:14px 0 8px">Tài khoản nhận tiền — dùng cho toà nhà chưa có tài khoản riêng</p>
        <div class="form-grid form-grid--3">${f('bank_holder', 'Tên tài khoản')}${f('bank_account', 'Số tài khoản')}${f('bank_name', 'Ngân hàng')}</div>
        <div class="form-actions"><button type="button" class="btn btn--ghost">Huỷ</button><button class="btn btn--primary">Lưu</button></div></form></div>`;
      document.body.appendChild(m);
      const close = () => AG.closeModal('ownerModal');
      m.querySelector('.modal__close').addEventListener('click', close);
      m.querySelector('.form-actions .btn--ghost').addEventListener('click', close);
      m.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await AG.api('/owner', { method: 'PUT', body: { id: m.dataset.id, ...Object.fromEntries(new FormData(e.target)) } });
          close(); AG.toast('Đã lưu thông tin chủ nhà', 'success');
          const owner = await refresh(); onSaved?.(owner);
        } catch (err) { AG.toast(err.error?.message || 'Lỗi lưu', 'error'); }
      });
    }
    m.dataset.id = o.id;
    [...m.querySelectorAll('input')].forEach(i => { i.value = o[i.name] ?? (i.name === 'cccd_place' ? 'Bộ Công an' : ''); });
    if (!m.querySelector('[name=cccd_place]').value) m.querySelector('[name=cccd_place]').value = 'Bộ Công an';
    AG.openModal('ownerModal');
  }

  global.ContractOwner = { mount: (cb) => { onSaved = cb; return refresh(); }, open };
})(window);
