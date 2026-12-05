import {
  afterEach,
  describe,
  expect,
  it
} from 'vitest';

import { parseRemark } from './parse.ts';
import { scanMemoSettings } from './parser.ts';

afterEach(() => {
  scanMemoSettings.isStartCharacterGateEnabled = true;
});

describe('definition', () => {
  it('is no definition when its enclosed destination is never closed', () => {
    expect(parseRemark('[a]: <b').children.map((node) => node.type)).toEqual(['paragraph']);
  });

  it('gives up at once, without the start gate, on a line that opens no label', () => {
    const options = { shouldReadObsidianSyntax: false };
    const gated = JSON.stringify(parseRemark('a', options));
    scanMemoSettings.isStartCharacterGateEnabled = false;
    expect(JSON.stringify(parseRemark('a', options))).toBe(gated);
  });
});
