import { afterEach, describe, expect, it, vi } from 'vitest';
import { TrendyolBrandCatalogueSource } from '@buybox/adapters';
import { createHbProfileReader, parseProfile } from './hb-public-profile.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('catalogue browser lifecycle', () => {
  it('connects the injected browser to the catalogue reader without starting a real browser', async () => {
    const launch = vi.fn().mockRejectedValue(new Error('test launcher reached'));
    const source = new TrendyolBrandCatalogueSource({ userAgent: 'test', launch });
    try {
      await expect(source.fetchPage({ brandRef: '105401', searchTerm: null }, 1)).rejects.toThrow(
        'test launcher reached',
      );
      expect(launch).toHaveBeenCalledWith('test');
    } finally {
      await source.close();
    }
  });
});

const ref = '00112233-4455-6677-8899-001122334455';
const other = 'abcd1234-abcd-1234-abcd-567890abcdef';
const logo = 'https://images.hepsiburada.net/merchantimages/example.png';
function widget(name: string, detail: object) {
  const key = 'window.MCONTENT.' + name;
  return (
    '<script>' +
    key +
    ' = Object.assign(' +
    key +
    " || {}, {\n'block': {\n'STATE': " +
    JSON.stringify({ data: { merchantDetail: detail } }) +
    '\n}\n});</script>'
  );
}
function profile(id = ref, title = 'Örnek Ticaret', vkn = '1234567890') {
  return widget('MERCHANTPROFILE', {
    id,
    properties: [
      { key: 'Ticaret Ünvanı', val: title },
      { key: 'VKN', val: vkn },
      { key: 'Mersis No', val: '0123456789012345' },
      { key: 'Merkez Adresi', val: 'İstanbul' },
    ],
  });
}
describe('public Hepsiburada profiles', () => {
  it('checks merchant IDs and ignores logos from a different store or origin', () => {
    expect(parseProfile(profile() + widget('MERCHANTINFO', { id: ref, logoUrl: logo }), ref)).toEqual({
      officialName: 'Örnek Ticaret',
      taxNumber: '1234567890',
      address: 'İstanbul',
      mersis: '0123456789012345',
      logo,
    });
    expect(
      parseProfile(profile() + widget('MERCHANTINFO', { id: other, logoUrl: logo }), ref).logo,
    ).toBeNull();
    expect(
      parseProfile(profile() + widget('MERCHANTINFO', { id: ref, logoUrl: 'https://example.invalid/' }), ref)
        .logo,
    ).toBeNull();
    expect(parseProfile(profile(ref, 'Örnek', ''), ref).taxNumber).toBeNull();
    expect(() => parseProfile(profile(other), ref)).toThrow(/satıcı kodu/);
    expect(() => parseProfile(profile(ref, 'A***'), ref)).toThrow(/unvan/);
    expect(() => parseProfile(profile(ref, 'Örnek', '123'), ref)).toThrow(/VKN/);
    expect(() => parseProfile('<script>window.x={}</script>', ref)).toThrow(/satıcı kodu/);
  });

  it('takes paths from SKU offers and shares only the listing lookup, including concurrent calls', async () => {
    const read = vi.fn(async (url: string) => {
      if (url.endsWith('/listings/HBV123'))
        return Response.json({
          data: {
            listings: [
              { merchantId: ref, merchantInfo: { urlPostfix: 'actual-shop-4yu' } },
              { merchantId: other, merchantInfo: { urlPostfix: 'shop2' } },
            ],
          },
        });
      if (url.endsWith('/magaza/actual-shop-4yu?tab=profile')) return new Response(profile());
      if (url.endsWith('/magaza/shop2?tab=profile')) return new Response(profile(other, 'Diğer'));
      throw Error('Unexpected endpoint');
    });
    vi.stubGlobal('fetch', read);
    const resolve = createHbProfileReader();
    const [a, b] = await Promise.all([
      resolve('HBV123', ref, 'Örnek', 'ornek'),
      resolve('HBV123', other, 'Test', 'test'),
    ]);
    expect(read).toHaveBeenCalledTimes(3);
    expect(a.snapshot.identity.sellerRef).toBe(ref);
    expect(a.snapshot.fetchedUrl).toBe('https://www.hepsiburada.com/magaza/actual-shop-4yu?tab=profile');
    expect(b.snapshot.identity.officialName).toBe('Diğer');
  });

  it('does not cache failures, follow arbitrary paths, or accept another seller on fallback', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(
        Response.json({
          data: { listings: [{ merchantId: ref, merchantInfo: { urlPostfix: '../other' } }] },
        }),
      )
      .mockResolvedValueOnce(new Response(profile(other)));
    vi.stubGlobal('fetch', read);
    const resolve = createHbProfileReader();
    await expect(resolve('AB12', ref, 'Demo', 'demo')).rejects.toThrow('503');
    await expect(resolve('AB12', ref, 'Demo', 'demo')).rejects.toThrow(/satıcı kodu/);
    expect(read.mock.calls[2]?.[0]).toBe('https://www.hepsiburada.com/magaza/demo?tab=profile');
    await expect(resolve(null, ref, 'Demo', '../path')).rejects.toThrow(/adres/);
    expect(read).toHaveBeenCalledTimes(3);
  });
});
