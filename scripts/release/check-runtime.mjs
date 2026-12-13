// Node built-ins only. Run on the clean source tree and again on the assembled Windows app.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { argv } from 'node:process';
import { fileURLToPath } from 'node:url';

const localMarkers =
  /pg-local-worker-status|buybox-pg-local|brand-dev-(?:entry|fonts|plex)|LOCAL_GMAIL_TEST|gmail-test-smtp|\/api\/settings\/notifications\/gmail-test|local_paired_stock_round|BRAND_PUBLIC_PROXY|trendyol-read:\d+|(?:localhost|127\.0\.0\.1):311[01]\b|BUYBOX_LOCAL_|AG_GRID_LICENSE_KEY|ag-grid-enterprise/i;
const privateFile =
  /^(?:\.env(?:\..*)?|.*\.(?:dump|backup|pfx|p12|key|pem|sqlite3?|db|db-wal|db-shm)|secrets\.enc\.json|ag-grid\.env|localadmin\.xml)$/i;

export function checkTree(root, packaged) {
  const problems = new Set();
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      const name = relative(root, file).replaceAll('\\', '/');
      if (entry.isSymbolicLink()) {
        if (entry.name !== 'node_modules') problems.add(name);
        continue;
      }
      if (entry.isDirectory()) {
        if (
          entry.name === 'node_modules' ||
          entry.name === '.git' ||
          (!packaged && ['.next', 'dist'].includes(entry.name))
        )
          continue;
        if (/^(?:gmail-test|pg-local|brand-dev-.+|replica-secrets)$/i.test(entry.name)) problems.add(name);
        walk(file);
      } else if (privateFile.test(entry.name) || name.endsWith('brand/listings/catalogue.json')) {
        problems.add(name);
      } else if (
        /\.(?:[cm]?[jt]sx?|json|css|html|ps1)$/i.test(name) &&
        !/\.(?:test|spec)\.[jt]sx?$/.test(name)
      ) {
        if (localMarkers.test(readFileSync(file, 'utf8'))) problems.add(name);
      }
    }
  }
  if (packaged) {
    walk(root);
    for (const file of [
      'server.js',
      'boot.mjs',
      'migrations/postgres/meta/_journal.json',
      'migrations/sqlite/meta/_journal.json',
      'migrations/mysql/meta/_journal.json',
    ]) {
      if (!existsSync(join(root, file))) problems.add('missing ' + file);
    }
  } else {
    for (const folder of ['apps/web', 'apps/worker', 'packages', 'installer']) walk(join(root, folder));
  }
  if (problems.size) throw new Error('Release compatibility check failed: ' + [...problems].join(', '));
}

if (argv[1] && resolve(argv[1]) === fileURLToPath(import.meta.url)) {
  if (!argv[3] || !['source', 'package'].includes(argv[2]))
    throw new Error('Expected source|package and a directory');
  checkTree(resolve(argv[3]), argv[2] === 'package');
}
