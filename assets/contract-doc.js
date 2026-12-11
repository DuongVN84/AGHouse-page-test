/* ============================================================
   AG^House.vn — Soạn hợp đồng: xem trước A4, PDF, Word (không thư viện ngoài)
   Nội dung hợp đồng thuê lấy nguyên văn từ "HD mau.pdf" (10 điều, song ngữ Việt – Anh).
     fields(D)        dữ liệu → các ô tự điền  (D = {owner, building, room, tenant, contract})
     rental(F) / deposit(F)   ô tự điền → các đoạn văn (blocks)
     pages(blocks)    → <canvas>[] khổ A4   (dùng chung cho xem trước, in và PDF)
     pdf(blocks) / docx(blocks)   → Blob
     fillTemplate(file, F)        điền ${ô} vào file Word riêng của người dùng → Blob
   ============================================================ */
(function (global) {
  'use strict';
  const DOTS = '……………';
  const vn = (iso) => { const m = String(iso || '').match(/^(\d{4})-(\d\d)-(\d\d)/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
  const money = (n) => (n === null || n === undefined || n === '' || isNaN(n)) ? '' : Math.round(Number(n)).toLocaleString('vi-VN');

  /* ---------- Số → chữ tiếng Việt ---------- */
  function words(n) {
    n = Math.round(Number(n)); if (!n || n < 0) return '';
    const d = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
    const three = (x, full) => {
      const h = Math.floor(x / 100), t = Math.floor(x / 10) % 10, u = x % 10, o = [];
      if (h || full) o.push(d[h], 'trăm');
      if (t > 1) o.push(d[t], 'mươi'); else if (t === 1) o.push('mười'); else if (u && (h || full)) o.push('lẻ');
      if (u) o.push(t > 1 && u === 1 ? 'mốt' : t && u === 5 ? 'lăm' : d[u]);
      return o.join(' ');
    };
    const units = ['', ' nghìn', ' triệu', ' tỷ'], g = [];
    for (let x = n; x; x = Math.floor(x / 1000)) g.push(x % 1000);
    if (g.length > 4) return '';
    const s = g.map((x, i) => x ? three(x, i < g.length - 1) + units[i] : '').reverse().filter(Boolean).join(' ');
    return s[0].toUpperCase() + s.slice(1) + ' đồng';
  }

  /* ---------- Các ô tự điền ---------- */
  const FIELD_GROUPS = [
    ['Hợp đồng', ['contractCode', 'signDate', 'duration', 'startDate', 'endDate', 'handoverDate', 'note']],
    ['Tiền thuê, tiền cọc', ['rent', 'rentText', 'deposit', 'depositText', 'cleaningFee', 'paymentDay']],
    ['Khách thuê', ['tenantName', 'tenantCCCD', 'tenantCCCDDate', 'tenantCCCDPlace', 'tenantDob', 'tenantHometown', 'tenantAddress', 'tenantPhone']],
    ['Chủ nhà', ['ownerName', 'ownerCCCD', 'ownerCCCDDate', 'ownerCCCDPlace', 'ownerAddress', 'ownerPhone']],
    ['Phòng, toà nhà', ['roomCode', 'buildingName', 'buildingAddress', 'furniture', 'numTenants']],
    ['Điện, nước, dịch vụ', ['elecPrice', 'waterPrice', 'serviceFee', 'initialElec', 'initialWater']],
    ['Tài khoản nhận tiền', ['bankHolder', 'bankAccount', 'bankName']],
  ];
  function fields(D) {
    const o = D.owner || {}, b = D.building || {}, r = D.room || {}, t = D.tenant || {}, c = D.contract || {};
    const bi = String(b.bank_info || ''), bank = (re, alt) => (bi.match(re) || [])[1]?.trim() || alt || '';
    const F = {
      contractCode: c.code, signDate: vn(c.signed_date), startDate: vn(c.start_date), endDate: vn(c.end_date), handoverDate: vn(c.handover_date || c.start_date),
      duration: c.duration_months, note: c.note, holdUntil: vn(c.hold_until),
      rent: money(c.rent), rentText: words(c.rent), deposit: money(c.deposit), depositText: words(c.deposit), cleaningFee: money(c.cleaning_fee), paymentDay: c.payment_day,
      tenantName: t.name, tenantCCCD: t.is_foreigner ? t.passport_no : t.cccd, tenantCCCDDate: vn(t.cccd_date), tenantCCCDPlace: t.cccd_place,
      tenantDob: vn(t.dob), tenantHometown: t.hometown, tenantAddress: t.current_address, tenantPhone: t.phone,
      ownerName: o.name, ownerCCCD: o.cccd, ownerCCCDDate: vn(o.cccd_date), ownerCCCDPlace: o.cccd_place, ownerAddress: o.address, ownerPhone: o.phone,
      roomCode: r.code, buildingName: b.name, buildingAddress: b.address, furniture: c.furniture, numTenants: c.num_tenants,
      elecPrice: money(b.elec_price), waterPrice: money(b.water_price), serviceFee: r.code ? money(r.service_fee !== null && r.service_fee !== undefined && r.service_fee !== '' ? r.service_fee : b.service_fee || 0) : '', initialElec: c.initial_elec, initialWater: c.initial_water,
      bankHolder: bank(/Tên\s*:\s*(.+?)(?:\s+-\s+NH|$)/, o.bank_holder), bankAccount: bank(/Số TK\s*:\s*([\d\s.]+)/, o.bank_account), bankName: bank(/NH\s*:\s*(.+)$/, o.bank_name),
    };
    Object.keys(F).forEach(k => { F[k] = F[k] === null || F[k] === undefined || F[k] === '' ? DOTS : String(F[k]); });
    F._meter = b.water_mode === 'meter';
    return F;
  }
  // Bộ ô dạng "${ten}" — để xuất file Word mẫu cho người dùng tự sửa
  const templateFields = () => Object.fromEntries(FIELD_GROUPS.flatMap(g => g[1]).concat('holdUntil').map(k => [k, '${' + k + '}']));

  /* ---------- Nội dung ---------- */
  const V = (s, o = {}) => ({ runs: [{ s, b: o.b }], ...o });
  const E = (s, o = {}) => ({ runs: [{ s: `(${s})`, i: true }], size: 13.6, ...o });
  const pair = (a, e) => [V(a, { keep: true }), E(e)];
  const article = (n, a, e) => [V(`Điều ${n}: ${a}`, { b: true, before: 12, keep: true }), E(`Article ${n}: ${e}`, { keep: true })];
  const ordinal = (d) => { const n = Number(d); if (!n) return d; return n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'); };
  const longDate = (d) => { const m = d.match(/^(\d\d)\/(\d\d)\/(\d{4})$/); return m ? `ngày ${m[1]} tháng ${m[2]} năm ${m[3]}` : d[0] === '$' ? `ngày ${d}` : 'ngày …… tháng …… năm ………'; };
  const isNum = (s) => /^[\d.]+$/.test(s), en = (s) => isNum(s) ? s.replace(/\./g, ',') : s;

  function head(F, title, sub) {
    const c = { align: 'center' };
    return [V('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', c), E('Socialist Republic of Vietnam', c), V('Độc lập – Tự do – Hạnh phúc', c), E('Independence – Freedom – Happiness', c),
      { runs: [{ s: title, b: true }], size: 20, color: '1F3864', ...c }, E(sub, c), V(`Số (No.): ${F.contractCode}`, c),
      ...pair('- Căn cứ Bộ luật Dân sự, Luật Đất đai của nước Cộng hòa xã hội chủ nghĩa Việt Nam', 'Pursuant to the Civil Code and Land Law of the Socialist Republic of Vietnam'),
      ...pair('- Căn cứ vào điều kiện và nhu cầu thực tế của các bên trong hợp đồng này', 'Based on the actual circumstances and needs of the parties to this Agreement'),
      ...pair(`Hôm nay, ${longDate(F.signDate)}, tại Tp. Hồ Chí Minh, chúng tôi gồm:`, `This Agreement is entered into on ${F.signDate} in Ho Chi Minh City by and between the following parties:`)];
  }
  function parties(F, a, ae, b, be) {
    return [
      ...pair(`${a} (sau đây gọi tắt là Bên A)`, `${ae} (hereinafter referred to as Party A)`),
      ...pair(`Ông/Bà: ${F.ownerName}`, `Mr./Ms.: ${F.ownerName}`),
      ...pair(`Số CCCD: ${F.ownerCCCD} Cấp ngày: ${F.ownerCCCDDate} Tại: ${F.ownerCCCDPlace}`, `ID No.: ${F.ownerCCCD} Issued on: ${F.ownerCCCDDate} Issuing authority: ${F.ownerCCCDPlace}`),
      ...pair(`Địa chỉ thường trú: ${F.ownerAddress}`, `Permanent address: ${F.ownerAddress}`),
      ...pair(`Điện thoại: ${F.ownerPhone}`, `Phone number: ${F.ownerPhone}`),
      ...pair(`Là chủ sở hữu hợp pháp căn hộ tại: ${F.buildingAddress}`, `Legal owner of the apartment located at: ${F.buildingAddress}`),
      ...pair(`Mã căn hộ: ${F.roomCode}`, `Apartment code: ${F.roomCode}`),
      ...pair(`${b} (sau đây gọi tắt là Bên B)`, `${be} (hereinafter referred to as Party B)`),
      ...pair(`Ông/Bà: ${F.tenantName}`, `Mr./Ms.: ${F.tenantName}`),
      ...pair(`Số CCCD: ${F.tenantCCCD} Cấp ngày: ${F.tenantCCCDDate} Tại: ${F.tenantCCCDPlace}`, `ID No.: ${F.tenantCCCD} Issued on: ${F.tenantCCCDDate} Issuing authority: ${F.tenantCCCDPlace}`),
      ...pair(`Ngày sinh: ${F.tenantDob} Quê quán: ${F.tenantHometown}`, `Date of birth: ${F.tenantDob} Hometown: ${F.tenantHometown}`),
      ...pair(`Địa chỉ thường trú: ${F.tenantAddress}`, `Permanent address: ${F.tenantAddress}`),
      ...pair(`Điện thoại: ${F.tenantPhone}`, `Phone number: ${F.tenantPhone}`)];
  }
  const bankLines = (F) => [...pair(`Tên tài khoản: ${F.bankHolder}`, `Account holder’s name: ${F.bankHolder}`), ...pair(`Số tài khoản: ${F.bankAccount}`, `Account number: ${F.bankAccount}`), ...pair(`Ngân hàng: ${F.bankName}`, `Bank: ${F.bankName}`)];
  const sign = { sign: [['ĐẠI DIỆN BÊN A', '(Representative of Party A)'], ['ĐẠI DIỆN BÊN B', '(Representative of Party B)']], before: 14 };
  const both = (s) => isNum(s) ? `${s} / ${en(s)}` : s;

  function rental(F) {
    return [...head(F, 'HỢP ĐỒNG THUÊ CĂN HỘ', 'Apartment Rental Agreement'), ...parties(F, 'Bên cho thuê', 'Lessor', 'Bên thuê', 'Lessee'),
      ...pair('Bằng việc ký hợp đồng này, Bên A đồng ý cho Bên B thuê căn hộ theo các điều khoản và điều kiện sau:', 'By signing this contract, Party A agrees to lease the apartment to Party B under the following terms and conditions:'),
      ...article(1, 'Đặc điểm chính của căn hộ cho thuê', 'Key features of the leased apartment'),
      ...pair(`1.1. Địa điểm thuê: Bên A đồng ý cho Bên B thuê và Bên B đồng ý thuê căn hộ tại địa chỉ: ${F.buildingAddress}`, `1.1. Rental location: Party A agrees to lease and Party B agrees to rent the apartment located at: ${F.buildingAddress}`),
      ...pair(`Mã căn hộ: ${F.roomCode}`, `Apartment code: ${F.roomCode}`),
      ...pair(`1.2. Nội thất kèm theo: ${F.furniture}. Số người ở tối đa: ${F.numTenants} người.`, `1.2. Furniture included: ${F.furniture}. Maximum number of occupants: ${F.numTenants}.`),
      ...article(2, 'Mục đích thuê', 'Purpose of the lease'),
      ...pair('2.1. Mục đích thuê: Bên B thuê để ở và không được sử dụng toàn bộ hay một phần căn hộ vào mục đích nào khác trong suốt thời hạn Hợp đồng thuê.', '2.1. Purpose of lease: Party B rents the apartment for residential use only and shall not use all or any part of the apartment for any other purpose during the term of the lease.'),
      ...article(3, 'Tiền thuê và thời hạn thuê', 'Rental Fee and Lease Term'),
      ...pair(`3.1. Thời gian thuê: ${F.duration} tháng, tính từ ngày ${F.startDate} đến ngày ${F.endDate}. Ngày chính thức tính tiền thuê là ngày ${F.startDate}.`, `3.1. Lease duration: ${F.duration} months, from ${F.startDate} to ${F.endDate}, with rent payable from ${F.startDate}.`),
      ...pair(`3.2. Ngày dự kiến bàn giao căn hộ: ${F.handoverDate}.`, `3.2. Expected handover date of the apartment: ${F.handoverDate}.`),
      ...pair('3.3. Tiền thuê hàng tháng', '3.3. Monthly rental fee'),
      ...pair(`Tiền thuê là: ${F.rent} VNĐ/tháng (bằng chữ: ${F.rentText}), tính từ ngày ${F.startDate} đến ngày ${F.endDate}.`, `The rent is: VND ${F.rent}/month (in words: ${F.rentText}), from ${F.startDate} to ${F.endDate}.`),
      ...pair('3.4. Tiền thuê nhà nêu trên sẽ được giữ cố định trong suốt thời hạn hợp đồng.', '3.4. The above-mentioned rental fee will remain fixed throughout the term of the contract.'),
      V('3.5. Phí dịch vụ hàng tháng theo bảng sau:', { keep: true }), E('3.5. Monthly service fees are as follows:', { keep: true }),
      { table: [['Dịch vụ / Service', 'Đơn giá / Unit price (VNĐ / VND)', 'Đơn vị / Unit'], ['Phí dịch vụ / Service fee', both(F.serviceFee), 'Phòng / Room'],
        ['Tiền điện / Electricity charge', both(F.elecPrice), 'kWh'], ['Tiền nước / Water charge', both(F.waterPrice), F._meter ? 'm³' : 'Người / Person']], widths: [.335, .395, .27] },
      ...article(4, 'Đặt cọc', 'Deposit'),
      ...pair(`4.1. Bên B đặt cọc cho Bên A số tiền ${F.deposit} VNĐ (bằng chữ: ${F.depositText}).`, `4.1. Party B shall pay Party A a deposit of VND ${F.deposit} (in words: ${F.depositText}).`),
      ...pair('4.2. Số tiền đặt cọc này được Bên A giữ lại trong suốt thời hạn thuê để đảm bảo Bên B thực hiện đúng các điều khoản của hợp đồng.', '4.2. This deposit will be held by Party A throughout the lease term to ensure Party B’s compliance with the terms of the contract.'),
      ...pair(`4.3. Số tiền đặt cọc sẽ được hoàn trả đầy đủ cho Bên B trong vòng 15 ngày kể từ ngày kết thúc hợp đồng và Bên B đã bàn giao lại nhà trong tình trạng tốt, không hư hỏng, không thiếu vật dụng nội thất đã bàn giao ban đầu. Phí vệ sinh phòng và máy lạnh sau khi hoàn trả nhà là ${F.cleaningFee} VNĐ.`,
        `4.3. The deposit will be fully refunded to Party B within 15 days from the contract termination date, provided that Party B returns the apartment in good condition with no damage or missing furnishings as initially handed over. The cleaning fee for the room and air conditioner upon handover of the apartment is ${en(F.cleaningFee)} VND.`),
      ...article(5, 'Thanh toán tiền thuê', 'Payment of Rent'),
      ...pair(`5.1. Tiền thuê nhà sẽ được thanh toán bằng chuyển khoản vào tài khoản của Bên A trước ngày ${F.paymentDay} hàng tháng.`, `5.1. The rent shall be paid by bank transfer to Party A’s account before the ${ordinal(F.paymentDay)} of each month.`),
      ...pair('5.2. Bên A cung cấp thông tin tài khoản để Bên B thực hiện chuyển khoản:', '5.2. Party A shall provide bank account information for Party B to make the transfer:'), ...bankLines(F),
      ...article(6, 'Trách nhiệm của Bên A', 'Obligations of Party A'),
      ...pair('6.1. Giao căn hộ cho Bên B đúng thời gian đã thỏa thuận.', '6.1. Hand over the apartment to Party B on the agreed date.'),
      ...pair('6.2. Đảm bảo căn hộ thuộc quyền sở hữu hợp pháp của mình và không có tranh chấp.', '6.2. Ensure the apartment is legally owned by Party A and free from any dispute.'),
      ...pair('6.3. Cung cấp các giấy tờ cần thiết phục vụ cho việc đăng ký tạm trú của Bên B (nếu có).', '6.3. Provide necessary documents for Party B’s temporary residence registration (if required).'),
      ...article(7, 'Trách nhiệm của Bên B', 'Obligations of Party B'),
      ...pair('7.1. Sử dụng căn hộ đúng mục đích thuê, không tự ý thay đổi cấu trúc căn hộ.', '7.1. Use the apartment for the stated purpose and not alter its structure without permission.'),
      ...pair('7.2. Thanh toán tiền thuê đúng hạn.', '7.2. Pay rent on time.'),
      ...pair('7.3. Bảo quản và giữ gìn tài sản, thiết bị trong căn hộ, nếu có hư hỏng do lỗi của mình thì phải sửa chữa hoặc đền bù.', '7.3. Maintain and preserve assets and equipment in the apartment, and repair or compensate for any damage caused by Party B.'),
      ...pair('7.4. Có trách nhiệm thông báo cho Bên A khi có người thân đến lưu trú qua đêm, và hoàn toàn chịu trách nhiệm trước pháp luật về nhân thân của người thân.', '7.4. Party B shall notify Party A whenever a relative stays overnight and shall bear full legal responsibility for that relative’s identity.'),
      ...article(8, 'Chấm dứt hợp đồng', 'Termination of Contract'),
      ...pair('8.1. Hợp đồng chấm dứt khi hết thời hạn thuê, hoặc khi có thỏa thuận của hai bên.', '8.1. The contract ends upon expiration of the lease term or by mutual agreement of both parties.'),
      ...pair('8.2. Bên A có quyền đơn phương chấm dứt hợp đồng nếu Bên B vi phạm nghiêm trọng nghĩa vụ thanh toán hoặc sử dụng nhà sai mục đích.', '8.2. Party A has the right to unilaterally terminate the contract if Party B seriously violates payment obligations or uses the apartment for improper purposes.'),
      ...article(9, 'Giải quyết tranh chấp', 'Dispute Resolution'),
      ...pair('9.1. Mọi tranh chấp phát sinh từ hợp đồng sẽ được giải quyết bằng thương lượng. Trường hợp không thương lượng được thì sẽ đưa ra tòa án có thẩm quyền tại TP. Hồ Chí Minh.', '9.1. All disputes arising from this contract shall be resolved through negotiation. If negotiation fails, the matter shall be referred to the competent court in Ho Chi Minh City.'),
      ...article(10, 'Điều khoản chung', 'General Provisions'),
      ...pair('10.1. Hợp đồng có hiệu lực kể từ ngày ký.', '10.1. This contract takes effect from the date of signing.'),
      ...pair('10.2. Hợp đồng được lập thành 02 bản, mỗi bên giữ 01 bản có giá trị pháp lý như nhau.', '10.2. This Agreement is executed in two originals of equal legal validity, with each party retaining one original.'),
      V(`Ghi chú (Notes): ${F.note}`, { keep: true }), sign].map((b, i, a) => i >= a.length - 4 && !b.sign ? { ...b, keep: true } : b); // chữ ký luôn đi cùng điều khoản cuối
  }

  // Hợp đồng cọc: chưa có mẫu riêng của chủ nhà → soạn theo cùng văn phong với hợp đồng thuê
  function deposit(F) {
    return [...head(F, 'HỢP ĐỒNG ĐẶT CỌC THUÊ CĂN HỘ', 'Apartment Rental Deposit Agreement'), ...parties(F, 'Bên nhận cọc', 'Deposit recipient', 'Bên đặt cọc', 'Depositor'),
      ...article(1, 'Nội dung đặt cọc', 'Deposit'),
      ...pair(`1.1. Bên B đặt cọc cho Bên A số tiền ${F.deposit} VNĐ (bằng chữ: ${F.depositText}) để giữ căn hộ ${F.roomCode} tại địa chỉ: ${F.buildingAddress}.`, `1.1. Party B pays Party A a deposit of VND ${F.deposit} (in words: ${F.depositText}) to reserve apartment ${F.roomCode} located at: ${F.buildingAddress}.`),
      ...pair(`1.2. Hai bên sẽ ký hợp đồng thuê chậm nhất ngày ${F.holdUntil}. Ngày dự kiến vào ở: ${F.startDate}.`, `1.2. Both parties shall sign the rental agreement no later than ${F.holdUntil}. Expected move-in date: ${F.startDate}.`),
      ...pair(`1.3. Giá thuê đã thỏa thuận: ${F.rent} VNĐ/tháng (bằng chữ: ${F.rentText}).`, `1.3. Agreed rent: VND ${F.rent}/month (in words: ${F.rentText}).`),
      ...article(2, 'Thanh toán', 'Payment'), ...pair('2.1. Tiền cọc được chuyển khoản vào tài khoản của Bên A:', '2.1. The deposit shall be transferred to Party A’s account:'), ...bankLines(F),
      ...article(3, 'Xử lý tiền cọc', 'Handling of the deposit'),
      ...pair('3.1. Khi ký hợp đồng thuê, tiền cọc này được chuyển thành tiền đặt cọc của hợp đồng thuê.', '3.1. Upon signing the rental agreement, this deposit becomes the security deposit of that agreement.'),
      ...pair('3.2. Nếu Bên B không thuê theo thỏa thuận thì không được hoàn lại tiền cọc.', '3.2. If Party B does not proceed with the rental as agreed, the deposit is non-refundable.'),
      ...pair('3.3. Nếu Bên A không giao kết hợp đồng thuê theo thỏa thuận thì phải trả lại tiền cọc và một khoản tiền tương đương giá trị tiền cọc.', '3.3. If Party A does not enter into the rental agreement as agreed, Party A shall return the deposit plus an equivalent amount.'),
      ...article(4, 'Điều khoản chung', 'General Provisions'),
      ...pair('4.1. Hợp đồng có hiệu lực kể từ ngày ký và được lập thành 02 bản, mỗi bên giữ 01 bản có giá trị pháp lý như nhau.', '4.1. This Agreement takes effect from the date of signing and is executed in two originals of equal legal validity.'),
      V(`Ghi chú (Notes): ${F.note}`, { keep: true }), sign].map((b, i, a) => i >= a.length - 4 && !b.sign ? { ...b, keep: true } : b); // chữ ký luôn đi cùng điều khoản cuối
  }

  /* ---------- Vẽ trang A4 ---------- */
  const PW = 794, PH = 1123, ML = 90, MR = 72, MT = 62, MB = 72, SIZE = 14.6, LH = 1.2;
  const FF = 'Cambria, "Times New Roman", "Noto Serif", serif';
  const cssFont = (r, size) => `${r.i ? 'italic ' : ''}${r.b ? 'bold ' : ''}${size}px ${FF}`;
  function layout(ctx, b, w) {
    const size = b.size || SIZE, lines = []; let cur = [], x = 0;
    b.runs.forEach(r => {
      ctx.font = cssFont(r, size);
      String(r.s).split(/(\s+)/).filter(Boolean).forEach(tok => {
        let tw = ctx.measureText(tok).width;
        if (x + tw > w && x > 0 && tok.trim()) { lines.push({ cur, x }); cur = []; x = 0; }
        while (tw > w && tok.length > 1) { // chuỗi dài không có khoảng trắng
          let n = tok.length; while (n > 1 && ctx.measureText(tok.slice(0, n)).width > w) n--;
          lines.push({ cur: [{ s: tok.slice(0, n), x: 0, r }], x: w }); tok = tok.slice(n); tw = ctx.measureText(tok).width;
        }
        if (!x && !tok.trim()) return;
        cur.push({ s: tok, x, r }); x += tw;
      });
    });
    if (cur.length || !lines.length) lines.push({ cur, x });
    return { lines, size, h: size * LH };
  }
  function pages(blocks, scale = 2) {
    const out = []; let ctx, y; const W = PW - ML - MR, bottom = PH - MB;
    const next = () => {
      const c = document.createElement('canvas'); c.width = PW * scale; c.height = PH * scale;
      ctx = c.getContext('2d'); ctx.scale(scale, scale); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, PW, PH); ctx.fillStyle = '#000';
      out.push(c); y = MT;
    };
    next();
    const height = (b) => b.sign ? 130 : b.table ? b.table.length * 23 + 8 : layout(ctx, b, W).lines.length * (b.size || SIZE) * LH;
    blocks.forEach((b, i) => {
      if (y > MT) y += b.before || 0;
      // keep = không tách khỏi đoạn sau (tiêu đề điều khoản, câu tiếng Việt và bản dịch)
      let need = 0, j = i;
      for (; blocks[j] && j < i + 4; j++) { need += height(blocks[j]); if (!blocks[j].keep) break; }
      if (y + need > bottom && y > MT && need < bottom - MT) next();
      if (b.sign) {
        b.sign.forEach((col, k) => {
          const cx = ML + W * (k ? .75 : .25); ctx.textAlign = 'center'; ctx.fillStyle = '#000';
          ctx.font = cssFont({ b: true }, SIZE); ctx.fillText(col[0], cx, y + SIZE); ctx.font = cssFont({ i: true }, 14); ctx.fillText(col[1], cx, y + SIZE * 2.3); ctx.textAlign = 'left';
        });
        y += 130; return;
      }
      if (b.table) {
        ctx.strokeStyle = '#000'; ctx.fillStyle = '#000'; ctx.lineWidth = 1; y += 3;
        b.table.forEach(row => {
          let x = ML;
          row.forEach((cell, k) => { const w = W * b.widths[k]; ctx.strokeRect(x, y, w, 23); ctx.font = cssFont({}, 14.5); ctx.fillText(cell, x + 8, y + 16, w - 12); x += w; });
          y += 23;
        });
        y += 5; return;
      }
      const L = layout(ctx, b, W);
      L.lines.forEach(ln => {
        if (y + L.h > bottom) next();
        const x0 = ML + (b.align === 'center' ? (W - ln.x) / 2 : 0);
        ctx.fillStyle = b.color ? '#' + b.color : '#000';
        ln.cur.forEach(t => { ctx.font = cssFont(t.r, L.size); ctx.fillText(t.s, x0 + t.x, y + L.size); });
        y += L.h;
      });
    });
    out.forEach((c, i) => { const g = c.getContext('2d'); g.font = cssFont({}, 12); g.fillStyle = '#555'; g.textAlign = 'center'; g.fillText(`${i + 1} / ${out.length}`, PW / 2, PH - 34); });
    return out;
  }

  /* ---------- PDF: mỗi trang là 1 ảnh JPEG khổ A4 ---------- */
  const enc = new TextEncoder();
  async function pdf(blocks) {
    const cs = pages(blocks, 2.5), parts = [], off = []; let pos = 0;
    const put = (d) => { const u = typeof d === 'string' ? enc.encode(d) : d; parts.push(u); pos += u.length; };
    const obj = (n, d) => { off[n] = pos; put(`${n} 0 obj\n${d}`); };
    put('%PDF-1.4\n');
    obj(1, '<</Type/Catalog/Pages 2 0 R>>\nendobj\n');
    obj(2, `<</Type/Pages/Count ${cs.length}/Kids[${cs.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>\nendobj\n`);
    for (let i = 0; i < cs.length; i++) {
      const n = 3 + i * 3, c = cs[i];
      const jpg = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', .9))).arrayBuffer());
      obj(n, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595.28 841.89]/Resources<</XObject<</I ${n + 1} 0 R>>>>/Contents ${n + 2} 0 R>>\nendobj\n`);
      obj(n + 1, `<</Type/XObject/Subtype/Image/Width ${c.width}/Height ${c.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>\nstream\n`);
      put(jpg); put('\nendstream\nendobj\n');
      const s = 'q 595.28 0 0 841.89 0 0 cm /I Do Q';
      obj(n + 2, `<</Length ${s.length}>>\nstream\n${s}\nendstream\nendobj\n`);
    }
    const xref = pos, N = 3 + cs.length * 3;
    put(`xref\n0 ${N}\n0000000000 65535 f \n` + off.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<</Size ${N}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  /* ---------- ZIP + Word ---------- */
  const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
  const crc32 = (u) => { let c = ~0; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
  function zip(files) {
    const parts = [], dir = []; let pos = 0;
    files.forEach(({ name, data }) => {
      const n = enc.encode(name), crc = crc32(data), h = new DataView(new ArrayBuffer(30)), d = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(12, 33, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, n.length, true);
      d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x800, true); d.setUint16(14, 33, true); d.setUint32(16, crc, true); d.setUint32(20, data.length, true); d.setUint32(24, data.length, true); d.setUint16(28, n.length, true); d.setUint32(42, pos, true);
      parts.push(new Uint8Array(h.buffer), n, data); dir.push(new Uint8Array(d.buffer), n); pos += 30 + n.length + data.length;
    });
    const size = dir.reduce((s, u) => s + u.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, pos, true);
    return new Blob([...parts, ...dir, new Uint8Array(e.buffer)], { type: DOCX });
  }
  async function unzip(buf) {
    const v = new DataView(buf), u = new Uint8Array(buf), out = []; let e = buf.byteLength - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('File không phải .docx hợp lệ');
    let p = v.getUint32(e + 16, true);
    for (let i = v.getUint16(e + 10, true); i > 0; i--) {
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), lo = v.getUint32(p + 42, true);
      const name = new TextDecoder().decode(u.subarray(p + 46, p + 46 + nl)), s = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true);
      let data = u.slice(s, s + size);
      if (method === 8) data = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      else if (method !== 0) throw new Error('File .docx dùng kiểu nén không hỗ trợ');
      out.push({ name, data }); p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return out;
  }
  const xml = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function docx(blocks) {
    const run = (r, size, color) => `<w:r><w:rPr>${r.b ? '<w:b/>' : ''}${r.i ? '<w:i/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}<w:sz w:val="${Math.round(size * 1.45)}"/></w:rPr><w:t xml:space="preserve">${xml(r.s)}</w:t></w:r>`;
    const par = (runs, o = {}) => `<w:p><w:pPr>${o.keep ? '<w:keepNext/>' : ''}<w:spacing w:before="${(o.before || 0) * 15}" w:after="0"/>${o.align ? `<w:jc w:val="${o.align}"/>` : ''}<w:rPr><w:sz w:val="${Math.round((o.size || SIZE) * 1.45)}"/></w:rPr></w:pPr>${runs.map(r => run(r, o.size || SIZE, o.color)).join('')}</w:p>`;
    const TW = 9480; // bề rộng chữ (twip)
    const tbl = (rows, widths, border) => `<w:tbl><w:tblPr><w:tblW w:w="${TW}" w:type="dxa"/>${border ? `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(k => `<w:${k} w:val="single" w:sz="6" w:space="0" w:color="000000"/>`).join('')}</w:tblBorders>` : ''}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map(w => `<w:gridCol w:w="${Math.round(TW * w)}"/>`).join('')}</w:tblGrid>${rows.map(r => `<w:tr>${r.map((c, i) => `<w:tc><w:tcPr><w:tcW w:w="${Math.round(TW * widths[i])}" w:type="dxa"/></w:tcPr>${c}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
    const body = blocks.map(b => b.table ? tbl(b.table.map(r => r.map(c => par([{ s: c }]))), b.widths, true)
      : b.sign ? par([], { keep: true, size: 8 }) + tbl([b.sign.map(c => par([{ s: c[0], b: true }], { align: 'center' }) + par([{ s: c[1], i: true }], { align: 'center', size: 13.6 }) + par([]).repeat(4))], [.5, .5], false) + par([], { size: 1.4 })
      : par(b.runs, b)).join('');
    const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006', M = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
    const f = (name, s) => ({ name, data: enc.encode(H + s) });
    return zip([
      f('[Content_Types].xml', `<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${M}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${M}.styles+xml"/></Types>`),
      f('_rels/.rels', `<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`),
      f('word/_rels/document.xml.rels', `<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/></Relationships>`),
      f('word/styles.xml', `<w:styles ${ns}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Cambria" w:hAnsi="Cambria" w:eastAsia="Cambria" w:cs="Times New Roman"/><w:lang w:val="vi-VN"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`),
      f('word/document.xml', `<w:document ${ns}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="800" w:right="1080" w:bottom="700" w:left="1346" w:header="400" w:footer="400" w:gutter="0"/></w:sectPr></w:body></w:document>`),
    ]);
  }

  // Word hay cắt "${ten}" thành nhiều đoạn chữ → ghép lại theo từng paragraph rồi mới thay
  const WNS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', SLOT = /\$\{\s*(\w+)\s*\}/g;
  async function eachPart(file, fn) {
    const files = await unzip(await file.arrayBuffer());
    if (!files.some(f => f.name === 'word/document.xml')) throw new Error('File không phải .docx hợp lệ');
    files.forEach(f => {
      if (!/^word\/(document|header\d*|footer\d*)\.xml$/.test(f.name)) return;
      const doc = new DOMParser().parseFromString(new TextDecoder().decode(f.data), 'application/xml');
      [...doc.getElementsByTagNameNS(WNS, 'p')].forEach(p => fn([...p.getElementsByTagNameNS(WNS, 't')]));
      f.data = enc.encode(new XMLSerializer().serializeToString(doc));
    });
    return files;
  }
  async function fillTemplate(file, F) {
    return zip(await eachPart(file, ts => {
      [...ts.map(t => t.textContent).join('').matchAll(SLOT)].reverse().forEach(m => {
        if (!Object.prototype.hasOwnProperty.call(F, m[1])) return;
        let pos = 0, first = true; const s = m.index, e = s + m[0].length;
        ts.map(t => { const a = pos; pos += t.textContent.length; return [t, a, pos]; }).forEach(([t, a, z]) => {
          if (z <= s || a >= e) return;
          const x = t.textContent;
          t.textContent = x.slice(0, Math.max(0, s - a)) + (first ? F[m[1]] : '') + x.slice(Math.min(x.length, e - a));
          t.setAttribute('xml:space', 'preserve'); first = false;
        });
      });
    }));
  }
  async function scanTemplate(file) {
    const found = new Set(), known = templateFields();
    await eachPart(file, ts => { for (const m of ts.map(t => t.textContent).join('').matchAll(SLOT)) found.add(m[1]); });
    return { known: [...found].filter(k => k in known), unknown: [...found].filter(k => !(k in known)) };
  }

  /* ---------- Mẫu Word riêng (lưu trong trình duyệt) ---------- */
  function store(mode, fn) {
    return new Promise((res, rej) => {
      const q = indexedDB.open('aghouse_templates', 1);
      q.onupgradeneeded = () => q.result.createObjectStore('templates', { keyPath: 'id' });
      q.onerror = () => rej(q.error);
      q.onsuccess = () => { const t = q.result.transaction('templates', mode), r = fn(t.objectStore('templates')); t.oncomplete = () => { q.result.close(); res(r.result); }; t.onerror = () => { q.result.close(); rej(t.error); }; };
    });
  }
  const Template = {
    get: () => store('readonly', s => s.get('rental')),
    save: (rec) => store('readwrite', s => s.put({ ...rec, id: 'rental' })),
    remove: () => store('readwrite', s => s.delete('rental')),
  };

  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const blocks = (D, kind) => (kind === 'deposit' ? deposit : rental)(fields(D));
  const fileName = (D, ext) => `${String(D.contract?.code || 'HopDong').replace(/[^\w.-]+/g, '_')}.${ext}`;
  async function word(D, kind) {
    let tpl = null;
    if (kind !== 'deposit') { try { tpl = await Template.get(); } catch (_) {} }
    if (tpl?.active) return { blob: await fillTemplate(tpl.blob, fields(D)), custom: tpl.name };
    return { blob: docx(blocks(D, kind)) };
  }

  global.ContractDoc = { zip, FIELD_GROUPS, fields, templateFields, rental, deposit, blocks, pages, pdf, docx, word, fillTemplate, scanTemplate, Template, download, fileName, words };
})(window);
