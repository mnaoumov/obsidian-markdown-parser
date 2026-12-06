import type {
  Extension,
  Token
} from 'micromark-util-types';

import { micromark } from 'micromark';
import { gfmTableHtml } from 'micromark-extension-gfm-table';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { ObsidianSyntaxOptions } from '../options.ts';

import { OBSIDIAN_QUIRKS } from '../options.ts';
import {
  characterReferenceValue,
  micromarkQuirksHtml
} from './micromark-quirks.ts';
import { createMicromarkObsidianMarkdown } from './micromark.ts';

const QUIRKS: ObsidianSyntaxOptions = { ...OBSIDIAN_QUIRKS, preset: 'commonmark' };
const GFM_QUIRKS: ObsidianSyntaxOptions = { ...OBSIDIAN_QUIRKS, preset: 'gfm' };
const NO_INDENTED_CODE: Extension = { disable: { null: ['codeIndented'] } };

function render(markdown: string, options: ObsidianSyntaxOptions = QUIRKS, extensions: readonly Extension[] = []): string {
  return micromark(markdown, { allowDangerousHtml: true, extensions: [...createMicromarkObsidianMarkdown(options), ...extensions], htmlExtensions: [gfmTableHtml(), micromarkQuirksHtml] });
}

describe('characterReferenceValue', () => {
  it('gives the source of a name HTML does not define', () => {
    const token: Partial<Token> = {};
    expect(characterReferenceValue('foo', undefined, token as Token)).toBe('foo');
  });
});

describe('the micromark syntax', () => {
  it('reads a callout whose lines end with a carriage return', () => {
    expect(render('> [!note] a\rb\r', { preset: 'obsidian' })).toMatchInlineSnapshot(`
      "<p>ab</p>
      "
    `);
  });

  it('reads a callout with no space after its quote mark', () => {
    expect(render('>[!note] a\n', { preset: 'obsidian' })).toMatchInlineSnapshot(`
      "<p>a</p>
      "
    `);
  });

  it('does not count an escaped delimiter as leaving a block open', () => {
    expect(render('a \\%% b\n%%\nc\n%%\n', { preset: 'obsidian' })).toMatchInlineSnapshot(`
      "<p>a %% b</p>



      "
    `);
  });

  it('takes the line break after a task marker with nothing after it', () => {
    expect(render('- [ ]\n  a\n', { preset: 'obsidian' })).toMatchInlineSnapshot(`
      "<ul>
      <li>a</li>
      </ul>
      "
    `);
  });

  it('measures a character outside the basic plane as two code units', () => {
    expect(render('[[a\u{1F600}]] b\n', { preset: 'obsidian' })).toMatchInlineSnapshot(`
      "<p> b</p>
      "
    `);
  });
});

describe('the micromark list quirk', () => {
  it('reads lists when indented code is turned off', () => {
    expect(render('- a\n\n      b\n\nc\n        d\n', QUIRKS, [NO_INDENTED_CODE])).toMatchInlineSnapshot(`
      "<ul>
      <li>
      <p>a</p>
      <p>b</p>
      </li>
      </ul>
      <p>c<br />
      d</p>
      "
    `);
  });

  it('lets only an ordered list starting at 1 interrupt a paragraph', () => {
    expect(render('a\n2. b\n')).toMatchInlineSnapshot(`
      "<p>a<br />
      2. b</p>
      "
    `);
  });

  it('reads an ordered item indented short of the content as the next item', () => {
    expect(render('1. a\n 2. b\n 3)c\n')).toMatchInlineSnapshot(`
      "<ol>
      <li>a</li>
      <li>b<br />
      3)c</li>
      </ol>
      "
    `);
  });

  it('reads the next item of a list when indented code is turned off', () => {
    expect(render('- a\n- b\n', QUIRKS, [NO_INDENTED_CODE])).toMatchInlineSnapshot(`
      "<ul>
      <li>a</li>
      <li>b</li>
      </ul>
      "
    `);
  });

  it('reads an item numbered with several digits indented short of the content as the next item', () => {
    expect(render('10. a\n 11. b\n')).toMatchInlineSnapshot(`
      "<ol start="10">
      <li>a</li>
      <li>b</li>
      </ol>
      "
    `);
  });

  it('reads a callout title holding a surrogate pair', () => {
    expect(render('> [!note] \u{1F600}\n> a\n', { preset: 'obsidian' })).toMatchInlineSnapshot(`
      "<p>😀a</p>
      "
    `);
  });

  it('reads a marker with text right after it as no item', () => {
    expect(render('- a\n -b\n')).toMatchInlineSnapshot(`
      "<ul>
      <li>a<br />
      -b</li>
      </ul>
      "
    `);
  });
});

