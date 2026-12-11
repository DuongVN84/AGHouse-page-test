/* Tạo file .xlsx không cần thư viện (dùng ContractDoc.zip nên phải nạp contract-doc.js trước).
   Xlsx.build([{ name, lines: ['tiêu đề', 'dòng phụ'], cols: [['Tên cột', độ rộng, 'date'|'num'|undefined]], rows: [[...]], total: [...] }]) → Blob
   Ngày truyền dạng 'yyyy-mm-dd'; ô trống dùng '' hoặc null. Chuỗi luôn ghi là chữ nên không bao giờ thành công thức. */
(function (global) {
  'use strict';
  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', enc = new TextEncoder();
  const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', OD = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PK = 'http://schemas.openxmlformats.org/package/2006', CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const x = (s) => AG.esc(String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''));
  const col = (i) => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + i % 26);
  const day = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s || ''); return m ? Math.round((Date.UTC(+m[1], m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 864e5) : ''; };
  // Kiểu ô: 0 thường, 1 tiêu đề, 2 đầu bảng, 3 ngày, 4 số, 5 số tổng, 6 chữ tổng
  const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDE5D3"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="7"><xf/><xf fontId="1" applyFont="1"/><xf fontId="2" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="3" applyNumberFormat="1"/><xf numFmtId="3" fontId="2" fillId="2" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf fontId="2" fillId="2" applyFont="1" applyFill="1"/></cellXfs></styleSheet>`;

  function sheetXml({ lines = [], cols, rows, total }) {
    const cell = (v, s, ref) => v === '' || v === null || v === undefined ? (s > 4 ? `<c r="${ref}" s="${s}"/>` : '')
      : typeof v === 'number' ? `<c r="${ref}" s="${s}"><v>${v}</v></c>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
    const out = [...lines.map((l, i) => [[l, i ? 0 : 1]]), ...(lines.length ? [[]] : []), cols.map(c => [c[0], 2]),
      ...rows.map(r => cols.map((c, j) => c[2] === 'date' ? [day(r[j]), 3] : c[2] === 'num' ? [r[j] === '' || r[j] === null || r[j] === undefined ? '' : Number(r[j]) || 0, 4] : [r[j], 0])),
      ...(total ? [cols.map((c, j) => [total[j], typeof total[j] === 'number' ? 5 : 6])] : [])];
    const top = lines.length ? lines.length + 2 : 1;
    return `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${top}" topLeftCell="A${top + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c[1]}" customWidth="1"/>`).join('')}</cols><sheetData>${out.map((r, i) => `<row r="${i + 1}">${r.map(([v, s], j) => cell(v, s, col(j) + (i + 1))).join('')}</row>`).join('')}</sheetData></worksheet>`;
  }
  function build(sheets) {
    const used = new Set(), names = sheets.map(s => { // Excel: tối đa 31 ký tự, không trùng, không có \ / ? * [ ] :
      const base = String(s.name || 'Sheet').replace(/[\\/?*[\]:]/g, '-').replace(/^'+|'+$/g, '').slice(0, 31) || 'Sheet'; let n = base, i = 2;
      while (used.has(n.toLowerCase())) { const tail = ` (${i++})`; n = base.slice(0, 31 - tail.length) + tail; }
      used.add(n.toLowerCase()); return n;
    });
    const files = {
      '[Content_Types].xml': `${HEAD}<Types xmlns="${PK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${CT}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${CT}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${CT}.worksheet+xml"/>`).join('')}</Types>`,
      '_rels/.rels': `${HEAD}<Relationships xmlns="${PK}/relationships"><Relationship Id="rId1" Type="${OD}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      'xl/workbook.xml': `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${OD}"><sheets>${names.map((n, i) => `<sheet name="${x(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': `${HEAD}<Relationships xmlns="${PK}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${OD}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${OD}/styles" Target="styles.xml"/></Relationships>`,
      'xl/styles.xml': STYLES,
    };
    sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(s); });
    return new Blob([ContractDoc.zip(Object.entries(files).map(([name, s]) => ({ name, data: enc.encode(s) })))], { type: CT + '.sheet' });
  }
  // Nhiều file → 1 file .zip.  files = [{ name, blob }]
  const zip = async (files) => new Blob([ContractDoc.zip(await Promise.all(files.map(async f => ({ name: f.name, data: new Uint8Array(await f.blob.arrayBuffer()) }))))], { type: 'application/zip' });
  global.Xlsx = { build, zip };
})(window);
