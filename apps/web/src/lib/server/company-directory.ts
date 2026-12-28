import { sql } from 'drizzle-orm';
import type { AppDatabase } from '@buybox/db';
import { companyKeys } from './company-keys';

export type StoreAccount = {
  key: string;
  marketplaceCode: string;
  sellerRef: string;
  name: string | null;
  groupId: string | null;
  detached?: boolean;
  officialName: string | null;
  storedTax: string | null;
  resolvedTax: string | null;
};

// Match against the entire directory, before filtering by product, period or market.
// Otherwise a conflicting VKN outside the current view could create a false match.
export const accountQuery = sql`
  SELECT s.marketplace_code||'::'||s.seller_ref key, s.seller_name name,
    s.marketplace_code "marketplaceCode", s.seller_ref "sellerRef",
    s.group_id "groupId", EXISTS(SELECT 1 FROM app_settings a WHERE a.key='brand.identity.detached.'||s.id AND a.value='true') detached, s.tax_number "storedTax", i.official_name "officialName", i.tax_number "resolvedTax"
  FROM competitor_sellers s LEFT JOIN competitor_seller_identities i ON i.competitor_seller_id=s.id`;

export function companyDirectory(accounts: StoreAccount[]) {
  const automatic = companyKeys(accounts);
  const byAccount = new Map<string, string>();
  const companies = new Map<string, StoreAccount[]>();
  for (const account of accounts) {
    const id = account.groupId
      ? 'group:' + account.groupId
      : account.detached
        ? undefined
        : automatic.get(account.key);
    if (!id) continue;
    byAccount.set(account.key, id);
    const members = companies.get(id) ?? [];
    members.push(account);
    companies.set(id, members);
  }
  return {
    company(market: string, ref: string) {
      return byAccount.get(market + '::' + ref);
    },
    automaticPeers(market: string, ref: string) {
      const id = byAccount.get(market + '::' + ref);
      if (!id || id.startsWith('group:')) return [];
      const peers = companies.get(id)!;
      return peers.some((p) => p.marketplaceCode !== market) ? peers : [];
    },
  };
}

export async function readCompanyDirectory(db: AppDatabase) {
  if (db.dialect !== 'postgres') return companyDirectory([]);
  return companyDirectory((await db.db.execute<StoreAccount>(accountQuery)).rows);
}
