import {
  describe,
  expect,
  it
} from 'vitest';

import { familyOf } from './mode-families.ts';

describe('the mode families', () => {
  it.each([
    ['editor:heading-1', '-\nx', 'empty-list-item'],
    ['readingView:list', '- \nfoo', 'lazy-line-after-empty-list-item'],
    ['editor:heading-1', 'a\nb\n===', 'setext-heading'],
    ['readingView:quote-1', '>> a\nb', 'lazy-quote'],
    ['editor:quote-2', '>> a\n> b', 'lazy-quote'],
    ['editor:list', '> a\n2. b', 'lazy-quote'],
    ['editor:list', 'a\n- |', 'table-with-empty-cells']
  ])('sort the difference %s on %j into %s', (key, reduced, id) => {
    expect(familyOf(key, reduced)?.id).toBe(id);
  });
});
