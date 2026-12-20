'use client';
import { NativeTable } from '@/components/native-table/native-table';

import { Help } from '@/components/field-help';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type ColumnDef,
  ColumnMenu,
  Pagination,
  resizableTableStyle,
  ResizableTh,
  STICKY_HEAD,
  TableFrame,
  usePagedRows,
  useColumnPrefs,
} from '@/components/table';
import { Download, Search } from '@/components/icon';
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Section,
  Select,
  TextInput,
  TONE_TEXT,
  type Tone,
} from '@/components/ui';
import { downloadCsv } from '@/lib/csv';
import { formatDateTime } from '@/lib/format';
import { LEVEL_LABELS } from '@/lib/labels';

/**
 * `/events` — the raw technical log behind the job queue and the marketplace integrations (doc 06
 * §8). This is a **diagnostic screen, not the operator's main working screen**: nobody comes here
 * to decide anything, they come here to answer "what exactly happened, and when" after a triage
 * question was raised somewhere else (`/jobs`, an alert, a listing's price history). Doc 15 §4.6
 * (Tier C — consistency pass, not a redesign): the hierarchy here is already right for a log
 * viewer, so this pass applies §3's shared contract without changing what the screen is for.
 */

interface EventRow {
  id: string;
  at: number;
  level: 'debug' | 'info' | 'warn' | 'error';
  marketplaceCode: string | null;
  listingId: string | null;
  jobRunId: string | null;
  code: string;
  message: string;
  context: string | null;
}

interface ListingOption {
  id: string;
  productName: string;
  baseStockCode: string | null;
}

/** Tone per log level. `debug`/`info` carry no verdict (neutral); `warn`/`error` do. */
const LEVEL_TONE: Record<EventRow['level'], Tone> = {
  debug: 'neutral',
  info: 'neutral',
  warn: 'warn',
  error: 'danger',
};

type EventColumnId = 'at' | 'level' | 'marketplaceCode' | 'code' | 'message' | 'links';

const EVENT_COLUMNS: ColumnDef<EventColumnId>[] = [
  { id: 'at', label: 'Zaman', defaultWidth: 150 },
  { id: 'level', label: 'Seviye', defaultWidth: 90 },
  { id: 'marketplaceCode', label: 'Pazaryeri', defaultWidth: 110 },
  { id: 'code', label: 'Kod', defaultWidth: 220 },
  { id: 'message', label: 'Mesaj', defaultWidth: 320 },
  { id: 'links', label: 'Bağlantılar', defaultWidth: 90 },
];

