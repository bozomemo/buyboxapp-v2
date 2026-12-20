import { Fragment } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { usePagedRows, useColumnPrefs, ResizableTh } from '@/components/table';
import { NativeTable } from './native-table';
import { compareFilter, foldSearch, textMatches } from './filters';

afterEach(() => {
  cleanup();
  localStorage.clear();
});
const rows = [
  ['Ankara', 45],
  ['Bursa', 12],
  ['Iğdır', 5],
  ['İzmir', 67],
] as const;
function Demo() {
  const page = usePagedRows(rows, { pageSize: 2 });
  return (
    <>
      <NativeTable
        gridId="local"
        name="Bölge"
        pagination={page}
        pageSelection={(keys) => <input type="checkbox" aria-label={keys.join(',')} />}
      >
        <thead>
          <tr>
            <th />
            <th>İl</th>
            <th data-kind="number">Adet</th>
          </tr>
        </thead>
        <tbody>
          {page.allRows.map(([name, n]) => (
            <Fragment key={name}>
              <tr key={name}>
                <td />
                <td>{name}</td>
                <td data-value={n}>{n}</td>
              </tr>
              {name === 'Iğdır' && (
                <tr key="detail">
                  <td colSpan={3}>Ayrıntılar</td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </NativeTable>
      <output>
        {page.page + 1}/{page.totalPages} · {page.total}
      </output>
      <button onClick={() => page.setPage(1)}>İleri</button>
    </>
  );
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
function filter(label: string, value: string) {
  click(label + ' filtresi');
  const editor = within(screen.getByRole('dialog'));
  const input = editor.getByLabelText(label + ' filtre değeri');
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter' });
}
it('sorts all local rows before paging and keeps disclosure rows and page selection together', () => {
  render(<Demo />);
  expect(screen.getByLabelText('Ankara,Bursa')).toBeTruthy();
  click('Adet sırala');
  expect(screen.getByLabelText('Iğdır,Bursa')).toBeTruthy();
  expect(screen.getByText('Ayrıntılar')).toBeTruthy();
  click('İleri');
  expect(screen.queryByText('Ayrıntılar')).toBeNull();
  filter('İl', '  IGDIR  ');
  expect(screen.getByText('1/1 · 1')).toBeTruthy();
  expect(screen.getByLabelText('Iğdır')).toBeTruthy();
  expect(screen.getByText('Ayrıntılar')).toBeTruthy();
  click('Temizle');
  expect(screen.getByText('1/2 · 4')).toBeTruthy();
  filter('Adet', '67');
  expect(screen.getByText('İzmir')).toBeTruthy();
  expect(screen.queryByText('Ankara')).toBeNull();
});
it('keeps server paging and sort controls in charge and avoids form submissions', () => {
  const sorted = vi.fn(),
    submit = vi.fn();
  render(
    <form onSubmit={submit}>
      <NativeTable gridId="server" external aria-label="Kayıtlar">
        <thead>
          <tr>
            <th>
              <button type="button" onClick={sorted}>
                Durum
              </button>
            </th>
            <th>Puan</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Hazır</td>
            <td>5</td>
          </tr>
        </tbody>
      </NativeTable>
    </form>,
  );
  click('Durum');
  click('Kolonlar');
  expect(sorted).toHaveBeenCalledOnce();
  expect(submit).not.toHaveBeenCalled();
  expect(screen.getByRole('table', { name: 'Kayıtlar' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Puan sırala' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Filtreler' })).toBeNull();
});
it('restores previous visibility and aligns cells after a partial span', () => {
  localStorage.setItem('brand.audit.columns.span', JSON.stringify([{ colId: 'Üst', hide: true }]));
  render(
    <NativeTable gridId="span">
      <thead>
        <tr>
          <th>Alt</th>
          <th>Üst</th>
          <th>Son</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td colSpan={2}>Hesaplanmadı</td>
          <td>Bugün</td>
        </tr>
      </tbody>
    </NativeTable>,
  );
  expect(screen.getAllByRole('columnheader')).toHaveLength(2);
  expect(screen.getByText('Bugün').getAttribute('data-id')).toBe('Son');
  expect(screen.getByText('Hesaplanmadı').closest('td')?.colSpan).toBe(1);
});
const defs = [
  { id: 'a', label: 'Şehir' },
  { id: 'b', label: 'Sıra', hiddenByDefault: true },
] as const;
function Managed() {
  const prefs = useColumnPrefs('existing', defs);
  const visible = prefs.order.filter(prefs.isVisible);
  return (
    <NativeTable gridId="managed">
      <thead>
        <tr>
          {visible.map((id) => (
            <ResizableTh key={id} id={id} prefs={prefs}>
              {defs.find((d) => d.id === id)!.label}
            </ResizableTh>
          ))}
          <th>İşlemler</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          {visible.map((id) => (
            <td key={id}>{id}</td>
          ))}
          <td>Güncelle</td>
        </tr>
      </tbody>
    </NativeTable>
  );
}
it('reflects side panel changes in the existing column preferences', () => {
  render(<Managed />);
  click('Kolonlar');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Sıra' }));
  expect(screen.getByText('b')).toBeTruthy();
  expect(screen.getByText('Güncelle')).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: 'İşlemler' }));
  expect(screen.queryByText('Güncelle')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Şehir' }));
  expect(screen.queryByText('a')).toBeNull();
  expect(JSON.parse(localStorage.getItem('existing')!).hidden).toEqual(['a']);
});
it('treats every Turkish spelling in either direction identically for all six text filters', () => {
  for (const group of ['iİıI', 'uUüÜ', 'oOöÖ', 'cCçÇ', 'gGğĞ', 'sSşŞ']) {
    for (const char of group) {
      for (const variant of group) {
        const filter = `  ${variant}  `;
        for (const type of ['contains', 'equals', 'startsWith', 'endsWith'] as const) {
          expect(textMatches([char], { type, filter })).toBe(true);
        }
        for (const type of ['notContains', 'notEqual'] as const) {
          expect(textMatches([char], { type, filter })).toBe(false);
        }
      }
    }
  }
});

it('normalizes Turkish search and evaluates dates on Istanbul calendar days', () => {
  expect(foldSearch('  Iıiİ ŞÜĞÖÇ   ')).toBe('iiii sugoc');
  expect(
    compareFilter(Date.parse('2026-12-12T22:00:00Z'), { type: 'equals', filter: '2026-12-13' }, 'date'),
  ).toBe(true);
});

it('exports rows with missing profit and the selected role, excluding commands and detail rows', async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  try {
    render(
      <NativeTable gridId="export">
        <thead>
          <tr>
            <th>Ad</th>
            <th>Komisyon</th>
            <th>Kâr</th>
            <th>Rol</th>
            <th data-kind="none">Değiştir</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Ürün</td>
            <td colSpan={2}>Eksik</td>
            <td>
              <select aria-label="Rol seçimi" defaultValue="b">
                <option value="a">Bir</option>
                <option value="b">İki</option>
              </select>
            </td>
            <td>Komut</td>
          </tr>
          <tr>
            <td colSpan={5}>Açıklama</td>
          </tr>
        </tbody>
      </NativeTable>,
    );
    click('Sayfayı kopyala');
    expect(writeText).toHaveBeenCalledWith('Ad\tKomisyon\tKâr\tRol\r\nÜrün\tEksik\t\tİki');
  } finally {
    vi.unstubAllGlobals();
  }
});
it('uses the visible verdict for search, sorts by elapsed time and keeps commands out of filters', () => {
  render(
    <NativeTable gridId="test-filters">
      <thead>
        <tr>
          <th>Durum</th>
          <th>Süre</th>
          <th data-kind="none">Değiştir</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td data-value="Tanımsız">
            <span aria-label="Gösterge" />
          </td>
          <td data-sort-value={61000}>1 dk</td>
          <td>Atama</td>
        </tr>
        <tr>
          <td data-value="Yetkili">
            <span aria-label="Gösterge" />
          </td>
          <td data-sort-value={3000}>3 sn</td>
          <td>Atama</td>
        </tr>
      </tbody>
    </NativeTable>,
  );
  expect(screen.queryByLabelText('Değiştir filtresi')).toBeNull();
  click('Süre sırala');
  expect(screen.getAllByRole('row')[1]?.textContent).toContain('3 sn');
  filter('Durum', '  TANIMSIZ ');
  expect(screen.getByText('1 dk')).toBeTruthy();
  expect(screen.queryByText('3 sn')).toBeNull();
});
it('keeps row checkboxes in a dedicated column when there is no select-all command', () => {
  render(
    <NativeTable gridId="selection" external>
      <thead>
        <tr>
          <th aria-label="Seçim" />
          <th>Kart</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <input type="checkbox" aria-label="Kartı seç" />
          </td>
          <td>Kedi maması</td>
        </tr>
      </tbody>
    </NativeTable>,
  );
  expect(screen.queryByLabelText('Seçim menüsü')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Kartı seç' }));
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
});
