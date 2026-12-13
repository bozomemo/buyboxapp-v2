import type { SellerIdentitySnapshot } from '@buybox/adapters';

const origin = 'https://www.hepsiburada.com';
const suffix = /^[a-z0-9][a-z0-9_-]{0,119}$/i;
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

// Only parse JSON emitted by this component. Other widgets can contain unrelated
// sellers, navigation links or even an escaped copy of the profile script.
function merchantDetail(html: string, widget: 'MERCHANTPROFILE' | 'MERCHANTINFO') {
  const marker = 'window.MCONTENT.' + widget;
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const script = match[1]!;
    if (!script.includes(marker + ' = Object.assign(' + marker)) continue;
    const state = /^\s*['"]STATE['"]:\s*(\{[^\r\n]*\})\s*,?\s*$/m.exec(script)?.[1];
    if (!state) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(state);
    } catch {
      throw Error('Mağaza profil verisi geçersiz.');
    }
    return object(object(object(parsed).data).merchantDetail);
  }
  return undefined;
}

export function parseProfile(html: string, ref: string) {
  const profile = merchantDetail(html, 'MERCHANTPROFILE');
  if (!profile || !uuid.test(ref) || text(profile.id).toLowerCase() !== ref.toLowerCase())
    throw Error('Profilin satıcı kodu doğrulanamadı.');
  const fields = new Map<string, string>();
  if (Array.isArray(profile.properties)) {
    for (const item of profile.properties) {
      const { key, val } = object(item);
      const value = text(val);
      if (value && value !== '-') fields.set(text(key), value);
    }
  }
  const officialName = fields.get('Ticaret Ünvanı') ?? fields.get('Ticaret Unvanı');
  const taxNumber = fields.get('VKN') ?? null;
  if (!officialName || officialName.includes('*') || (taxNumber && !/^\d{10}$/.test(taxNumber)))
    throw Error('Ticari unvan veya VKN okunamadı.');
  const mersis = fields.get('Mersis No');
  const info = merchantDetail(html, 'MERCHANTINFO');
  const raw = text(info?.logoUrl);
  const asset = URL.canParse(raw) ? new URL(raw) : null;
  const logo =
    text(info?.id).toLowerCase() === ref.toLowerCase() &&
    asset?.origin === 'https://images.hepsiburada.net' &&
    !asset.username &&
    !asset.password
      ? asset.href
      : null;
  return {
    officialName,
    taxNumber,
    address: fields.get('Merkez Adresi') ?? null,
    mersis: mersis && /^\d{16}$/.test(mersis) ? mersis : null,
    logo,
  };
}

async function get(path: string) {
  const response = await fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Error('Hepsiburada mağaza okuması HTTP ' + response.status);
  return response;
}

async function storePaths(sku: string) {
  const response = await get('/api/v1/product/listings/' + sku);
  const { listings } = object(object(await response.json()).data);
  if (!Array.isArray(listings)) throw Error('Satıcı listesi okunamadı.');
  const paths = new Map<string, string>();
  for (const item of listings) {
    const row = object(item),
      info = object(row.merchantInfo);
    const id = text(row.merchantId) || text(info.id);
    const slug = text(info.urlPostfix);
    if (uuid.test(id) && suffix.test(slug)) paths.set(id.toLowerCase(), slug);
  }
  return paths;
}

export function createHbProfileReader() {
  // Many identities can be requested from one card. Share only the SKU's public
  // id-to-path mapping, never the legal data or a failed lookup.
  const cache = new Map<string, { expires: number; paths: Promise<Map<string, string>> }>();
  async function lookup(sku: string, ref: string) {
    let entry = cache.get(sku);
    if (!entry || entry.expires <= Date.now()) {
      if (!entry && cache.size >= 16) cache.delete(cache.keys().next().value!);
      entry = { expires: Date.now() + 120000, paths: storePaths(sku) };
      cache.set(sku, entry);
    }
    try {
      return (await entry.paths).get(ref.toLowerCase());
    } catch (error) {
      if (cache.get(sku) === entry) cache.delete(sku);
      throw error;
    }
  }
  return async (sku: string | null, ref: string, sellerName: string, fallback: string) => {
    if (!uuid.test(ref)) throw Error('Geçersiz satıcı kodu.');
    const slug = (sku && /^[a-z0-9]+$/i.test(sku) ? await lookup(sku, ref) : undefined) ?? fallback;
    if (!suffix.test(slug)) throw Error('Mağaza adresi doğrulanamadı.');
    const path = '/magaza/' + slug + '?tab=profile';
    const response = await get(path);
    const { logo, mersis, officialName, taxNumber, address } = parseProfile(await response.text(), ref);
    const snapshot: SellerIdentitySnapshot = {
      identity: {
        marketplaceCode: 'hepsiburada',
        sellerRef: ref,
        sellerName,
        officialName,
        taxNumber,
        address,
        cityName: null,
        taxOffice: null,
        countryName: null,
        registeredEmailAddress: null,
        listings: [],
      },
      fetchedUrl: origin + path,
      resolvedAt: new Date(),
      diagnostics: {
        parserVersion: 'hb-public-profile-state-v2',
        stateFound: true,
        merchantFound: true,
        identityMatched: true,
        identityFieldsFound: 1 + Number(!!taxNumber) + Number(!!address),
        listingCount: 0,
      },
    };
    return { snapshot, logo, mersis };
  };
}
