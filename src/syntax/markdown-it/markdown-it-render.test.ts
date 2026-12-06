import MarkdownIt from 'markdown-it';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { ObsidianSyntaxOptions } from '../options.ts';

import {
  createObsidianMarkdownIt,
  getObsidianTokenRange,
  markdownItObsidianSyntax
} from './markdown-it.ts';

const OBSIDIAN: ObsidianSyntaxOptions = { preset: 'obsidian' };
const NO_BREAK_SPACE = 0xA0;

function render(markdown: string): string {
  return createObsidianMarkdownIt(OBSIDIAN).render(markdown);
}

describe('the markdown-it Obsidian syntax', () => {
  // Markdown-it reads a link text with what it reads there silently, and a token that opens with `[` is a nested link.
  it.each([
    ['an internal link', '[[b]]'],
    ['a footnote reference', '[^b]']
  ])('reads no link whose text holds %s, as for a link inside a link', (_name, construct) => {
    expect(render(`[a ${construct}](c)\n`)).toMatch(/^<p>\[a /u);
  });

  it.each([
    ['an inline footnote', '^[b]'],
    ['a highlight', '==b=='],
    ['a tag', '#b'],
    ['a comment', '%%b%%'],
    ['inline math', '$b$'],
    ['a block id', '^b']
  ])('reads %s inside a link text', (_name, construct) => {
    expect(render(`[a ${construct}](c)\n`)).toMatch(/^<p><a href="c">a /u);
  });

  it('renders what it reads', () => {
    expect(render('[[a|b]] [[c#d]] ![[e]] #f $g$ [^h&i]\n\n[^h&i]: j\n\n$$\nk\n$$\n\n- [ ] l\n- [x] m\n')).toMatchInlineSnapshot(`
      "<p><a class="internal-link" href="a" data-href="a">b</a> <a class="internal-link" href="c#d" data-href="c#d">c#d</a> <span class="internal-embed" src="e" data-href="e">e</span> <a class="tag" href="#f">#f</a> <span class="math math-inline">g</span> <sup class="footnote-ref" data-footnote="h&amp;i">h&amp;i</sup></p>
      <div class="footnote-definition" id="fn-h&amp;i">
      <sup class="footnote-label">h&amp;i</sup> <p>j</p>
      </div>
      <div class="math math-block">k</div>
      <ul>
      <li class="task-list-item" data-task=" "><input class="task-list-item-checkbox" type="checkbox" data-task=" " disabled> l</li>
      <li class="task-list-item" data-task="x"><input class="task-list-item-checkbox" type="checkbox" data-task="x" checked disabled> m</li>
      </ul>
      "
    `);
  });

  it('takes the line break after a task marker with nothing after it', () => {
    expect(render('- [ ]\n  a\n')).toMatchInlineSnapshot(`
      "<ul>
      <li class="task-list-item" data-task=" "><input class="task-list-item-checkbox" type="checkbox" data-task=" " disabled> a</li>
      </ul>
      "
    `);
  });

  it('keeps a quote whose first block is no paragraph a quote', () => {
    expect(render('> [!note]: a\n')).toMatchInlineSnapshot(`
      "<blockquote>
      </blockquote>
      "
    `);
  });

  it('reads a block id that ends a line of a link text', () => {
    expect(render('[a ^b\nc](d)\n')).toMatch(/^<p><a href="d">a /u);
  });

  it('keeps a closing sequence a heading ends with when other whitespace follows it', () => {
    const noBreakSpace = String.fromCodePoint(NO_BREAK_SPACE);
    expect(render(`# a #${noBreakSpace}\n`)).toBe(`<h1>a #${noBreakSpace}</h1>\n`);
  });

  it('ends an unclosed block at the end of the document', () => {
    const md = createObsidianMarkdownIt(OBSIDIAN);
    const ranges = ['$$\na\n \n\n', '$$\na\n\n\n  '].map((markdown) => md.parse(markdown, {}).map((token) => getObsidianTokenRange(token)).find(Boolean));
    expect(ranges).toMatchInlineSnapshot(`
      [
        {
          "from": 0,
          "to": 7,
        },
        {
          "from": 0,
          "to": 9,
        },
      ]
    `);
  });

  it('does not count an escaped delimiter as leaving a block open', () => {
    expect(render('a \\$$ b\n$$\nc\n$$\n')).toMatchInlineSnapshot(`
      "<p>a $$ b</p>
      <div class="math math-block">c</div>
      "
    `);
  });

  it('ends a heading before a closing sequence its text does not end with', () => {
    expect(render('# a \\# #\n')).toMatchInlineSnapshot(`
      "<h1>a #</h1>
      "
    `);
  });

  it('leaves a block rule the instance turned off turned off', () => {
    const md = new MarkdownIt().disable(['blockquote', 'reference']).use(markdownItObsidianSyntax, OBSIDIAN);
    expect(md.render('> [!note] a\n\n[b]: c\n')).toMatchInlineSnapshot(`
      "<p>&gt; [!note] a</p>
      <p>[b]: c</p>
      "
    `);
  });
});
