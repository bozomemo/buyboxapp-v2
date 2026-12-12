import type { DateRange } from '@/components/brand-date/dates';
import { readOverview, type Scope } from './overview';

export const cohorts = ['active', 'new', 'old', 'start'] as const;
export type Cohort = (typeof cohorts)[number];
export const cohortLabels = {
  active: 'Dönem sonu aktif satıcı',
  start: 'Dönem başı aktif satıcı',
  new: 'Yeni satıcı',
  old: 'Eski satıcı',
};
export async function sellerPeriod(range: DateRange, scope: Scope = {}) {
  return (await readOverview(range, scope)).cohorts;
}
