import type { Worksheet, Cell } from 'exceljs';
import { queryListings } from '@/app/brand/listings/query-listings';
import { comparator, readSort, columnIds, type Id } from '@/app/brand/listings/columns';
import { listingTable } from '@/app/brand/listings/listing-export';
import type { ListingRow } from '@/app/brand/listings/listings-data';

const formats = {
  money: '#,##0.00" ₺";-#,##0.00" ₺";0.00" ₺"',
  percent: '0.00%;-0.00%;0.00%',
  quantity: '#,##0',
  text: '@',
};
function fill(cell: Cell, argb: string) {
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}
function populate(sheet: Worksheet, rows: ListingRow[], ids: Id[]) {
  const { columns, values } = listingTable(rows, ids);
  sheet.views = [
    {
      state: 'frozen',
      xSplit: ids.includes('name') && ids[0] === 'name' ? 2 : 0,
      ySplit: 1,
      showGridLines: false,
    },
  ];
  const heading = sheet.addRow(columns.map((c) => c.label));
  heading.height = 43;
  heading.eachCell((cell, i) => {
    const c = columns[i - 1]!;
    sheet.getColumn(i).width = /Ürün adı|Stok ürünü/.test(c.label) ? 44 : c.format ? 22 : 28;
    fill(cell, c.market === 'Hepsiburada' ? 'FF934616' : c.market ? 'FF10695F' : 'FF1C3555');
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle', wrapText: true, indent: 1 };
  });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: values.length + 1, column: columns.length } };
  for (const line of values) {
    const row = sheet.addRow(line);
    row.height = 34;
    row.eachCell({ includeEmpty: true }, (cell, i) => {
      const field = columns[i - 1]!;
      const n = typeof cell.value === 'number' ? cell.value : null;
      const signed = field.signed && n != null && n !== 0;
      const shade = signed && n !== null ? (n < 0 ? 'FFB42318' : 'FF067647') : 'FF243954';
      cell.font = {
        name: 'Calibri',
        size: 11,
        bold: !!signed || field.label === 'Ürün adı',
        color: { argb: shade },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: n == null ? 'left' : 'right',
        indent: 1,
        wrapText: n == null,
      };
      cell.numFmt = n == null ? '@' : formats[field.format ?? 'text'];
      if (row.number % 2) fill(cell, 'FFF2F6FA');
    });
  }
}
export async function listingWorkbook(rows: ListingRow[], ids: Id[]) {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  populate(book.addWorksheet('İlanlar'), rows, ids);
  return new Uint8Array(await book.xlsx.writeBuffer());
}
export async function downloadListings(params: URLSearchParams, limit: number) {
  const ids = [...new Set((params.get('columns') ?? '').split(','))].filter(
    (id): id is Id => columnIds.some((key) => key === id) && id !== 'image' && id !== 'actions',
  );
  if (!ids.length) return Response.json({ error: 'Önce aktarılacak sütunları seçin.' }, { status: 400 });
  const sort = readSort(params.get('sort') ?? undefined);
  const { rows, total, range } = await queryListings(
    {
      q: params.get('q') ?? undefined,
      filters: params.get('filters') ?? undefined,
      from: params.get('from') ?? undefined,
      to: params.get('to') ?? undefined,
    },
    30,
    sort ? comparator(sort) : undefined,
    limit,
  );
  if (total > limit)
    return Response.json(
      { error: 'Excel için filtrelerle sonuçları ' + limit + ' ürüne indirin.' },
      { status: 413 },
    );
  if (!rows.length) return Response.json({ error: 'Filtrelere uygun ürün bulunamadı.' }, { status: 404 });
  return new Response(await listingWorkbook(rows, ids), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="ilanlar-' + range.to + '.xlsx"',
      'Cache-Control': 'private, no-store',
    },
  });
}
