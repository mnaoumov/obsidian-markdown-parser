import {
  describe,
  expect,
  it
} from 'vitest';

import { engineOutline } from './remark-outline.ts';

describe('the engine outline', () => {
  it('lists a block id on a line of its own, which the engine attaches to the block before it', () => {
    expect(engineOutline('- a\n\n^abc\n')).toEqual([['BlockId', '^abc']]);
  });

  it('lists a block id at the end of a paragraph once, where the tree keeps it', () => {
    expect(engineOutline('para ^pid\n')).toEqual([['BlockId', '^pid']]);
  });
});