describe('the micromark quirks', () => {
  it('links to no dangerous protocol unless the compiler allows it', () => {
    expect(render('<javascript://a>\n')).toMatchInlineSnapshot(`
      "<p><a href="">javascript://a</a></p>
      "
    `);
  });

  it('reads an autolink only Obsidian reads, holding a surrogate pair', () => {
    expect(render('<a\u{1F600}://b>\n')).toMatchInlineSnapshot(`
      "<p><a href="">a😀://b</a></p>
      "
    `);
  });

  it('reads a paragraph line that looks like a definition and is none', () => {
    expect(render('[a]\nb\n- \n')).toMatchInlineSnapshot(`
      "<p>[a]<br />
      b</p>
      <ul>
      <li></li>
      </ul>
      "
    `);
  });

  it('reads two definitions each taken as the text of a heading', () => {
    expect(render('[a]: b\n===\n\n[c]: d\n===\n\n> [e]: f\n> ===\n')).toMatchInlineSnapshot(`
      "<h1>[a]: b</h1>
      <h1>[c]: d</h1>
      <blockquote>
      <h1>[e]: f</h1>
      </blockquote>
      "
    `);
  });

  it('reads a single-line setext underline in a quote', () => {
    expect(render('> a\n> -\n')).toMatchInlineSnapshot(`
      "<blockquote>
      <h2>a</h2>
      </blockquote>
      "
    `);
  });

  it('reads a table whose rows start without a pipe', () => {
    expect(render('a | b\n:- | -\nc | d\n', GFM_QUIRKS)).toMatchInlineSnapshot(`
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

  it('reads a table whose delimiter row is a lazy line of a quote, as Obsidian does', () => {
    expect(render('> | a |\n| - |\n', GFM_QUIRKS)).toMatchInlineSnapshot(`
      "<blockquote>
      <table>
      <thead>
      <tr>
      <th>a</th>
      </tr>
      </thead>
      </table>
      </blockquote>
      "
    `);
  });

  it('reads an autolink holding a character outside the basic plane', () => {
    expect(render('<https://a.b/\u{1F600}>\n')).toMatchInlineSnapshot(`
      "<p><a href="https://a.b/%F0%9F%98%80">https://a.b/😀</a></p>
      "
    `);
  });

  it('counts the paragraph lines after the definitions an interrupted paragraph opens with', () => {
    expect(render('[a]: b\nc\nd\n- \n\n[e]: f\ng\n===\n\n[h]: i\nj\n===\n')).toMatchInlineSnapshot(`
      "<p>c<br />
      d</p>
      <ul>
      <li></li>
      </ul>
      <h1>g</h1>
      <h1>j</h1>
      "
    `);
  });

  it('reads an HTML block that runs to the end of the document', () => {
    expect(render('<!--\na')).toMatchInlineSnapshot(`
      "<!--
      a"
    `);
  });

  it('reads Obsidian tables', () => {
    expect(render('a | b\n- | -\nc | d\n\n| e | |\n| - | - |\n\n> | f |\n| - |\n', GFM_QUIRKS)).toMatchInlineSnapshot(`
      "<p>a | b</p>
      <ul>
      <li>| -<br />
      c | d</li>
      </ul>
      <table>
      <thead>
      <tr>
      <th>e</th>
      <th></th>
      </tr>
      </thead>
      </table>
      <blockquote>
      <table>
      <thead>
      <tr>
      <th>f</th>
      </tr>
      </thead>
      </table>
      </blockquote>
      "
    `);
  });

  it('reads an Obsidian table that ends the document without a line break', () => {
    expect([render('| a |\n| - |', GFM_QUIRKS), render('| a |\n| - |\n| b |', GFM_QUIRKS), render('| a |', GFM_QUIRKS)]).toMatchInlineSnapshot(`
      [
        "<table>
      <thead>
      <tr>
      <th>a</th>
      </tr>
      </thead>
      </table>",
        "<table>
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
      </table>",
        "<p>| a |</p>",
      ]
    `);
  });
});
