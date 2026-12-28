'use client';
import { useEffect, useState } from 'react';
import { Button, Field, Section, TextInput } from '@/components/ui';
const api = '/api/brand-reports/thresholds';
async function read() {
  const r = await fetch(api, { cache: 'no-store' });
  if (!r.ok) throw Error();
  const body = await r.json();
  if (typeof body.thresholds?.referenceBelowPct !== 'number') throw Error();
  return body.thresholds;
}
export function DefaultTolerance() {
  const [rate, setRate] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(true);
  useEffect(() => {
    let live = true;
    read()
      .then((t) => {
        if (live) {
          setRate(String(t.referenceBelowPct));
          setBusy(false);
        }
      })
      .catch(() => {
        if (live) setMessage('Tolerans okunamadı.');
      });
    return () => {
      live = false;
    };
  }, []);
  async function save() {
    const value = Number(rate.trim().replace(',', '.'));
    if (!rate.trim() || !Number.isFinite(value) || value < 0 || value > 100) {
      setMessage('0 ile 100 arasında bir oran girin.');
      return;
    }
    setBusy(true);
    try {
      const thresholds = await read();
      const r = await fetch(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...thresholds, referenceBelowPct: value }),
      });
      if (!r.ok) throw Error();
      setMessage('Genel tolerans kaydedildi.');
    } catch {
      setMessage('Genel tolerans kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section id="psf-tolerance" card title="PSF sapma sınırı">
      <div className="flex flex-wrap items-end gap-3">
        <Field
          label="Genel PSF toleransı (%)"
          help="Ürüne özel oran önceliklidir. Örneğin %15 toleransta 100 TL PSF için 85 TL kabul edilir, daha aşağısı alarmdır. Denetim Bulguları ile aynı ayarı kullanır."
        >
          <TextInput
            inputMode="decimal"
            value={rate}
            disabled={busy}
            onChange={(e) => {
              setMessage('');
              setRate(e.target.value);
            }}
          />
        </Field>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void save()}>
          Toleransı kaydet
        </Button>
        <small role="status">{message}</small>
      </div>
    </Section>
  );
}
