import {
  describe,
  expect,
  it
} from 'vitest';

import type { DifferentialEngine } from './engine-differential.ts';

import {
  engineTokens,
  judgeEngines,
  renderHtml
} from './engine-differential.ts';

describe('the engine differential', () => {
  it('refuses an engine it does not know', () => {
    expect(() => renderHtml('pandoc' as DifferentialEngine, 'a\n')).toThrow('Unknown engine');
  });

  it('keeps a comment as a token, and names it by itself where it is the first difference', () => {
    expect(engineTokens('micromark', '<!-- x -->\n')).toEqual(['<!-- x -->']);
    expect(judgeEngines('* a\n<!-- b -->\n').map((finding) => finding.key)).toEqual(['engines:obsidian:<!-- b -->-vs-/li']);
  });

  it('compares a target that is not valid percent-encoding as the engine wrote it', () => {
    expect(engineTokens('micromark', '[a](%E0%A4%A)\n')).toEqual(['<p>', '<a href="%E0%A4%25A">', '"a', '</a>', '</p>']);
  });

  it('reads no task mark in a reference\'s list item that opens on an empty paragraph', () => {
    expect(engineTokens('micromark', '- <p></p>\n')).toEqual(['<ul>', '<li>', '</li>', '</ul>']);
  });
});
