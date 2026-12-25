import type { Daily } from './buybox-report.js';
const ns = 'http://schemas.openxmlformats.org/';
const rel = ns + 'officeDocument/2006/relationships';
const draw = ns + 'drawingml/2006/';
const refs = (items: string[]) =>
  '<Relationships xmlns="' +
  ns +
  'package/2006/relationships">' +
  items
    .map(
      (p, i) =>
        '<Relationship Id="rId' +
        (i + 1) +
        '" Type="' +
        rel +
        '/' +
        (p.includes('charts/') ? 'chart' : 'drawing') +
        '" Target="' +
        p +
        '"/>',
    )
    .join('') +
  '</Relationships>';
function chart(sheet: string, pie: boolean, n: number) {
  const type = pie ? 'pieChart' : 'lineChart';
  const data = (col: string, kind: string) =>
    '<c:' +
    kind +
    'Ref><c:f>' +
    sheet +
    '!$' +
    col +
    '$5:$' +
    col +
    '$' +
    (4 + n) +
    '</c:f></c:' +
    kind +
    'Ref>';
  const title = pie ? 'Günlük Buybox payı' : 'Gün içi Buybox fiyatı (TL)';
  return `<c:chartSpace xmlns:c="${draw}chart" xmlns:a="${draw}main"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${title}</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:layout/><c:${type}>${pie ? '<c:varyColors val="1"/>' : '<c:grouping val="standard"/>'}<c:ser><c:idx val="0"/><c:order val="0"/><c:cat>${data(pie ? 'K' : 'D', 'str')}</c:cat><c:val>${data(pie ? 'L' : 'E', 'num')}</c:val></c:ser>${pie ? '<c:dLbls><c:showPercent val="1"/></c:dLbls>' : '<c:axId val="1"/><c:axId val="2"/>'}</c:${type}>${pie ? '' : '<c:catAx><c:axId val="1"/><c:scaling/><c:axPos val="b"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling/><c:axPos val="l"/><c:crossAx val="1"/></c:valAx>'}</c:plotArea>${pie ? '<c:legend><c:legendPos val="r"/></c:legend>' : ''}<c:plotVisOnly val="0"/></c:chart></c:chartSpace>`;
}
function anchor(i: number) {
  const pos = (c: number, r: number) =>
    '<xdr:col>' +
    c +
    '</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>' +
    r +
    '</xdr:row><xdr:rowOff>0</xdr:rowOff>';
  return `<xdr:twoCellAnchor><xdr:from>${pos(12, 3 + i * 16)}</xdr:from><xdr:to>${pos(20, 18 + i * 16)}</xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Grafik ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${draw}chart"><c:chart xmlns:c="${draw}chart" xmlns:r="${rel}" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
}
export async function workbook(days: Daily[]) {
  const Excel = (await import('exceljs')).default;
  const zipLib = (await import('jszip')).default;
  const book = new Excel.Workbook();
  function page(name: string, title: string, headers: string[], widths: number[]) {
    const s = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4, xSplit: 1 }] });
    widths.forEach((w, i) => (s.getColumn(i + 1).width = w));
    s.mergeCells(1, 1, 1, headers.length);
    s.getCell('A1').value = title;
    s.getRow(4).values = headers;
    for (const i of [1, 4]) {
      const r = s.getRow(i);
      r.height = i === 1 ? 32 : 26;
      r.eachCell((c) => {
        c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: i === 1 ? 15 : 11 };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i === 1 ? 'FF152B49' : 'FF126766' } };
        c.alignment = { vertical: 'middle' };
      });
    }
    return s;
  }
  const main = page(
    'Özet',
    'Buybox   /   Günlük ürün özeti',
    [
      'Ürün · detayı aç',
      'Gün',
      'Pazaryeri',
      'Lider satıcı',
      'Ticari unvan',
      'Günlük pay',
      'Baskın fiyat',
      'Fiyatın payı',
      'En düşük fiyat',
    ],
    [55, 15, 20, 24, 42, 16, 19, 17, 21],
  );
  main.getCell('A2').value =
    'Paylar 24 saat üzerinden hesaplanır. Son başarılı gözlem, bir sonraki değişime kadar geçerli sayılır.';
  const money = '#,##0.00 "TL"',
    pct = '0.00%';
  days.forEach((d, index) => {
    const c = d.card,
      l = d.sellers[0],
      key = 'U' + (index + 1);
    const r = main.addRow([
      { text: c.name, hyperlink: "#'" + key + "'!A1" },
      d.date,
      c.market,
      l?.name ?? '—',
      l?.identity ?? '—',
      l?.share,
      l?.price,
      l?.priceShare,
      d.min,
    ]);
    r.getCell(1).font = { color: { argb: 'FF175AB1' }, underline: true };
    r.height = 22;
    for (const j of [6, 7, 8, 9]) r.getCell(j).numFmt = j % 2 ? money : pct;
    const s = page(
      key,
      d.date + '   /   ' + c.market + '   /   ' + c.name,
      [
        'Ürün',
        'Barkod',
        'PSF',
        'Saat',
        'Buybox',
        'Günlük pay',
        'Satıcı',
        'Ticari unvan',
        'Süre',
        ' ',
        'Satıcı payları',
        'Oran',
      ],
      [34, 19, 15, 13, 16, 16, 23, 38, 14, 3, 24, 14],
    );
    s.getCell('A2').value = { text: '← Özete dön', hyperlink: "#'Özet'!A" + r.number };
    s.getCell('B2').value = c.ref;
    const last = Math.max(5, d.moves.length + 4);
    for (const j of [1, 2, 3]) {
      if (last > 5) s.mergeCells(5, j, last, j);
      const cell = s.getRow(5).getCell(j);
      cell.value = [c.name, c.barcode, c.psf][j - 1] ?? '—';
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF1C5' } };
      cell.alignment = { vertical: 'top', wrapText: true };
    }
    s.getCell('C5').numFmt = money;
    if (!d.moves.length) s.getCell('G5').value = 'Veri yok';
    d.moves.forEach((m, i) => {
      const row = s.getRow(i + 5);
      row.height = 30;
      const values = [
        new Date(m.at + 10800000).toISOString().slice(11, 19),
        m.price,
        m.duration / 86400000,
        m.name ?? m.seller ?? 'Teklif yok',
        m.identity ?? '—',
        m.duration / 86400000,
      ];
      values.forEach((v, j) => (row.getCell(j + 4).value = v));
      row.getCell(5).numFmt = money;
      row.getCell(6).numFmt = pct;
      row.getCell(9).numFmt = '[h]:mm:ss';
      row.getCell(8).alignment = { wrapText: true };
    });
    const shares = [...d.sellers];
    shares.forEach((v, i) => {
      s.getCell('K' + (i + 5)).value = v.name;
      s.getCell('L' + (i + 5)).value = v.share;
    });
    if (d.unknown > 1e-9) {
      s.getCell('K' + (shares.length + 5)).value = 'Teklif / veri yok';
      s.getCell('L' + (shares.length + 5)).value = d.unknown;
    }
    s.getColumn(12).numFmt = pct;
  });
  const zip = await zipLib.loadAsync(await book.xlsx.writeBuffer());
  // Internal links must not be treated as external workbook relationships.
  for (let n = 1; n <= days.length + 1; n++) {
    const p = 'xl/worksheets/sheet' + n + '.xml';
    const sheet = await zip.file(p)!.async('string');
    zip.file(p, sheet.replace(/ r:id="rId[0-9]+" location="#/g, ' location="'));
    zip.remove('xl/worksheets/_rels/sheet' + n + '.xml.rels');
  }
  let types = await zip.file('[Content_Types].xml')!.async('string');
  for (const [index, d] of days.entries()) {
    const i = index + 1,
      num = i + 1;
    const path = 'xl/worksheets/sheet' + num + '.xml';
    const xml = await zip.file(path)!.async('string');
    const relations = 'xl/worksheets/_rels/sheet' + num + '.xml.rels';
    const existing = (await zip.file(relations)?.async('string')) ?? refs([]);
    zip.file(
      relations,
      existing.replace(
        '</Relationships>',
        `<Relationship Id="rId500" Type="${rel}/drawing" Target="../drawings/drawing${i}.xml"/></Relationships>`,
      ),
    );
    zip.file(path, xml.replace('</worksheet>', '<drawing r:id="rId500"/></worksheet>'));
    const add = (p: string, t: string, body: string) => {
      zip.file('xl/' + p, body);
      types = types.replace(
        '</Types>',
        '<Override PartName="/xl/' +
          p +
          '" ContentType="application/vnd.openxmlformats-officedocument.drawing' +
          t +
          '+xml"/></Types>',
      );
    };
    const charts = d.moves.length ? [0, 1] : [0];
    add(
      'drawings/drawing' + i + '.xml',
      '',
      `<xdr:wsDr xmlns:xdr="${draw}spreadsheetDrawing" xmlns:a="${draw}main">${charts.map(anchor).join('')}</xdr:wsDr>`,
    );
    zip.file(
      'xl/drawings/_rels/drawing' + i + '.xml.rels',
      refs(charts.map((k) => '../charts/c' + i + '_' + k + '.xml')),
    );
    for (const k of charts)
      add(
        'charts/c' + i + '_' + k + '.xml',
        'ml.chart',
        chart('U' + i, k === 0, k ? d.moves.length : d.sellers.length + Number(d.unknown > 1e-9)),
      );
  }
  zip.file('[Content_Types].xml', types);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