export function EventsClient() {
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [minLevel, setMinLevel] = useState('');
  const [marketplaceCode, setMarketplaceCode] = useState('');
  const [code, setCode] = useState('');
  const [sinceMs, setSinceMs] = useState('');
  const [untilMs, setUntilMs] = useState('');
  const [listingQuery, setListingQuery] = useState('');
  const [listingOptions, setListingOptions] = useState<ListingOption[]>([]);
  const [selectedListing, setSelectedListing] = useState<ListingOption | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverLimit, setServerLimit] = useState<number | null>(null);
  const paged = usePagedRows(events ?? EMPTY_EVENTS, {
    resetKey: [minLevel, marketplaceCode, code, sinceMs, untilMs, selectedListing?.id].join('|'),
  });
  // Called unconditionally, ahead of the loading/error early returns below — same reason as
  // `paged` above.
  const eventColumns = useColumnPrefs('events-columns-v1', EVENT_COLUMNS);
  const visibleEventColumns = useMemo(
    () => EVENT_COLUMNS.filter((d) => eventColumns.isVisible(d.id)),
    [eventColumns],
  );

  const filtersActive = Boolean(minLevel || marketplaceCode || code || sinceMs || untilMs || selectedListing);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (minLevel) params.set('minLevel', minLevel);
    if (marketplaceCode) params.set('marketplaceCode', marketplaceCode);
    if (code) params.set('code', code);
    if (sinceMs) params.set('sinceMs', String(new Date(sinceMs).getTime()));
    if (untilMs) params.set('untilMs', String(new Date(untilMs).getTime()));
    if (selectedListing) params.set('listingId', selectedListing.id);
    fetch(`/api/events?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Olay günlüğü yüklenemedi.'))))
      .then((data: { events: EventRow[]; limit: number }) => {
        setEvents(data.events);
        setServerLimit(data.limit);
      })
      .catch((e: Error) => setError(e.message ?? String(e)))
      .finally(() => setLoading(false));
  }, [minLevel, marketplaceCode, code, sinceMs, untilMs, selectedListing]);

  useEffect(load, [load]);

  useEffect(() => {
    const term = listingQuery.trim();
    if (!term) {
      setListingOptions([]);
      return;
    }
    const handle = setTimeout(() => {
      // The autocomplete's own fetch, not the screen's primary load — a failure here just means
      // no suggestions show, so it is left un-alarmed rather than routed through the retry banner
      // that a failed primary load gets (doc 15 §3.2 governs the primary load, not every request).
      fetch(`/api/competitors/listings?text=${encodeURIComponent(term)}`)
        // An error response carries no `rows`; treating it as "no suggestions" keeps an
        // `undefined` out of state, where the dropdown's `.length` would crash the whole screen.
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { rows?: ListingOption[] } | null) =>
          setListingOptions(Array.isArray(data?.rows) ? data.rows : []),
        )
        .catch(() => setListingOptions([]));
    }, 250);
    return () => clearTimeout(handle);
  }, [listingQuery]);

  // Six-states contract (doc 15 §3.2): loading and error never share a line, and a failed primary
  // load is retryable rather than a dead end.
  if (error && events === null) {
    return <ErrorState message={error} onRetry={load} />;
  }
  if (events === null) {
    return <LoadingState message="Olay günlüğü yükleniyor…" skeletonRows={4} />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Olaylar"
        breadcrumb={[{ label: 'Sistem' }, { label: 'Olaylar' }]}
        help="Bir işlemin ne zaman ve neden hata verdiğini araştırın. Genel çalışma durumuna İşler ekranından ulaşabilirsiniz."
      />

      {error && (
        <p role="alert" className={`text-sm ${TONE_TEXT.danger}`}>
          Liste yenilenemedi: {error} Aşağıdaki sonuçlar önceki filtreye ait olabilir.
        </p>
      )}

      <Section id="events-filter-heading" title="Filtrele" card>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1 text-xs text-(--color-muted)">
            <span><label htmlFor="event-level">Önem düzeyi</label><Help label="Önem düzeyi" text="Seçtiğiniz düzey ve daha önemli kayıtlar gösterilir. Uyarıları seçerseniz hatalar da listelenir." /></span>
            <Select id="event-level"
              value={minLevel}
              onChange={(e) => setMinLevel(e.target.value)}
              options={[
                { value: '', label: 'Tümü' },
                { value: 'debug', label: 'Ayrıntılı kayıtlar ve üzeri' },
                { value: 'info', label: 'Bilgi ve üzeri' },
                { value: 'warn', label: 'Uyarı ve üzeri' },
                { value: 'error', label: 'Yalnızca hata' },
              ]}
            />
          </div>
          <label className="flex flex-col gap-1 text-xs text-(--color-muted)">
            Pazaryeri
            <Select
              value={marketplaceCode}
              onChange={(e) => setMarketplaceCode(e.target.value)}
              options={[
                { value: '', label: 'Tümü' },
                { value: 'trendyol', label: 'Trendyol' },
                { value: 'hepsiburada', label: 'Hepsiburada' },
              ]}
            />
          </label>
          <div className="flex flex-col gap-1 text-xs text-(--color-muted)">
            <span><label htmlFor="event-code">Olay kodu</label><Help label="Olay kodu" text="Belirli bir olay türünü bulmak için kodu veya kodun bir bölümünü yazın. Örneğin Failed." /></span>
            <TextInput id="event-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="ör. Failed, Halted"
            />
          </div>
          <label className="relative flex flex-col gap-1 text-xs text-(--color-muted)">
            İlan
            <TextInput
              icon={Search}
              value={selectedListing ? selectedListing.productName : listingQuery}
              onChange={(e) => {
                setSelectedListing(null);
                setListingQuery(e.target.value);
              }}
              placeholder="ürün adı ara…"
            />
            {listingOptions.length > 0 && !selectedListing && (
              <ul className="absolute z-10 mt-1 max-h-48 w-64 overflow-auto rounded border border-(--color-border) bg-(--color-surface) shadow">
                {listingOptions.map((o) => (
                  <li key={o.id}>
                    {/* kit-exempt: combobox option in the listing lookup's result list */}
                    <button
                      type="button"
                      className="block w-full px-2 py-1 text-left text-sm hover:bg-(--color-hover)"
                      onClick={() => {
                        setSelectedListing(o);
                        setListingOptions([]);
                      }}
                    >
                      {o.productName} {o.baseStockCode ? `(${o.baseStockCode})` : ''}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </label>
          <label className="flex flex-col gap-1 text-xs text-(--color-muted)">
            Başlangıç
            <TextInput
              type="datetime-local"
              value={sinceMs}
              onChange={(e) => setSinceMs(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-(--color-muted)">
            Bitiş
            <TextInput
              type="datetime-local"
              value={untilMs}
              onChange={(e) => setUntilMs(e.target.value)}
            />
          </label>
        </div>
        {/* A control mid-request says so (doc 15 §3.2 "Busy") — the filters above stay usable and
            the previous rows stay on screen while a filter change reloads. */}
        {loading && (
          <p aria-live="polite" className="mt-2 text-xs text-(--color-muted)">
            Yükleniyor…
          </p>
        )}
      </Section>

      <Section
        id="events-list-heading"
        title={`Olaylar (${events.length})`}
        action={
          events.length > 0 && (
            <div className="flex items-center gap-2">
              <ColumnMenu defs={EVENT_COLUMNS} prefs={eventColumns} />
              <Button
                variant="secondary"
                size="sm"
                icon={Download}
                type="button"
                onClick={() =>
                  downloadCsv(
                    'olay-gunlugu.csv',
                    events.map((e) => ({
                      Zaman: formatDateTime(e.at),
                      Seviye: LEVEL_LABELS[e.level] ?? e.level,
                      Pazaryeri: e.marketplaceCode ?? '',
                      Kod: e.code,
                      Mesaj: e.message,
                    })),
                  )
                }
              >
                Excel&apos;e Aktar
              </Button>
            </div>
          )
        }
      >
        {events.length === 0 ? (
          <EmptyState
            message={filtersActive ? 'Bu filtreye uyan olay yok.' : 'Henüz olay kaydı yok.'}
            reason={
              filtersActive
                ? 'Filtreleri gevşetin ya da tarih aralığını genişletin.'
                : 'Arka plan işleri ve pazaryeri entegrasyonları çalıştıkça burada birikir.'
            }
          />
        ) : (
          <>
            <TableFrame>
              <NativeTable gridId="events-client-table-1" className="w-full text-sm" style={resizableTableStyle(EVENT_COLUMNS, eventColumns)} pagination={paged}>
                <thead className={`${STICKY_HEAD} text-left text-xs uppercase text-(--color-muted)`}>
                  <tr>
                    {visibleEventColumns.map((d) => (
                      <ResizableTh key={d.id} id={d.id} prefs={eventColumns} data-kind={d.id === 'at' ? 'date' : undefined} className="px-3 py-2">
                        {d.label}
                      </ResizableTh>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-(--color-border)">
                  {paged.allRows.map((e) => (
                    <tr key={e.id}>
                      {visibleEventColumns.map((d) => {
                        if (d.id === 'at') {
                          // Absolute, deliberately (doc 15 §3.3's own carve-out): a log line's
                          // own timestamp is the point, not how long ago it was.
                          return (
                            <td key={d.id} className="whitespace-nowrap px-3 py-2 text-(--color-muted)" data-value={e.at}>
                              {formatDateTime(e.at)}
                            </td>
                          );
                        }
                        if (d.id === 'level') {
                          return (
                            <td
                              key={d.id}
                              className={`px-3 py-2 font-medium ${TONE_TEXT[LEVEL_TONE[e.level]]}`}
                            >
                              {LEVEL_LABELS[e.level] ?? e.level}
                            </td>
                          );
                        }
                        if (d.id === 'marketplaceCode') {
                          return (
                            <td key={d.id} className="px-3 py-2 text-(--color-muted)">
                              {e.marketplaceCode ?? '—'}
                            </td>
                          );
                        }
                        if (d.id === 'code') {
                          return (
                            <td key={d.id} className="px-3 py-2 font-mono text-xs">
                              {e.code}
                            </td>
                          );
                        }
                        if (d.id === 'message') {
                          return (
                            <td key={d.id} className="px-3 py-2" data-value={e.message}>
                              {e.message.length > 150 ? (
                                <details className="group peer">
                                  <summary className="cursor-pointer text-(--color-link) text-xs">
                                    <span className="group-open:hidden">Mesajı genişlet</span>
                                    <span className="hidden group-open:inline">Mesajı daralt</span>
                                  </summary>
                                </details>
                              ) : null}
                              <div data-export-text="" className="peer-[:not([open])]:line-clamp-3">{e.message}</div>
                            </td>
                          );
                        }
                        return (
                          <td key={d.id} className="px-3 py-2 text-xs">
                            {e.listingId && (
                              <Link
                                href={`/listings/${e.listingId}`}
                                className="text-(--color-accent) underline"
                              >
                                İlan
                              </Link>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </NativeTable>
            </TableFrame>

            <Pagination state={paged} label="kayıt">
              {/* The server sends the newest N; without this the pager would present a truncated
                  result as the whole of it. */}
              {serverLimit !== null && events.length >= serverLimit && (
                <> — en yeni {serverLimit} kayıt gösteriliyor, daha eskisi için aralığı daraltın</>
              )}
            </Pagination>
          </>
        )}
      </Section>
    </div>
  );
}

/** Stable identity for "nothing has arrived yet", so `usePagedRows` never sees a fresh array. */
const EMPTY_EVENTS: EventRow[] = [];
