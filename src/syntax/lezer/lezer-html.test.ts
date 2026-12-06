import {
  describe,
  expect,
  it
} from 'vitest';

import type { ObsidianSyntaxOptions } from '../options.ts';

import {
  OBSIDIAN_QUIRKS,
  resolveObsidianQuirks
} from '../options.ts';
import { parseWithLinkReferences } from './lezer-commonmark.ts';
import { renderLezerHtml } from './lezer-html.ts';
import { createObsidianParser } from './lezer.ts';

const COMMONMARK: ObsidianSyntaxOptions = { preset: 'commonmark' };

function render(markdown: string, options: ObsidianSyntaxOptions = COMMONMARK): string {
  return renderLezerHtml(markdown, parseWithLinkReferences(createObsidianParser(options), markdown), resolveObsidianQuirks(options));
}

// The tree of the plain parser, which links every bracketed label whether it is defined or not.
function renderUnchecked(markdown: string): string {
  return renderLezerHtml(markdown, createObsidianParser({ preset: 'commonmark' }).parse(markdown));
}

describe('renderLezerHtml', () => {
  it('reads a tab before a nested list mark as reaching the next tab stop', () => {
    expect(render('- a\n\t- b\n')).toMatchInlineSnapshot(`
      "<ul>
      <li>a
      <ul>
      <li>b</li>
      </ul>
      </li>
      </ul>
      "
    `);
  });

  it('measures a fence indented with a tab in a list item', () => {
    expect(render('- a\n\n\t```\n\tb\n\t```\n')).toMatchInlineSnapshot(`
      "<ul>
      <li>
      <p>a</p>
      <pre><code>b
      </code></pre>
      </li>
      </ul>
      "
    `);
  });

  it('renders an Obsidian autolink in an image description as its text', () => {
    expect(render('![a <mailto:b@c.d>](f)\n', { ...OBSIDIAN_QUIRKS, preset: 'obsidian' })).toMatchInlineSnapshot(`
      "<p><img src="f" alt="a b@c.d" /></p>
      "
    `);
  });

  it('keeps a lazy line of a block in a quote', () => {
    expect(render('> <div>\nfoo\n')).toMatchInlineSnapshot(`
      "<blockquote>
      <div>
      </blockquote>
      <p>foo</p>
      "
    `);
    expect(render('> ```\n  \t> b\n')).toBe('<blockquote>\n<pre><code>  \t&gt; b\n</code></pre>\n</blockquote>\n');
  });

  it('renders the text of markup in an image description', () => {
    expect(render('![a <https://b.c> `d`\\\ne](f)\n')).toMatchInlineSnapshot(`
      "<p><img src="f" alt="a https://b.c d
      e" /></p>
      "
    `);
    expect(render('![a www.b.com](f)\n', { preset: 'obsidian' })).toMatchInlineSnapshot(`
      "<p><img src="f" alt="a www.b.com" /></p>
      "
    `);
  });

  it('renders a footnote definition as its content', () => {
    expect(render('[^1]: foo\n', { preset: 'obsidian' })).toMatchInlineSnapshot(`
      "<p>foo</p>
      "
    `);
  });

  it('renders an undefined reference as text', () => {
    expect(renderUnchecked('[foo][bar] and [baz]\n')).toMatchInlineSnapshot(`
      "<p>[foo][bar] and [baz]</p>
      "
    `);
  });

  it('aligns a left-aligned column', () => {
    expect(render('| a | b |\n| :- | - |\n| c | d |\n', { preset: 'gfm' })).toMatchInlineSnapshot(`
      "<table>
      <thead>
      <tr>
      <th align="left">a</th>
      <th>b</th>
      </tr>
      </thead>
      <tbody>
      <tr>
      <td align="left">c</td>
      <td>d</td>
      </tr>
      </tbody>
      </table>
      "
    `);
    expect(render('| a | b |\n| :- | - |\n| c | d |\n', { preset: 'obsidian' })).toMatchInlineSnapshot(`
      "<table>
      <thead>
      <tr>
      <th align="left">a</th>
      <th>b</th>
      </tr>
      </thead>
      <tbody>
      <tr>
      <td align="left">c</td>
      <td>d</td>
      </tr>
      </tbody>
      </table>
      "
    `);
  });

  it('reads ATX headings with closing marks', () => {
    expect(render('#\ta ##  \n## b\n')).toMatchInlineSnapshot(`
      "<h1>a</h1>
      <h2>b</h2>
      "
    `);
  });
});
