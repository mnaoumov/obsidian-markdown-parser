import {
  describe,
  expect,
  it
} from 'vitest';

import type {
  BlockTokenizer,
  Eat,
  InlineTokenizer,
  RemarkTokenizers
} from './parser.ts';

import { parseRemark } from './parse.ts';
import {
  LineOffsets,
  RemarkParser
} from './parser.ts';

// A parser whose only block tokenizer is `block`, with the inline tokenizers given.
function parserWith(text: string, block: BlockTokenizer, inline: Partial<Record<'text', InlineTokenizer>> = {}): RemarkParser {
  const tokenizers: RemarkTokenizers = {
    block: { paragraph: block },
    // A name with no tokenizer in the set is skipped.
    blockMethods: ['blankLine', 'paragraph'],
    inline,
    inlineMethods: ['text'],
    interruptBlockquote: [],
    interruptList: [],
    interruptParagraph: []
  };
  return new RemarkParser(text, tokenizers);
}

describe('LineOffsets', () => {
  it('keeps the offset of a line past the document, and has none for a line never set', () => {
    const offsets = new LineOffsets(1);
    offsets.set(10, 3);
    offsets.set(-1, 4);
    expect(offsets.get(10)).toBe(3);
    expect(offsets.get(-1)).toBe(4);
    expect(offsets.get(11)).toBeNull();
    expect(offsets.has(1)).toBe(false);
  });
});

describe('RemarkParser', () => {
  it('counts lines over a mix of carriage returns and line feeds', () => {
    const [paragraph] = parseRemark('a\rb\nc').children;
    expect(paragraph?.position).toEqual({
      end: { column: 2, line: 3, offset: 5 },
      indent: [1, 1],
      start: { column: 1, line: 1, offset: 0 }
    });
  });

  it('gives no offset for a point outside the document', () => {
    const parser = parserWith('a\nb', () => undefined);
    expect(parser.toOffset(0, 1)).toBe(-1);
    expect(parser.toOffset(4, 1)).toBe(-1);
    expect(parser.toOffset(2, 2)).toBe(3);
  });

  it('refuses a tokenizer that eats nothing', () => {
    expect(() => parserWith('a', () => undefined).parse()).toThrow('Infinite loop');
  });

  it('refuses an eat of more than is left', () => {
    expect(() => parserWith('a', (_parser, eat, value) => eat.add(`${value}b`, { type: 'text', value })).parse()).toThrow('Incorrectly eaten value');
  });

  it('refuses an eat once nothing is being tokenized', () => {
    let kept: Eat | undefined;
    parserWith('a', (_parser, eat, value) => {
      kept = eat;
      return eat.add(value, { type: 'text', value });
    }).parse();
    expect(() => kept?.('')).toThrow('Nothing is being tokenized');
  });

  it('refuses a start character that is not ASCII', () => {
    const text: InlineTokenizer = { locator: () => -1, startCharacters: 'é', tokenize: () => undefined };
    const parser = parserWith('a', (current, eat, value) => eat.add(value, { children: current.tokenizeInline(value, eat.now()), type: 'paragraph' }), { text });
    expect(() => parser.parse()).toThrow('A start character must be ASCII: é');
  });

  it('fills in the indent of the lines eaten between two text runs that merge', () => {
    const parser = parserWith('a\n\n\nb', (_parser, eat, value) => {
      if (value.startsWith('\n')) {
        eat('\n');
        return true;
      }
      return eat.add(value.charAt(0), { type: 'text', value: value.charAt(0) });
    });
    parser.offset.set(3, 2);
    expect(parser.parse().children).toEqual([
      {
        position: { end: { column: 2, line: 4, offset: 5 }, indent: [1, 3, 1], start: { column: 1, line: 1, offset: 0 } },
        type: 'text',
        value: 'ab'
      }
    ]);
  });
});
