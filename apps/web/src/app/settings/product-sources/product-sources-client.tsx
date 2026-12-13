'use client';
import { NativeTable } from '@/components/native-table/native-table';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, ErrorState, Field, LoadingState, Section, Select, StatusBanner, TextInput } from '@/components/ui';
import { EXCEL_COLUMN_LABELS } from '@/lib/labels';
import { PermissionFieldset } from '@/lib/permissions';

/** Settings > Product Sources (doc 15 §6, Phase 5). Consistency pass only. */

type SourceCode = 'manual' | 'excel' | 'marketplaceListing';

interface PreviewRow {
  baseStockCode: string;
  name: string;
  unitCost: string;
  unitStock: number;
}

export function ProductSourcesClient() {
  const [source, setSource] = useState<SourceCode>('manual');
  const [configured, setConfigured] = useState(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mapping, setMapping] = useState({
    baseStockCode: 'KODU',
    name: 'ADI',
    unitCost: 'Standart_Maliyet',
    unitStock: 'TOPLAM MIKTAR',
  });
  const [preview, setPreview] = useState<{ ok: boolean; rows?: PreviewRow[]; error?: string } | undefined>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState<'preview' | 'save' | undefined>();
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    setLoadError(null);
    fetch('/api/product-source/config')
      .then((r) =>
        r.ok ? r.json() : Promise.reject(new Error(`Ürün kaynağı ayarları yüklenemedi (HTTP ${r.status}).`)),
      )
      .then((data: { configured: boolean; sourceCode?: SourceCode }) => {
        setConfigured(data.configured);
        if (data.sourceCode) setSource(data.sourceCode);
        setHasLoadedOnce(true);
      })
      .catch((e: unknown) => {
        setLoadError(e instanceof Error ? e.message : String(e));
        setHasLoadedOnce(true);
      });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function fileToBase64(file: File): Promise<string> {
    const buffer = await file.arrayBuffer();
    let binary = '';
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
    return btoa(binary);
  }

  async function testExcel() {
    const file = fileInput.current?.files?.[0];
    if (!file) return;
    setBusy('preview');
    setPreview(undefined);
    try {
      const fileBase64 = await fileToBase64(file);
      const res = await fetch('/api/setup/product-source/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceCode: 'excel', sourceConfig: { fileBase64, columnMapping: mapping } }),
      });
      const data = (await res.json()) as { ok: boolean; rows?: PreviewRow[]; error?: string };
      setPreview(data);
    } finally {
      setBusy(undefined);
    }
  }

  async function save() {
    setBusy('save');
    setSaved(false);
    try {
      let sourceConfig: unknown = {};
      if (source === 'excel') {
        const file = fileInput.current?.files?.[0];
        if (!file) {
          setBusy(undefined);
          return;
        }
        sourceConfig = { fileBase64: await fileToBase64(file), columnMapping: mapping };
      }
      const res = await fetch('/api/setup/product-source/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceCode: source, sourceConfig }),
      });
      setSaved(res.ok);
      setConfigured(res.ok);
    } finally {
      setBusy(undefined);
    }
  }

  if (!hasLoadedOnce) {
    return <LoadingState message="Ürün kaynağı ayarları yükleniyor…" skeletonRows={2} />;
  }

  if (loadError) {
    return <ErrorState message={loadError} onRetry={load} />;
  }

  return (
    <div className="flex max-w-[720px] flex-col gap-4">
      <p className="text-sm text-(--color-muted)">
        {configured ? 'Şu anda yapılandırılmış bir kaynak var.' : 'Henüz bir ürün kaynağı yapılandırılmadı.'}
      </p>
      <PermissionFieldset permission="settings.manage">
      <Section id="product-source-form" title="Ürün Kaynağı" card>
        <div className="flex flex-col gap-4">
          <Field label="Ürün Kaynağı">
            <Select
              value={source}
              onChange={(e) => {
                setSource(e.target.value as SourceCode);
                setPreview(undefined);
                setSaved(false);
              }}
              options={[
                { value: 'manual', label: 'Manuel (Stok ekranından tek tek eklenir)' },
                { value: 'excel', label: 'Excel' },
                { value: 'marketplaceListing', label: 'Pazaryeri listelerinden' },
              ]}
            />
          </Field>

          {source === 'excel' && (
            <div className="flex flex-col gap-3 rounded-lg border border-(--color-border) bg-(--color-bg) p-4">
              <input
                ref={fileInput}
                type="file"
                accept=".xlsx"
                className="text-sm"
                aria-label="Excel dosyası seç"
              />
              <div className="grid grid-cols-2 gap-3">
                {(['baseStockCode', 'name', 'unitCost', 'unitStock'] as const).map((field) => (
                  <Field key={field} label={EXCEL_COLUMN_LABELS[field]}>
                    <TextInput
                      value={mapping[field]}
                      onChange={(e) => setMapping((m) => ({ ...m, [field]: e.target.value }))}
                    />
                  </Field>
                ))}
              </div>
              <Button
                variant="secondary"
                type="button"
                onClick={() => void testExcel()}
                disabled={busy !== undefined}
              >
                {busy === 'preview' ? 'Önizleniyor…' : 'İlk 20 Satırı Önizle'}
              </Button>
              {preview?.ok && preview.rows && (
                <div className="max-h-64 overflow-auto text-xs">
                  <NativeTable gridId="product-sources-client-table-1" className="w-full border-collapse">
                    <thead>
                      <tr className="text-left">
                        <th className="border-b p-1">Stok Kodu</th>
                        <th className="border-b p-1">Ad</th>
                        <th className="border-b p-1">Birim Fiyat</th>
                        <th className="border-b p-1">Stok</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((r, i) => (
                        <tr key={i}>
                          <td className="border-b p-1">{r.baseStockCode}</td>
                          <td className="border-b p-1">{r.name}</td>
                          <td className="border-b p-1">{r.unitCost}</td>
                          <td className="border-b p-1">{r.unitStock}</td>
                        </tr>
                      ))}
                    </tbody>
                  </NativeTable>
                </div>
              )}
              {preview && !preview.ok && (
                <StatusBanner ok={false} message={preview.error ?? 'Önizleme başarısız.'} />
              )}
            </div>
          )}

          {source === 'marketplaceListing' && (
            <p className="text-sm text-(--color-muted)">
              Bu kaynak, ilanlar içe aktarıldıktan sonra devreye girer; şu an önizlenecek veri yok.
            </p>
          )}

          <div>
            <Button
              type="button"
              onClick={() => void save()}
              disabled={busy !== undefined || (source === 'excel' && !preview?.ok)}
            >
              {busy === 'save' ? 'Kaydediliyor…' : 'Kaydet'}
            </Button>
          </div>
          {saved && <StatusBanner ok message="Ürün kaynağı yapılandırması kaydedildi." />}
        </div>
      </Section>

      <Section id="product-source-erp" title="ERP Entegrasyonu" card>
        <div className="rounded border border-dashed border-(--color-border) p-4">
          <p className="text-sm text-(--color-muted)">Yakında.</p>
        </div>
      </Section>
      </PermissionFieldset>
    </div>
  );
}
