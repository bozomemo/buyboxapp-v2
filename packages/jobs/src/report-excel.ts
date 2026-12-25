import type { Cell, Row } from 'exceljs';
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
const dayMs = 86400000;
const hour = (at: number) => new Date(at + 10800000).toISOString().slice(11, 19);
const dateLabel = (date: string) => date.split('-').reverse().join('.');
function marketLabel(code: string) {
  switch (code.toLowerCase()) {
    case 'trendyol':
      return 'Trendyol';
    case 'hepsiburada':
      return 'Hepsiburada';
    default:
      return code;
  }
}
function shares(d: Daily) {
  const list = d.sellers.map(({ name, share }) => ({ name, share }));
  if (d.unknown > 1e-9) list.push({ name: 'Teklif / veri yok', share: d.unknown });
  return list;
}
const firstDataRow = 3;
const sheetName = (i: number, d: Daily) =>
  String(i).padStart(2, '0') +
  ' · ' +
  marketLabel(d.card.market)
    .replace(/[\\/:?*[\]']/g, '')
    .slice(0, 22);
const escapeXml = (s: string) =>
  s
    .replace(/\p{Cc}/gu, ' ')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

// ExcelJS does not write native charts. Keep their references and cached values
// aligned with the two tables, including gaps when there was no offer.
function chart(sheet: string, pie: boolean, d: Daily) {
  const type = pie ? 'pieChart' : 'lineChart';
  const points = pie
    ? shares(d).map((v) => ({ label: v.name, value: v.share }))
    : d.moves.map((m) => ({ label: hour(m.at), value: m.price }));
  function data(col: string, kind: 'str' | 'num') {
    const range =
      "'" +
      escapeXml(sheet) +
      "'!$" +
      col +
      '$' +
      firstDataRow +
      ':$' +
      col +
      '$' +
      (firstDataRow + points.length - 1);
    const cache = points
      .map((point, i) => {
        const value = kind === 'str' ? point.label : point.value;
        return value == null ? '' : `<c:pt idx="${i}"><c:v>${escapeXml(String(value))}</c:v></c:pt>`;
      })
      .join('');
    const fmt = kind === 'num' ? '<c:formatCode>' + (pie ? '0.00%' : '#,##0.00') + '</c:formatCode>' : '';
    return `<c:${kind}Ref><c:f>${range}</c:f><c:${kind}Cache>${fmt}<c:ptCount val="${points.length}"/>${cache}</c:${kind}Cache></c:${kind}Ref>`;
  }
  const title = pie ? 'Günlük Buybox payı' : 'Buybox fiyatı (TL)';
  const palette = ['248F85', 'E5A246', '42699A', '9B79BA', 'E07E73', '64B4D0'];
  const style = pie
    ? points
        .slice(0, palette.length)
        .map(
          (_, i) =>
            `<c:dPt><c:idx val="${i}"/><c:spPr><a:solidFill><a:srgbClr val="${palette[i]}"/></a:solidFill></c:spPr></c:dPt>`,
        )
        .join('')
    : '<c:spPr><a:ln w="28575"><a:solidFill><a:srgbClr val="117E79"/></a:solidFill></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/></c:marker>';
  const min = d.min === null ? '' : '<c:min val="' + Math.floor(d.min * 0.97) + '"/>';
  const axes = pie
    ? ''
    : `<c:catAx><c:axId val="1"/><c:scaling/><c:axPos val="b"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling>${min}</c:scaling><c:axPos val="l"/><c:majorGridlines/><c:numFmt formatCode="#,##0.00" sourceLinked="0"/><c:crossAx val="1"/></c:valAx>`;
  return `<c:chartSpace xmlns:c="${draw}chart" xmlns:a="${draw}main"><c:chart>
 <c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1200" b="1"/><a:t>${title}</a:t></a:r></a:p></c:rich></c:tx></c:title>
 <c:plotArea><c:layout/><c:${type}>${pie ? '<c:varyColors val="1"/>' : '<c:grouping val="standard"/>'}
 <c:ser><c:idx val="0"/><c:order val="0"/>${style}<c:cat>${data(pie ? 'H' : 'A', 'str')}</c:cat><c:val>${data(pie ? 'I' : 'B', 'num')}</c:val></c:ser>
 ${pie ? '<c:dLbls><c:numFmt formatCode="0.0%" sourceLinked="0"/><c:dLblPos val="outEnd"/><c:showVal val="0"/><c:showPercent val="1"/></c:dLbls>' : '<c:smooth val="0"/><c:axId val="1"/><c:axId val="2"/>'}
 </c:${type}>${axes}</c:plotArea>${pie ? '<c:legend><c:legendPos val="r"/></c:legend>' : ''}
 <c:plotVisOnly val="0"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}
function anchor(i: number, d: Daily) {
  const row = firstDataRow + Math.max(1, d.moves.length, shares(d).length);
  const pos = (c: number, r: number) =>
    `<xdr:col>${c}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${r}</xdr:row><xdr:rowOff>0</xdr:rowOff>`;
  return `<xdr:twoCellAnchor><xdr:from>${pos(i ? 0 : 5, row)}</xdr:from><xdr:to>${pos(i ? 5 : 9, row + 15)}</xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Grafik ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${draw}chart"><c:chart xmlns:c="${draw}chart" xmlns:r="${rel}" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
}
const navy = 'FF17324C',
  teal = 'FF0C716B',
  ink = 'FF1E3850';
const money = '#,##0.00 "TL"',
  pct = '0.00%';
const fill = (argb: string) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } }) as const;
function heading(cell: Cell, bg: string, size: number, align: 'left' | 'right' | 'center' = 'left') {
  cell.fill = fill(bg);
  cell.font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFFFF' }, size };
  cell.alignment = {
    vertical: 'middle',
    horizontal: align,
    wrapText: true,
    indent: align === 'center' ? 0 : 1,
  };
}
function body(row: Row, widths: number[], highlight: number[], center: number[], skip: number[] = []) {
  let height = 28;
  widths.forEach((w, i) => {
    if (skip.includes(i + 1)) return;
    const cell = row.getCell(i + 1);
    const focus = highlight.includes(i + 1);
    const isNumber = typeof cell.value === 'number';
    const centered = center.includes(i + 1);
    const linked = cell.isHyperlink;
    cell.font = {
      name: 'Calibri',
      size: 10,
      bold: focus || linked,
      underline: linked,
      color: { argb: linked ? 'FF185A9A' : focus ? teal : ink },
    };
    cell.fill = fill(
      focus ? (row.number % 2 ? 'FFE4F5F1' : 'FFD9EFEB') : row.number % 2 ? 'FFF6F9FC' : 'FFEDF3F8',
    );
    cell.alignment = {
      vertical: 'middle',
      horizontal: centered ? 'center' : isNumber ? 'right' : 'left',
      indent: centered ? 0 : 1,
      wrapText: !isNumber,
    };
    if (!isNumber) height = Math.max(height, Math.ceil((cell.text.length / (w - 4)) * 1.2) * 15 + 10);
  });
  row.height = Math.min(409, height);
}
export async function workbook(days: Daily[]) {
  const Excel = (await import('exceljs')).default;
  const zipLib = (await import('jszip')).default;
  const book = new Excel.Workbook();
  function page(name: string, headers: string[], widths: number[], center: number[], accentFrom = Infinity) {
    const s = book.addWorksheet(name, {
      views: [{ state: 'frozen', ySplit: firstDataRow - 1, showGridLines: false, zoomScale: 85 }],
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    s.getRow(1).height = 42;
    const headersRow = s.getRow(2);
    headersRow.height = 27;
    headersRow.values = headers.map((label) => label || null);
    widths.forEach((w, i) => {
      s.getColumn(i + 1).width = w;
      if (headers[i])
        heading(
          headersRow.getCell(i + 1),
          i + 1 >= accentFrom ? teal : 'FF31516D',
          10,
          center.includes(i + 1) ? 'center' : 'left',
        );
    });
    return s;
  }
  const dates = [...new Set(days.map((d) => d.date))].sort();
  const multi = dates.length > 1;
  const widths = [36, 18, 20, 21, 17, 18, 17, 21, 36, ...(multi ? [16] : [])];
  const main = page(
    'Özet',
    [
      'Ürün',
      'Pazaryeri',
      'Ürün kodu',
      'Lider satıcı',
      'Günlük pay',
      'Baskın fiyat',
      'Fiyatın payı',
      'En düşük fiyat',
      'Ticari unvan',
      ...(multi ? ['Gün'] : []),
    ],
    widths,
    [5, 6, 7, 8],
  );
  main.mergeCells('A1:F1');
  main.getCell('A1').value = 'Buybox Raporu';
  heading(main.getCell('A1'), navy, 16);
  main.mergeCells(1, 7, 1, widths.length);
  main.getCell('G1').value = dates.length
    ? dateLabel(dates[0]!) + (multi ? '  –  ' + dateLabel(dates.at(-1)!) : '')
    : '';
  heading(main.getCell('G1'), navy, 12, 'right');
  if (days.length)
    main.autoFilter = { from: { row: 2, column: 1 }, to: { row: days.length + 2, column: widths.length } };
  days.forEach((d, index) => {
    const c = d.card,
      l = d.sellers[0],
      key = sheetName(index + 1, d);
    const market = marketLabel(c.market);
    const r = main.addRow([
      { text: c.name, hyperlink: "#'" + key + "'!A1" },
      market,
      c.ref,
      l?.name ?? '—',
      l?.share,
      l?.price,
      l?.priceShare,
      d.min,
      l?.identity ?? '—',
      ...(multi ? [dateLabel(d.date)] : []),
    ]);
    body(r, widths, [5], [8]);
    for (const j of [5, 6, 7, 8]) r.getCell(j).numFmt = j % 2 ? pct : money;
    const detailWidths = [14, 19, 15, 16, 26, 43, 3, 28, 21];
    const s = page(
      key,
      ['Saat', 'Buybox fiyatı', 'Süre', 'Günlük pay', 'Satıcı', 'Ticari unvan', '', 'Satıcı payları', 'Oran'],
      detailWidths,
      [2, 3, 4, 9],
      8,
    );
    s.getCell('A1').value = { text: '← Özet', hyperlink: "#'Özet'!A" + r.number };
    heading(s.getCell('A1'), teal, 11, 'center');
    s.mergeCells('B1:E1');
    s.getCell('B1').value = c.name;
    heading(s.getCell('B1'), navy, 13);
    s.getRow(1).height = Math.min(409, Math.max(42, Math.ceil(c.name.length / 54) * 17 + 10));
    s.getCell('F1').value = market + '   ·   ' + dateLabel(d.date);
    heading(s.getCell('F1'), navy, 11);
    s.getCell('H1').value = 'Barkod  ' + (c.barcode ?? '—');
    heading(s.getCell('H1'), navy, 10);
    s.getCell('I1').value = c.psf ?? 'PSF  —';
    s.getCell('I1').numFmt = '"PSF  "' + money;
    heading(s.getCell('I1'), navy, 10, 'right');
    const split = shares(d);
    for (let i = 0; i < Math.max(1, d.moves.length, split.length); i++) {
      const m = d.moves[i],
        v = split[i];
      const row = s.getRow(firstDataRow + i);
      if (m) {
        row.values = [
          hour(m.at),
          m.price,
          m.duration / dayMs,
          m.duration / dayMs,
          m.name ?? m.seller ?? 'Teklif yok',
          m.identity ?? '—',
        ];
        row.getCell(2).numFmt = money;
        row.getCell(3).numFmt = '[h]:mm:ss';
        row.getCell(4).numFmt = pct;
      } else if (!d.moves.length && i === 0) row.getCell(5).value = 'Veri yok';
      if (v) {
        row.getCell(8).value = v.name;
        row.getCell(9).value = v.share;
        row.getCell(9).numFmt = pct;
      }
      body(row, detailWidths, [2, 9], [4], [7, ...(!v ? [8, 9] : []), ...(!m ? [1, 2, 3, 4, 6] : [])]);
    }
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
    const charts = d.moves.some((m) => m.price !== null) ? [0, 1] : [0];
    add(
      'drawings/drawing' + i + '.xml',
      '',
      `<xdr:wsDr xmlns:xdr="${draw}spreadsheetDrawing" xmlns:a="${draw}main">${charts.map((k) => anchor(k, d)).join('')}</xdr:wsDr>`,
    );
    zip.file(
      'xl/drawings/_rels/drawing' + i + '.xml.rels',
      refs(charts.map((k) => '../charts/c' + i + '_' + k + '.xml')),
    );
    for (const k of charts)
      add('charts/c' + i + '_' + k + '.xml', 'ml.chart', chart(sheetName(i, d), k === 0, d));
  }
  zip.file('[Content_Types].xml', types);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
