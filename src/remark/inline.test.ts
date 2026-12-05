import {
  describe,
  expect,
  it
} from 'vitest';

import { INLINE_TOKENIZERS } from './inline.ts';
import { parseRemark } from './parse.ts';
import { RemarkParser } from './parser.ts';

describe('the text tokenizer', () => {
  it('locates nothing: it eats whatever the other tokenizers leave', () => {
    const parser = new RemarkParser('a', { block: {}, blockMethods: [], inline: {}, inlineMethods: [], interruptBlockquote: [], interruptList: [], interruptParagraph: [] });
    expect(INLINE_TOKENIZERS.text?.locator(parser, 'a *b*', 0)).toBe(-1);
  });
});

describe('a literal URL', () => {
  it('leaves out a final semicolon, after a digit or after letters that are no character reference', () => {
    for (const path of ['x1', 'ab']) {
      const [paragraph] = parseRemark(`www.a.com/${path};`).children;
      const children = paragraph && 'children' in paragraph ? paragraph.children : [];
      expect(children.map((node) => node.type)).toEqual(['link', 'text']);
      // eslint-disable-next-line unicorn/prefer-https -- The engine links a `www.` URL with `http`, as upstream does.
      expect(children[0]).toMatchObject({ url: `http://www.a.com/${path}` });
    }
  });
});
