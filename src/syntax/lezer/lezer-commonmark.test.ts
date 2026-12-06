import {
  describe,
  expect,
  it
} from 'vitest';

import { parseWithLinkReferences } from './lezer-commonmark.ts';
import { renderLezerHtml } from './lezer-html.ts';
import { createObsidianParser } from './lezer.ts';

function render(markdown: string): string {
  return renderLezerHtml(markdown, parseWithLinkReferences(createObsidianParser({ preset: 'commonmark' }), markdown));
}

describe('the CommonMark fixes', () => {
  it('reads an ATX heading with a tab after its hashes, and its closing sequence', () => {
    expect(render('#\ta ##  \n##\tb #\n#\tc#\n#\td \t\n#\t#\n')).toMatchInlineSnapshot(`
      "<h1>a</h1>
      <h2>b</h2>
      <h1>c#</h1>
      <h1>d</h1>
      <h1></h1>
      "
    `);
  });

  it('reads no link whose destination leaves a parenthesis open', () => {
    expect(render('[a](b((c)\n')).toMatchInlineSnapshot(`
      "<p>[a](b((c)</p>
      "
    `);
  });
});
