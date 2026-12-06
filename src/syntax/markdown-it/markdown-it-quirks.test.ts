import {
  describe,
  expect,
  it
} from 'vitest';

import type { ObsidianSyntaxOptions } from '../options.ts';

import { OBSIDIAN_QUIRKS } from '../options.ts';
import { createObsidianMarkdownIt } from './markdown-it.ts';

const QUIRKS: ObsidianSyntaxOptions = { ...OBSIDIAN_QUIRKS, preset: 'commonmark' };

function render(markdown: string, options: ObsidianSyntaxOptions = QUIRKS): string {
  return createObsidianMarkdownIt(options).render(markdown);
}

describe('the markdown-it quirks', () => {
  it('reads no link reference definition to a destination markdown-it refuses', () => {
    expect(render('[a]: javascript:b\n\n[a]\n')).toMatchInlineSnapshot(`
      "<p>[a]: javascript:b</p>
      <p>[a]</p>
      "
    `);
  });

  it('reads no autolink to a destination markdown-it refuses', () => {
    expect(render('<javascript://a>\n')).toMatchInlineSnapshot(`
      "<p>&lt;javascript://a&gt;</p>
      "
    `);
  });

  it('reads an autolink, a character reference and an unclosed HTML comment inside a link text', () => {
    expect(render('[<https://a.b> &amp <!--> c](d)\n')).toMatchInlineSnapshot(`
      "<p><a href="d"><a href="https://a.b">https://a.b</a> &amp; &lt;!--&gt; c</a></p>
      "
    `);
  });

  it('keeps a blank line inside an HTML comment in a list item', () => {
    expect(render('- <!--\n\n  -->\n')).toMatchInlineSnapshot(`
      "<ul>
      <li>
      <!--

      -->
      </li>
      </ul>
      "
    `);
  });

  it('loosens a list that ends the document without a line break', () => {
    expect(render('- a\n\n- b')).toMatchInlineSnapshot(`
      "<ul>
      <li>
      <p>a</p>
      </li>
      <li>
      <p>b</p>
      </li>
      </ul>
      "
    `);
  });

  it('aligns the columns of an Obsidian table', () => {
    expect(render('| a | b | c |\n| :- | :-: | -: |\n| d | e | f |\n', { ...QUIRKS, preset: 'gfm' })).toMatchInlineSnapshot(`
      "<table>
      <thead>
      <tr>
      <th align="left">a</th>
      <th align="center">b</th>
      <th align="right">c</th>
      </tr>
      </thead>
      <tbody>
      <tr>
      <td align="left">d</td>
      <td align="center">e</td>
      <td align="right">f</td>
      </tr>
      </tbody>
      </table>
      "
    `);
  });

  it('reads an Obsidian table in a quote whose delimiter and body rows are lazy lines', () => {
    expect(render('> | a |\n| - |\n| b |\n', { ...QUIRKS, preset: 'gfm' })).toMatchInlineSnapshot(`
      "<blockquote>
      <table>
      <thead>
      <tr>
      <th>a</th>
      </tr>
      </thead>
      <tbody>
      <tr>
      <td>b</td>
      </tr>
      </tbody>
      </table>
      </blockquote>
      "
    `);
  });
});
