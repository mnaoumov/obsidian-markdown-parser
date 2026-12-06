import { parser } from '@lezer/markdown';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { ObsidianSyntaxOptions } from '../options.ts';

import { resolveObsidianQuirks } from '../options.ts';
import { parseWithLinkReferences } from './lezer-commonmark.ts';
import { renderLezerHtml } from './lezer-html.ts';
import { findSetextHeadingParserClass } from './lezer-quirks.ts';
import { createObsidianParser } from './lezer.ts';

function render(markdown: string, options: ObsidianSyntaxOptions): string {
  return renderLezerHtml(markdown, parseWithLinkReferences(createObsidianParser(options), markdown), resolveObsidianQuirks(options));
}

describe('findSetextHeadingParserClass', () => {
  it('reads the class from the factory the parser registers', () => {
    expect(findSetextHeadingParserClass(parser)).toBeTypeOf('function');
  });

  it('gives null for a parser without the internals it reads', () => {
    expect(findSetextHeadingParserClass({})).toBeNull();
    expect(findSetextHeadingParserClass(null)).toBeNull();
    expect(findSetextHeadingParserClass({ blockNames: [], leafBlockParsers: [] })).toBeNull();
  });
});

describe('the lezer quirks', () => {
  it('keeps a second underline of a paragraph that is no single-line setext heading as text', () => {
    expect(render('a\nb\n===\n===\n', { preset: 'commonmark', setextHeading: 'single-line' })).toMatchInlineSnapshot(`
      "<p>a
      b
      ===
      ===</p>
      "
    `);
  });

  it('reads an HTML comment Obsidian accepts as raw HTML', () => {
    expect(render('a <!-- b --> c\n', { htmlComment: 'obsidian', preset: 'commonmark' })).toMatchInlineSnapshot(`
      "<p>a <!-- b --> c</p>
      "
    `);
  });

  it('reads an Obsidian link reference definition over two lines of a quote', () => {
    expect(render('> [a]:\n> b\n\n[a]\n', { linkDefinition: 'obsidian', preset: 'commonmark' })).toMatchInlineSnapshot(`
      "<blockquote>
      </blockquote>
      <p><a href="b">a</a></p>
      "
    `);
  });

  it('reads an Obsidian table inside a quote', () => {
    expect(render('> | a | b |\n> | - | - |\n> | c | d |\n', { gfmTable: 'obsidian', preset: 'gfm' })).toMatchInlineSnapshot(`
      "<blockquote>
      <table>
      <thead>
      <tr>
      <th>a</th>
      <th>b</th>
      </tr>
      </thead>
      <tbody>
      <tr>
      <td>c</td>
      <td>d</td>
      </tr>
      </tbody>
      </table>
      </blockquote>
      "
    `);
  });

  it('orders an empty Obsidian table cell before the pipe it ends at', () => {
    expect(render('|a||\n|-|-|\n|b||\n', { gfmTable: 'obsidian', preset: 'gfm' })).toMatchInlineSnapshot(`
      "<table>
      <thead>
      <tr>
      <th>a</th>
      <th></th>
      </tr>
      </thead>
      <tbody>
      <tr>
      <td>b</td>
      <td></td>
      </tr>
      </tbody>
      </table>
      "
    `);
  });
});
