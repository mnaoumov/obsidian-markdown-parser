import {
  describe,
  expect,
  it
} from 'vitest';

import { codeOf } from './code-of.ts';

describe('codeOf', () => {
  it('should return the code point of a character', () => {
    expect(codeOf('#')).toBe(0x23);
    expect(codeOf('😀')).toBe(0x1_F6_00);
  });

  it('should throw for an empty string', () => {
    expect(() => codeOf('')).toThrow('Expected a character, but it is missing');
  });
});
