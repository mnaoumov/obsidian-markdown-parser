import {
  describe,
  expect,
  it
} from 'vitest';

import {
  REMARK_OBSIDIAN_CASES,
  REMARK_OBSIDIAN_COMMIT
} from './cases.ts';

describe('the imported remark-obsidian inputs', () => {
  it('names the upstream commit they were read from', () => {
    expect(REMARK_OBSIDIAN_COMMIT).toMatch(/^[0-9a-f]{40}$/u);
  });

  it('holds each markdown once', () => {
    const markdowns = REMARK_OBSIDIAN_CASES.map((remarkObsidianCase) => remarkObsidianCase.markdown);
    expect(markdowns.length).toBeGreaterThan(0);
    expect(new Set(markdowns).size).toBe(markdowns.length);
  });
});
