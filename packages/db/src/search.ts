import { is, like, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { PgColumn } from 'drizzle-orm/pg-core';

// SQLite lower() covers ASCII only. Handle Turkish capitals (including I before a
// locale-specific lower()) and decomposed accents explicitly on every engine.
const letters = 'ÇçĞğIİıÖöŞşÜüÂâÎîÛû';
const marks = '\u0307\u0308\u0306\u0327\u0302';
const from = letters + marks;
const to = letters.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ı/g, 'i');

function searchColumn(column: AnyColumn): SQL {
  if (is(column, PgColumn)) return sql`lower(translate(${column}, ${from}, ${to}))`;

  // SQLite and MySQL have replace() but no translate(). Keep the mapping and the
  // search pattern bound, so this works without extensions or a schema migration.
  let value = sql`${column}`;
  for (let i = 0; i < from.length; i++) {
    value = sql`replace(${value}, ${from[i]}, ${to[i] ?? ''})`;
  }
  return sql`lower(${value})`;
}

/** Free-text grid filter, applied before both COUNT and pagination. Never use for linking records. */
export function searchContains(text: string | undefined, ...columns: AnyColumn[]): SQL | undefined {
  const term = text?.trim();
  if (!term) return undefined;
  const needle = Array.from(term, (char) => {
    const index = from.indexOf(char);
    return index < 0 ? char.toLowerCase() : (to[index] ?? '');
  }).join('');
  return or(...columns.map((column) => like(searchColumn(column), `%${needle}%`)));
}
