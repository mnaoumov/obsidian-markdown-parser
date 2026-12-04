import {
  describe,
  expect,
  it
} from 'vitest';

import { ensureNonNullable } from './ensure-non-nullable.ts';

describe('ensureNonNullable', () => {
  it('should return a value that is there, falsy ones included', () => {
    expect(ensureNonNullable('a', 'a text')).toBe('a');
    expect(ensureNonNullable('', 'a text')).toBe('');
    expect(ensureNonNullable(0, 'a number')).toBe(0);
  });

  it('should throw, naming the value, when it is missing', () => {
    expect(() => {
      ensureNonNullable(undefined, 'the heading mark');
    }).toThrow('Expected the heading mark, but it is missing');
    expect(() => ensureNonNullable(null, 'the type')).toThrow('Expected the type, but it is missing');
  });
});
