/* Đọc mã QR trên căn cước ngay trên máy (không gửi, không lưu ảnh).
   Trang cần: <input type="file" data-slot="1|2"> và nhãn trạng thái #qrS1, #qrS2.  IdCard.bind(v => điền form) */
(function (global) {
  'use strict';
  const SRC = document.currentScript.src.replace('id-card.js', 'vendor/jsQR.js');
  let lib;
  const load = () => lib ||= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = SRC; s.onload = res;
    s.onerror = () => { lib = null; rej(new Error('Không tải được bộ đọc QR')); }; document.head.appendChild(s);
  });
  async function read(file) {
    await load();
    const img = await createImageBitmap(file), c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    // Thử cả ảnh, rồi từng góc phóng to (QR trên thẻ khá nhỏ)
    const crops = [[0, 0, 1, 1], [.5, 0, .5, .5], [0, 0, .5, .5], [.5, .5, .5, .5], [0, .5, .5, .5], [.25, .25, .5, .5], [.6, 0, .4, .45]];
    for (const size of [1000, 1600]) for (const [x, y, w, h] of crops) {
      const sw = img.width * w, sh = img.height * h, k = Math.min(size / Math.max(sw, sh), 3);
      c.width = Math.round(sw * k); c.height = Math.round(sh * k); g.drawImage(img, img.width * x, img.height * y, sw, sh, 0, 0, c.width, c.height);
      const r = jsQR(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
      if (r?.data) return r.binaryData?.length ? new TextDecoder().decode(new Uint8Array(r.binaryData)) : r.data;
    }
    return null;
  }
  // QR căn cước: số CCCD | số CMND cũ | họ tên | ngày sinh | giới tính | địa chỉ thường trú | ngày cấp
  function parse(s) {
    const p = String(s || '').split('|').map(x => x.trim()), d = (x) => /^\d{8}$/.test(x || '') ? `${x.slice(4)}-${x.slice(2, 4)}-${x.slice(0, 2)}` : '';
    return /^\d{12}$/.test(p[0]) && p.length >= 6 ? { cccd: p[0], name: p[2], dob: d(p[3]), gender: { nam: 'male', 'nữ': 'female' }[(p[4] || '').toLowerCase()] || '', current_address: p[5], cccd_date: d(p[6]) } : null;
  }
  function bind(onRead) {
    document.querySelectorAll('[data-slot]').forEach(inp => inp.addEventListener('change', async () => {
      const file = inp.files[0], st = document.getElementById('qrS' + inp.dataset.slot); inp.value = ''; if (!file) return;
      st.textContent = 'Đang đọc…'; st.className = '';
      try {
        const v = parse(await read(file));
        if (!v) { st.textContent = 'Không thấy QR'; st.className = 'is-bad'; return AG.toast('Không đọc được mã QR căn cước. Chụp gần, rõ phần mã QR hoặc thử mặt còn lại.', 'error'); }
        onRead(v); st.textContent = '✓ Đã đọc'; st.className = 'is-ok'; AG.toast('Đã điền từ căn cước — hãy kiểm tra lại', 'success');
      } catch (e) { st.textContent = 'Lỗi'; st.className = 'is-bad'; AG.toast('Không mở được ảnh: ' + e.message, 'error'); }
    }));
  }
  global.IdCard = { bind, read, parse };
})(window);
