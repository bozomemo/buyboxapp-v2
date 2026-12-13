import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkTree } from './check-runtime.mjs';

test('rejects local relay, stock snapshot and demo catalogue in release sources', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'buybox-release-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const listings = join(root, 'apps/web/src/app/brand/listings');
  mkdirSync(listings, { recursive: true });
  for (const dir of ['apps/worker', 'packages', 'installer']) mkdirSync(join(root, dir), { recursive: true });
  const file = join(listings, 'page.tsx');
  for (const marker of ['trendyol-read:3128', 'BRAND_PUBLIC_PROXY', 'local_paired_stock_round']) {
    writeFileSync(file, marker);
    assert.throws(() => checkTree(root, false), /listings\/page\.tsx/);
  }
  writeFileSync(file, 'export default function Page() { return null }');
  checkTree(root, false);
  writeFileSync(join(listings, 'catalogue.json'), '{}');
  assert.throws(() => checkTree(root, false), /listings\/catalogue\.json/);
});
