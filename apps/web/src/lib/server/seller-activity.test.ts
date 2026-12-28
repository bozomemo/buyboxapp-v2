import { it, expect } from 'vitest';
import { classifyActivity } from './seller-activity';
it('requires 24 total hours, fresh scans and absence today before classing a seller as inactive', () => {
  const sample = {
    key: 'test',
    atStart: true,
    atEnd: false,
    current: false,
    today: true,
    duration: 86400000,
  };
  expect(classifyActivity(sample)).toEqual({ joined: false, inactive: true, hours: 24 });
  for (const change of [{ duration: 86399999 }, { today: false }, { current: true }]) {
    expect(classifyActivity({ ...sample, ...change }).inactive).toBe(false);
  }
  expect(classifyActivity({ ...sample, atStart: false, atEnd: true }).joined).toBe(true);
  expect(classifyActivity({ ...sample, atStart: true, atEnd: true }).joined).toBe(false);
});
