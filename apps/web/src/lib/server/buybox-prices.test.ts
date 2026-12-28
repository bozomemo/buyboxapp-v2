import { expect, it } from 'vitest';
import { psfStatus } from './buybox-prices';
it('only triggers below the inclusive lower bound, respecting 0 and product overrides', () => {
  expect(psfStatus('10000', '8500', null, 15)?.alarm).toBe(false);
  expect(psfStatus('10000', '8499', null, 15)?.alarm).toBe(true);
  expect(psfStatus('10000', '8499', '20', 15)?.alarm).toBe(false);
  expect(psfStatus('10000', '9999', '0', 15)?.alarm).toBe(true);
  expect(psfStatus('10000', '10500', '0', 15)?.alarm).toBe(false);
  expect(psfStatus('10000', null, null, 15)).toBeNull();
});
