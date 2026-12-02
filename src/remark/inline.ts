/**
 * @file
 *
 * The inline tokenizers of the `remark-parse` 8 engine: a TypeScript port of `remark-parse` 8.0.3's inline tokenizers
 * and their locators (MIT, Titus Wormer), in `commonmark` and `gfm` mode, with `trim` replaced by
 * `String.prototype.trim`. Obsidian runs them unedited.
 *
 * They are Obsidian's inline algorithm: each construct is matched by the first tokenizer, in a fixed order, that
 * reads it at the earliest position any of them could start, with no delimiter stack and no flanking rules.
 */

/* eslint-disable complexity, no-magic-numbers, no-useless-assignment, no-useless-return, unicorn/consistent-boolean-name, unicorn/no-declarations-before-early-exit, unicorn/prefer-code-point, unicorn/prefer-combined-guards, unicorn/prefer-else-if, unicorn/prefer-includes-over-repeated-comparisons, unicorn/prefer-simple-condition-first, unicorn/prefer-switch -- A line-for-line port of upstream tokenizers: their control flow, counters, names and UTF-16 code units stay as upstream wrote them. */

import type {
  Eat,
  InlineTokenizer,
  InlineTokenizerName,
  LocatedIndex,
  RemarkParser,
  TokenizerResult,
  TokenizeScope
} from './parser.ts';
import type {
  RemarkNode,
  RemarkReferenceType
} from './types.ts';

import {
  HTML_TAG_RE,
  isWhitespaceCharacter,
  normalizeIdentifier
} from './block.ts';
import { decodeEntities } from './entities.ts';
import { scanMemoSettings } from './parser.ts';

const AUTO_LINK_MAILTO = 'mailto:';
// The markers each locator finds the first of.
interface Markers {
  readonly firstCodes: readonly number[];
  // Whether an ASCII code starts any of the prefixes, all of which start with ASCII.
  readonly isFirstCode: Uint8Array;
  readonly prefixes: readonly string[];
}
const HTML_LINK_OPEN_RE = /^<a /iu;
const HTML_LINK_CLOSE_RE = /^<\/a>/iu;
const WORD_CHARACTER_RE = /\w/u;
const MIN_BREAK_LENGTH = 2;
const ASCII_CODE_COUNT = 128;
const URL_PREFIXES = markersOf(['www.', 'http://', 'https://']);
const EMPHASIS_MARKERS = markersOf(['*', '_']);
const STRONG_MARKERS = markersOf(['**', '__']);
// A locator `text` asks, its slot in the inline methods, and the markers it finds the first of, if any.
interface TextLocator {
  readonly locator: InlineTokenizer['locator'];
  readonly markers?: Markers;
  readonly slot: number;
}
const TEXT_LOCATORS = new WeakMap<Partial<Record<InlineTokenizerName, InlineTokenizer>>, TextLocator[]>();
const TEXT_ONLY_TOKENIZERS = new WeakMap<Partial<Record<InlineTokenizerName, InlineTokenizer>>, Partial<Record<InlineTokenizerName, InlineTokenizer>>>();
// The locators that find the first of several markers, which `locateAfterStart` remembers marker by marker.
const MARKERS_OF_LOCATOR = new Map<InlineTokenizer['locator'], Markers>([
  [locateEmphasis, EMPHASIS_MARKERS],
  [locateStrong, STRONG_MARKERS],
  [locateUrl, URL_PREFIXES]
]);

/**
 * The inline tokenizers.
 */
export const INLINE_TOKENIZERS: Readonly<Partial<Record<InlineTokenizerName, InlineTokenizer>>> = {
  autoLink: { locator: locateTag, notInLink: true, startCharacters: '<', tokenize: autoLink },
  break: { locator: locateBreak, startCharacters: ' \n', tokenize: hardBreak },
  code: { locator: locateInlineCode, startCharacters: '`', tokenize: inlineCode },
  deletion: { locator: locateDelete, startCharacters: '~', tokenize: strikethrough },
  email: { locator: locateEmail, notInLink: true, tokenize: email },
  emphasis: { locator: locateEmphasis, startCharacters: '*_', tokenize: emphasis },
  escape: { locator: locateEscape, startCharacters: '\\', tokenize: escape },
  html: { locator: locateTag, startCharacters: '<', tokenize: inlineHtml },
  link: { locator: locateLink, startCharacters: '![', tokenize: link },
  reference: { locator: locateLink, startCharacters: '![', tokenize: reference },
  strong: { locator: locateStrong, startCharacters: '*_', tokenize: strong },
  text: { locator: () => -1, tokenize: text },
  // `literalUrl` reads `http://` and `https://` in any case, and `www.` in lower case only.
  url: { locator: locateUrl, notInLink: true, startCharacters: 'hHw', tokenize: literalUrl }
};

function autoLink(parser: RemarkParser, eat: Eat, value: string, silent: boolean): TokenizerResult {
  let subvalue = '';
  const length = value.length;
  let index = 0;
  let hasAtCharacter = false;
  let linkValue = '';
  let character = '';

  if (!value.startsWith('<')) {
    return;
  }

  index++;
  subvalue = '<';

  // Each run is sliced once it ends: one string added to per character was most of what an HTML tag's `<` cost here.
  let start = index;
  while (index < length) {
    character = value.charAt(index);

    if (
      isWhitespaceCharacter(character)
      || character === '>'
      || character === '@'
      || (character === ':' && value.charAt(index + 1) === '/')
    ) {
      break;
    }

    index++;
  }

  if (index === start) {
    return;
  }

  linkValue += value.slice(start, index);

  character = value.charAt(index);
  linkValue += character;
  index++;

  if (character === '@') {
    hasAtCharacter = true;
  } else {
    if (character !== ':' || value.charAt(index + 1) !== '/') {
      return;
    }

    linkValue += '/';
    index++;
  }

  start = index;
  while (index < length) {
    character = value.charAt(index);

    if (isWhitespaceCharacter(character) || character === '>') {
      break;
    }

    index++;
  }

  const queue = value.slice(start, index);
  character = value.charAt(index);

  if (!queue || character !== '>') {
    return;
  }

  if (silent) {
    return true;
  }

  linkValue += queue;
  let content = linkValue;
  subvalue += linkValue + character;
  const now = eat.now();
  now.column++;
  now.offset++;

  if (hasAtCharacter) {
    if (linkValue.slice(0, AUTO_LINK_MAILTO.length).toLowerCase() === AUTO_LINK_MAILTO) {
      content = content.slice(AUTO_LINK_MAILTO.length);
      now.column += AUTO_LINK_MAILTO.length;
      now.offset += AUTO_LINK_MAILTO.length;
    } else {
      linkValue = AUTO_LINK_MAILTO + linkValue;
    }
  }

  const children = withTextOnly(parser, () => parser.tokenizeInline(content, now));

  return eat.add(subvalue, {
    children,
    title: null,
    type: 'link',
    url: decodeEntities(linkValue, { nonTerminated: false })
  });
}

function countOf(value: string, character: string): number {
  let count = 0;
  let index = value.indexOf(character);

  while (index !== -1) {
    count++;
    index = value.indexOf(character, index + character.length);
  }

  return count;
}

function email(parser: RemarkParser, eat: Eat, value: string, silent: boolean): TokenizerResult {
  let index = 0;
  const length = value.length;
  let firstDot = -1;

  let code = value.charCodeAt(index);

  while (isAlphanumericalCode(code) || code === 43 || code === 45 || code === 46 || code === 95) {
    code = value.charCodeAt(++index);
  }

  if (index === 0) {
    return;
  }

  if (code !== 64) {
    return;
  }

  index++;

  while (index < length) {
    code = value.charCodeAt(index);

    if (isAlphanumericalCode(code) || code === 45 || code === 46 || code === 95) {
      index++;

      if (firstDot === -1 && code === 46) {
        firstDot = index;
      }

      continue;
    }

    break;
  }

  if (firstDot === -1 || firstDot === index || code === 45 || code === 95) {
    return;
  }

  if (code === 46) {
    index--;
  }

  const content = value.slice(0, index);

  if (silent) {
    return true;
  }

  const children = withTextOnly(parser, () => parser.tokenizeInline(content, eat.now()));

  return eat.add(content, {
    children,
    title: null,
    type: 'link',
    url: AUTO_LINK_MAILTO + decodeEntities(content, { nonTerminated: false })
  });
}

function emphasis(parser: RemarkParser, eat: Eat, value: string, silent: boolean): TokenizerResult {
  const character = value.charAt(0);

  if (character !== '*' && character !== '_') {
    return;
  }

  const close = findEmphasisClose(parser, value, character);

  if (close === -1) {
    return;
  }

  if (silent) {
    return true;
  }

  // The content is everything between the markers, escapes included.
  const queue = value.slice(1, close);
  const now = eat.now();
  now.column++;
  now.offset++;

  // The children are read before the eat, which `eat.add` needs: no inline tokenizer reads what the eat changes.
  return eat.add(value.slice(0, close + 1), {
    children: parser.tokenizeInline(queue, now),
    type: 'emphasis'
  });
}

function escape(_parser: RemarkParser, eat: Eat, value: string, silent: boolean): TokenizerResult {
  if (value.startsWith('\\')) {
    const character = value.charAt(1);

    if (character && isEscapable(character)) {
      if (silent) {
        return true;
      }

      return eat.add(`\\${character}`, character === '\n' ? { type: 'break' } : { type: 'text', value: character });
    }
  }

  return;
}

/*
 * The index of the marker that closes the emphasis `value` opens, or `-1`: upstream's scan, which builds no queue. An
 * opener that never closes scans to the end of its text, so a run of them cost the square of the text. The scan's state
 * at a marker is its index, whether the character before was the marker and whether the content so far holds more
 * than whitespace, and the same state always ends the same way, so each is remembered by its index in the text and a
 * later opener stops at the first state an earlier one passed.
 */
function findEmphasisClose(parser: RemarkParser, value: string, marker: string): number {
  const memo = parser.scanMemo(marker === '*' ? 'emphasis*' : 'emphasis_', value);
  const markerCode = marker.charCodeAt(0);
  const visited: number[] = [];
  const length = value.length;
  let index = 1;
  let character = '';
  let hasContent = false;
  let close = -1;

  while (index < length) {
    const previous = character;

    if (memo && value.charCodeAt(index) === markerCode) {
      const key = ((memo.base + index) * 4) + (previous === marker ? 2 : 0) + (hasContent ? 1 : 0);
      const known = memo.map.get(key);

      if (known !== undefined) {
        close = known === -1 ? -1 : known - memo.base;
        break;
      }

      visited.push(key);
    }

    character = value.charAt(index);

    if (character === marker) {
      character = value.charAt(++index);

      if (character !== marker) {
        if (!hasContent || previous === marker) {
          break;
        }

        if (marker === '_' && isWordCharacter(character)) {
          hasContent = true;
          continue;
        }

        close = index - 1;
        break;
      }

      hasContent = true;
    }

    if (character === '\\') {
      hasContent = true;
      character = value.charAt(++index);
    }

    if (!hasContent && character.trim()) {
      hasContent = true;
    }

    index++;
  }

  if (memo) {
    const found = close === -1 ? -1 : memo.base + close;

    for (const key of visited) {
      memo.map.set(key, found);
    }
  }

  return close;
}

function hardBreak(_parser: RemarkParser, eat: Eat, value: string, silent: boolean): TokenizerResult {
  const length = value.length;
  let index = -1;
  let queue = '';

  while (++index < length) {
    const character = value.charAt(index);

    if (character === '\n') {
      if (index < MIN_BREAK_LENGTH) {
        return;
      }

      if (silent) {
        return true;
      }

      queue += character;

      return eat.add(queue, { type: 'break' });
    }

    if (character !== ' ') {
      return;
    }

    queue += character;
  }

  return;
}

/*
 * Whether a `]` follows the start of `value`. A link or a reference without one scans to the end of its text before it
 * fails, so a run of unclosed brackets cost the square of the text.
 */
function hasClosingBracket(parser: RemarkParser, value: string): boolean {
  const scope = parser.scopeOf(value);
  return (scope ? scope.indexOf(value, ']', 1) : locateClosingBracket(parser, value, 1)) !== -1;
}

function inlineCode(_parser: RemarkParser, eat: Eat, value: string, silent: boolean): TokenizerResult {
  let length = value.length;
  let index = 0;
  let closingFenceStart: number | undefined;
  let closingFenceEnd: number | undefined;

  while (index < length) {
    if (value.charCodeAt(index) !== 96) {
      break;
    }

    index++;
  }

  if (index === 0 || index === length) {
    return;
  }

  let openingFenceEnd = index;

  /*
   * The closing fence is the first backtick run as long as the opening one. Upstream reads every character up to it; the
   * engine's native search jumps from run to run instead, which on a line of many short code spans was a quarter of the
   * parse.
   */
  for (let runStart = value.indexOf('`', index); runStart !== -1; runStart = value.indexOf('`', index)) {
    index = runStart + 1;
    while (value.charCodeAt(index) === 96) {
      index++;
    }

    if (index - runStart === openingFenceEnd) {
      closingFenceStart = runStart;
      closingFenceEnd = index;
      break;
    }
  }

  if (closingFenceStart === undefined || closingFenceEnd === undefined) {
    return;
  }

  if (silent) {
    return true;
  }

  // Remove the first and last space or line feed, when both exist and the content holds other characters.
  index = openingFenceEnd;
  length = closingFenceStart;
  let code = value.charCodeAt(index);
  const next = value.charCodeAt(length - 1);
  if (length - index > 2 && (code === 32 || code === 10) && (next === 32 || next === 10)) {
    let found = false;
    index++;
    length--;

    while (index < length) {
      code = value.charCodeAt(index);

      if (code !== 32 && code !== 10) {
        found = true;
        break;
      }

      index++;
    }

    if (found) {
      openingFenceEnd++;
      closingFenceStart--;
    }
  }

  return eat.add(value.slice(0, closingFenceEnd), {
    type: 'inlineCode',
    value: value.slice(openingFenceEnd, closingFenceStart)
  });
}

function inlineHtml(parser: RemarkParser, eat: Eat, value: string, silent: boolean): TokenizerResult {
  const length = value.length;

  if (!value.startsWith('<') || length < 3) {
    return;
  }

  const character = value.charAt(1);

  if (!isAlphabeticalCode(character.charCodeAt(0)) && character !== '?' && character !== '!' && character !== '/') {
    return;
  }

  const match = HTML_TAG_RE.exec(value);

  if (!match) {
    return;
  }

  if (silent) {
    return true;
  }

  const subvalue = match[0];

  if (!parser.inLink && HTML_LINK_OPEN_RE.test(subvalue)) {
    parser.inLink = true;
  } else if (parser.inLink && HTML_LINK_CLOSE_RE.test(subvalue)) {
    parser.inLink = false;
  }

  return eat.add(subvalue, { type: 'html', value: subvalue });
}

function isAlphabeticalCode(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 65 && code <= 90);
}

function isAlphanumericalCode(code: number): boolean {
  return isAlphabeticalCode(code) || isDecimalCode(code);
}

function isDecimalCode(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isEscapable(character: string): boolean {
  return '\\`*{}[]()#+-.!_>~|\n"$%&\',/:;<=?@^'.includes(character);
}

function isGfmAtext(code: number): boolean {
  return isAlphanumericalCode(code) || code === 43 || code === 45 || code === 46 || code === 95;
}

function isWordCharacter(character: string): boolean {
  return WORD_CHARACTER_RE.test(character.charAt(0));
}

function link(parser: RemarkParser, eat: Eat, value: string, silent: boolean): TokenizerResult {
  let subvalue = '';
  let index = 0;
  let character = value.charAt(0);
  let closed = false;
  let opening = 0;
  let isImage = false;
  let title = '';
  let marker = '';
  let url = '';

  // Detect whether this is an image.
  if (character === '!') {
    isImage = true;
    subvalue = character;
    character = value.charAt(++index);
  }

  // Eat the opening.
  if (character !== '[') {
    return;
  }

  // Exit when this is a link and the tokenizer is already inside one.
  if (!isImage && parser.inLink) {
    return;
  }

  if (!hasClosingBracket(parser, value)) {
    return;
  }

  subvalue += character;
  let queue = '';
  index++;

  // Eat the content. Every run read below is one slice of `value`, taken once it ends, where upstream added each
  // character to a string.
  const length = value.length;
  const now = eat.now();
  let depth = 0;
  const contentStart = index;
  let contentEnd = index;

  now.column += index;
  now.offset += index;

  while (index < length) {
    character = value.charAt(index);

    if (character === '`') {
      // Inline code in the link content.
      let count = 1;

      while (value.charAt(index + 1) === '`') {
        index++;
        count++;
      }

      if (!opening) {
        opening = count;
      } else if (count >= opening) {
        opening = 0;
      }
    } else if (character === '\\') {
      // Brackets can be escaped.
      index++;
    } else if (character === '[') {
      // In `gfm` mode, brackets in code still count.
      depth++;
    } else if (character === ']') {
      if (depth) {
        depth--;
      } else {
        if (value.charAt(index + 1) !== '(') {
          return;
        }

        contentEnd = index;
        closed = true;
        index++;

        break;
      }
    }

    index++;
  }

  // Eat the content's closing.
  if (!closed) {
    return;
  }

  const content = value.slice(contentStart, contentEnd);
  subvalue += `${content}](`;
  index++;

  // Eat white space.
  while (index < length) {
    character = value.charAt(index);

    if (!isWhitespaceCharacter(character)) {
      break;
    }

    subvalue += character;
    index++;
  }

  // Eat the URL.
  character = value.charAt(index);
  queue = '';
  let beforeUrl = subvalue;

  if (character === '<') {
    index++;
    beforeUrl += '<';

    while (index < length) {
      character = value.charAt(index);

      if (character === '>') {
        break;
      }

      if (character === '\n') {
        return;
      }

      queue += character;
      index++;
    }

    if (value.charAt(index) !== '>') {
      return;
    }

    subvalue += `<${queue}>`;
    url = queue;
    index++;
  } else {
    // Upstream's check for a title marker right after a run of white space here never holds: the white space ends the
    // URL first.
    const urlStart = index;

    while (index < length) {
      character = value.charAt(index);

      if (isWhitespaceCharacter(character)) {
        break;
      }

      if (character === '(') {
        depth++;
      } else if (character === ')') {
        if (depth === 0) {
          break;
        }

        depth--;
      }

      // An escaped character is read with its backslash.
      if (character === '\\') {
        index++;
      }

      index++;
    }

    queue = value.slice(urlStart, index);
    subvalue += queue;
    url = queue;
    index = subvalue.length;
  }

  // Eat white space.
  queue = '';

  while (index < length) {
    character = value.charAt(index);

    if (!isWhitespaceCharacter(character)) {
      break;
    }

    queue += character;
    index++;
  }

  character = value.charAt(index);
  subvalue += queue;
  let beforeTitle = '';

  // Eat the title.
  if (queue && (character === '"' || character === '\'' || character === '(')) {
    index++;
    subvalue += character;
    queue = '';
    marker = character === '(' ? ')' : character;
    beforeTitle = subvalue;

    // The marker cannot occur inside the title.
    while (index < length) {
      character = value.charAt(index);

      if (character === marker) {
        break;
      }

      if (character === '\\') {
        queue += '\\';
        character = value.charAt(++index);
      }

      index++;
      queue += character;
    }

    character = value.charAt(index);

    if (character !== marker) {
      return;
    }

    title = queue;
    subvalue += queue + character;
    index++;

    while (index < length) {
      character = value.charAt(index);

      if (!isWhitespaceCharacter(character)) {
        break;
      }

      subvalue += character;
      index++;
    }
  }

  if (value.charAt(index) !== ')') {
    return;
  }

  if (silent) {
    return true;
  }

  subvalue += ')';

  url = parser.decodeRaw(parser.unescape(url), eat.test(beforeUrl).end, false);

  if (title) {
    const titleStart = eat.test(beforeTitle).end;
    title = parser.decodeRaw(parser.unescape(title), titleStart);
  }

  if (isImage) {
    return eat.add(subvalue, {
      alt: parser.decodeRaw(parser.unescape(content), now) || null,
      title: title || null,
      type: 'image',
      url
    });
  }

  const exit = parser.enterLink();
  const children = parser.tokenizeInline(content, now);
  exit();

  return eat.add(subvalue, {
    children,
    title: title || null,
    type: 'link',
    url
  });
}

function literalUrl(parser: RemarkParser, eat: Eat, value: string, silent: boolean): TokenizerResult {
  const length = value.length;
  let protocolless = false;
  let index = 0;

  // `WWW.` does not work.
  if (value.startsWith('www.')) {
    protocolless = true;
    index = 4;
  } else if (value.slice(0, 7).toLowerCase() === 'http://') {
    index = 7;
  } else if (value.slice(0, 8).toLowerCase() === 'https://') {
    index = 8;
  } else {
    return;
  }

  // Act as if the start were a dot.
  let previousDot = index - 1;

  // Parse a valid domain.
  const start = index;
  const dots: number[] = [];
  let code = NaN;

  while (index < length) {
    code = value.charCodeAt(index);

    if (code === 46) {
      // Dots may not follow each other.
      if (previousDot === index - 1) {
        break;
      }

      dots.push(index);
      previousDot = index;
      index++;
      continue;
    }

    if (isAlphanumericalCode(code) || code === 45 || code === 95) {
      index++;
      continue;
    }

    break;
  }

  // Ignore a final dot.
  if (code === 46) {
    dots.pop();
    index--;
  }

  // Without dots, exit.
  if (dots[0] === undefined) {
    return;
  }

  // An underscore in the last two domain parts ends it: `www.sub_domain.example.com` is a link, `www.ex_ample.com` is not.
  const lastTwoPartsStart = dots.length < 2 ? start : (dots.at(-2) ?? 0) + 1;

  if (value.slice(lastTwoPartsStart, index).includes('_')) {
    return;
  }

  if (silent) {
    return true;
  }

  let end = index;
  const pathStart = index;

  // Parse a path.
  while (index < length) {
    code = value.charCodeAt(index);

    if (isWhitespaceCharacter(String.fromCharCode(code)) || code === 60) {
      break;
    }

    index++;

    if (
      code !== 33
      && code !== 42
      && code !== 44
      && code !== 46
      && code !== 58
      && code !== 63
      && code !== 95
      && code !== 126
    ) {
      end = index;
    }
  }

  index = end;

  // A path ending in more closing than opening parentheses drops the extra ones.
  if (value.charCodeAt(index - 1) === 41) {
    let path = value.slice(pathStart, index);
    const leftCount = countOf(path, '(');
    let rightCount = countOf(path, ')');

    while (rightCount > leftCount) {
      index = pathStart + path.lastIndexOf(')');
      path = value.slice(pathStart, index);
      rightCount--;
    }
  }

  if (value.charCodeAt(index - 1) === 59) {
    // A final semicolon is no part of the URL either.
    index--;

    // Nor is a final character reference.
    if (isAlphabeticalCode(value.charCodeAt(index - 1))) {
      end = index - 2;

      while (isAlphabeticalCode(value.charCodeAt(end))) {
        end--;
      }

      if (value.charCodeAt(end) === 38) {
        index = end;
      }
    }
  }

  const content = value.slice(0, index);
  let urlValue = decodeEntities(content, { nonTerminated: false });

  if (protocolless) {
    urlValue = `http://${urlValue}`;
  }

  const children = withTextOnly(parser, () => parser.tokenizeInline(content, eat.now()));

  return eat.add(content, { children, title: null, type: 'link', url: urlValue });
}

/*
 * `locator` from index 1 of `value`, remembered under its `slot` in the innermost `tokenize` call's memos. Each locator
 * finds the first place at or after where it starts, so what it found from an earlier start still holds for any start
 * up to that place, and a construct that is far off or absent is not searched for over the rest of the text again for
 * every position before it.
 */
function locateAfterStart(parser: RemarkParser, value: string, base: number, located: LocatedIndex[], entry: TextLocator): number {
  const from = base + 1;
  let last = located[entry.slot];

  if (!last) {
    last = { at: -1, from: Infinity };
    located[entry.slot] = last;
  } else if (last.from <= from && (last.at === -1 || from <= last.at)) {
    return last.at === -1 ? -1 : last.at - base;
  }

  const position = entry.markers ? locateEachAfterStart(entry.markers, value, base, last) : entry.locator(parser, value, 1);
  last.at = position === -1 ? -1 : base + position;
  last.from = from;
  return position;
}

function locateBreak(_parser: RemarkParser, value: string, fromIndex: number): number {
  let index = value.indexOf('\n', fromIndex);

  while (index > fromIndex) {
    if (value.charAt(index - 1) !== ' ') {
      break;
    }

    index--;
  }

  return index;
}

function locateClosingBracket(_parser: RemarkParser, value: string, fromIndex: number): number {
  return value.indexOf(']', fromIndex);
}

function locateDelete(_parser: RemarkParser, value: string, fromIndex: number): number {
  return value.indexOf('~~', fromIndex);
}

/*
 * The first of the `markers` from index 1 of `value`, each marker remembered on its own in `entry`. A search for all of
 * them at once stops at the nearest, so the next search past it read the text up to every other marker again, character
 * by character; each marker's own search is the engine's native string search instead, and runs on from where that
 * marker was last found, so the text is read once per marker over the whole `tokenize` call.
 */
function locateEachAfterStart(markers: Markers, value: string, base: number, entry: LocatedIndex): number {
  const from = base + 1;
  const { prefixes } = markers;
  const count = prefixes.length;
  let alternatives = entry.alternatives;
  if (!alternatives) {
    alternatives = [];
    for (let alternative = 0; alternative < count; alternative++) {
      alternatives.push({ at: -1, from: Infinity });
    }
    entry.alternatives = alternatives;
  }

  let nearest = -1;
  for (let alternative = 0; alternative < count; alternative++) {
    const last = alternatives[alternative];
    if (!last) {
      continue;
    }
    if (!(last.from <= from && (last.at === -1 || from <= last.at))) {
      const index = value.indexOf(prefixes[alternative] ?? '', 1);
      last.at = index === -1 ? -1 : base + index;
      last.from = from;
    }
    if (last.at !== -1 && (nearest === -1 || last.at < nearest)) {
      nearest = last.at;
    }
  }

  return nearest === -1 ? -1 : nearest - base;
}

function locateEmail(_parser: RemarkParser, value: string, fromIndex: number): number {
  let from = fromIndex;

  // An `@` with no address character before it is skipped, and the search goes on after it.
  for (;;) {
    const at = value.indexOf('@', from);

    if (at === -1) {
      return -1;
    }

    if (at === from || !isGfmAtext(value.charCodeAt(at - 1))) {
      from = at + 1;
      continue;
    }

    let position = at;

    while (position > from && isGfmAtext(value.charCodeAt(position - 1))) {
      position--;
    }

    return position;
  }
}

function locateEmphasis(_parser: RemarkParser, value: string, fromIndex: number): number {
  return locateFirst(EMPHASIS_MARKERS, value, fromIndex);
}

function locateEscape(_parser: RemarkParser, value: string, fromIndex: number): number {
  return value.indexOf('\\', fromIndex);
}

/*
 * The first index at or after `fromIndex` where one of the `markers` starts, or `-1`. One search for all the
 * alternatives stops at the first: a search per alternative, as upstream makes, reads the rest of the text for each one
 * that is absent, and the locators are asked again at every construct.
 */
function locateFirst(markers: Markers, value: string, fromIndex: number): number {
  // A scan by character code allocates nothing, where a regular expression's match makes an array at every text run.
  const { firstCodes, isFirstCode, prefixes } = markers;
  const length = value.length;
  const count = prefixes.length;

  for (let index = fromIndex; index < length; index++) {
    const code = value.charCodeAt(index);

    // Most characters start no marker, and one table read says so.
    if (code >= ASCII_CODE_COUNT || isFirstCode[code] === 0) {
      continue;
    }

    // An indexed loop: an `entries()` iterator per character cost more than the scan itself on long notes.
    for (let alternative = 0; alternative < count; alternative++) {
      if (firstCodes[alternative] === code && value.startsWith(prefixes[alternative] ?? '', index)) {
        return index;
      }
    }
  }

  return -1;
}

function locateInlineCode(_parser: RemarkParser, value: string, fromIndex: number): number {
  return value.indexOf('`', fromIndex);
}

function locateLink(_parser: RemarkParser, value: string, fromIndex: number): number {
  const linkIndex = value.indexOf('[', fromIndex);

  // An image's `![` is found first only when its `[` is the first one, so only the character before that is read.
  return linkIndex > fromIndex && value.charAt(linkIndex - 1) === '!' ? linkIndex - 1 : linkIndex;
}

function locateStrong(_parser: RemarkParser, value: string, fromIndex: number): number {
  return locateFirst(STRONG_MARKERS, value, fromIndex);
}

function locateTag(_parser: RemarkParser, value: string, fromIndex: number): number {
  return value.indexOf('<', fromIndex);
}

function locateUrl(_parser: RemarkParser, value: string, fromIndex: number): number {
  return locateFirst(URL_PREFIXES, value, fromIndex);
}

function markersOf(prefixes: readonly string[]): Markers {
  const firstCodes = prefixes.map((prefix) => prefix.charCodeAt(0));
  const isFirstCode = new Uint8Array(ASCII_CODE_COUNT);
  for (const code of firstCodes) {
    isFirstCode[code] = 1;
  }
  return { firstCodes, isFirstCode, prefixes };
}

/*
 * The index of the nearest construct after the start of `value`, in the scope's text, or `Infinity` for none. A text run
 * usually ends where one construct starts, and by the next run only that construct was passed. So only its locator is
 * asked again, as long as every other locator's construct is still ahead.
 */
function nearestAfterStart(parser: RemarkParser, value: string, scope: TokenizeScope): number {
  const base = scope.length - value.length;
  const from = base + 1;
  const nearest = scope.nearest;
  const tokenizers = parser.inlineTokenizers;

  if (nearest.from <= from && nearest.tokenizers === tokenizers) {
    if (from <= nearest.at) {
      return nearest.at;
    }

    const passed = from <= nearest.otherAt ? textLocatorsOf(parser)[nearest.locatorIndex] : undefined;

    if (passed) {
      const position = locateAfterStart(parser, value, base, scope.located(), passed);
      const at = position === -1 ? Infinity : base + position;

      nearest.from = from;

      if (at <= nearest.otherAt) {
        nearest.at = at;
      } else {
        // Another locator's construct is the nearest now, and which one comes after it is not known.
        nearest.at = nearest.otherAt;
        nearest.otherAt = -1;
      }

      return nearest.at;
    }
  }

  const located = scope.located();
  const locators = textLocatorsOf(parser);
  let nearestAt = Infinity;
  let otherAt = Infinity;
  let locatorIndex = 0;

  let index = -1;

  for (const entry of locators) {
    index++;

    const position = locateAfterStart(parser, value, base, located, entry);

    if (position === -1) {
      continue;
    }

    const at = base + position;

    if (at < nearestAt) {
      otherAt = nearestAt;
      nearestAt = at;
      locatorIndex = index;
    } else if (at < otherAt) {
      otherAt = at;
    }
  }

  nearest.at = nearestAt;
  nearest.from = from;
  nearest.locatorIndex = locatorIndex;
  nearest.otherAt = otherAt;
  nearest.tokenizers = tokenizers;

  return nearestAt;
}

function reference(parser: RemarkParser, eat: Eat, value: string, silent: boolean): TokenizerResult {
  let character = value.charAt(0);
  let index = 0;
  const length = value.length;
  let intro = '';
  let isImage = false;
  let referenceType: RemarkReferenceType = 'shortcut';
  let identifier = '';
  let bracketed = false;

  // Check whether this is an image.
  if (character === '!') {
    isImage = true;
    intro = character;
    character = value.charAt(++index);
  }

  if (character !== '[' || !hasClosingBracket(parser, value)) {
    return;
  }

  index++;
  intro += character;
  let queue = '';

  // Eat the text.
  let depth = 0;

  while (index < length) {
    character = value.charAt(index);

    if (character === '[') {
      bracketed = true;
      depth++;
    } else if (character === ']') {
      if (!depth) {
        break;
      }

      depth--;
    }

    if (character === '\\') {
      queue += '\\';
      character = value.charAt(++index);
    }

    queue += character;
    index++;
  }

  let subvalue = queue;
  const content = queue;
  character = value.charAt(index);

  if (character !== ']') {
    return;
  }

  index++;
  subvalue += character;
  queue = '';

  character = value.charAt(index);

  if (character === '[') {
    identifier = '';
    queue += character;
    index++;

    while (index < length) {
      character = value.charAt(index);

      if (character === '[' || character === ']') {
        break;
      }

      if (character === '\\') {
        identifier += '\\';
        character = value.charAt(++index);
      }

      identifier += character;
      index++;
    }

    character = value.charAt(index);

    if (character === ']') {
      referenceType = identifier ? 'full' : 'collapsed';
      queue += identifier + character;
      index++;
    } else {
      identifier = '';
    }

    subvalue += queue;
    queue = '';
  } else {
    if (!content) {
      return;
    }

    identifier = content;
  }

  // Brackets cannot be inside the identifier.
  if (referenceType !== 'full' && bracketed) {
    return;
  }

  subvalue = intro + subvalue;

  if (!isImage && parser.inLink) {
    return;
  }

  if (silent) {
    return true;
  }

  const now = eat.now();
  now.column += intro.length;
  now.offset += intro.length;
  identifier = referenceType === 'full' ? identifier : content;

  if (isImage) {
    return eat.add(subvalue, {
      alt: parser.decodeRaw(parser.unescape(content), now) || null,
      identifier: normalizeIdentifier(identifier),
      label: identifier,
      referenceType,
      type: 'imageReference'
    });
  }

  const exit = parser.enterLink();
  const children = parser.tokenizeInline(content, now);
  exit();

  return eat.add(subvalue, {
    children,
    identifier: normalizeIdentifier(identifier),
    label: identifier,
    referenceType,
    type: 'linkReference'
  });
}

function strikethrough(parser: RemarkParser, eat: Eat, value: string, silent: boolean): TokenizerResult {
  let character = '';
  let previous = '';
  let preceding = '';
  let subvalue = '';

  if (!value.startsWith('~~') || isWhitespaceCharacter(value.charAt(2))) {
    return;
  }

  let index = 1;
  const length = value.length;
  const now = eat.now();
  now.column += 2;
  now.offset += 2;

  while (++index < length) {
    character = value.charAt(index);

    if (character === '~' && previous === '~' && (!preceding || !isWhitespaceCharacter(preceding))) {
      if (silent) {
        return true;
      }

      // The children are read before the eat, as in `emphasis`.
      return eat.add(`~~${subvalue}~~`, {
        children: parser.tokenizeInline(subvalue, now),
        type: 'delete'
      });
    }

    subvalue += previous;
    preceding = previous;
    previous = character;
  }

  return;
}

function strong(parser: RemarkParser, eat: Eat, value: string, silent: boolean): TokenizerResult {
  let index = 0;
  let character = value.charAt(index);

  if ((character !== '*' && character !== '_') || value.charAt(++index) !== character) {
    return;
  }

  const marker = character;
  const subvalue = marker + marker;
  const length = value.length;
  index++;
  let queue = '';
  character = '';

  while (index < length) {
    character = value.charAt(index);

    if (character === marker && value.charAt(index + 1) === marker) {
      character = value.charAt(index + 2);

      if (character !== marker) {
        if (!queue.trim()) {
          return;
        }

        if (silent) {
          return true;
        }

        const now = eat.now();
        now.column += 2;
        now.offset += 2;

        // The children are read before the eat, as in `emphasis`.
        return eat.add(subvalue + queue + subvalue, {
          children: parser.tokenizeInline(queue, now),
          type: 'strong'
        });
      }
    }

    if (character === '\\') {
      queue += character;
      character = value.charAt(++index);
    }

    queue += character;
    index++;
  }

  return;
}

function text(parser: RemarkParser, eat: Eat, value: string, silent: boolean): TokenizerResult {
  if (silent) {
    return true;
  }

  let min = value.length;
  const valueScope = parser.scopeOf(value);
  const scope = valueScope && valueScope.length >= scanMemoSettings.minLocatorMemoLength ? valueScope : null;

  if (scope) {
    min = Math.min(min, nearestAfterStart(parser, value, scope) - (scope.length - value.length));
  } else {
    for (const entry of textLocatorsOf(parser)) {
      const position = entry.locator(parser, value, 1);

      if (position !== -1 && position < min) {
        min = position;
      }
    }
  }

  const subvalue = value.slice(0, min);

  // Without an ampersand the run is one text node, as `decode` would make it, with no point or handler to make first.
  if (!subvalue.includes('&')) {
    if (subvalue) {
      eat.add(subvalue, { type: 'text', value: subvalue });
    }

    return;
  }

  const now = eat.now();

  parser.decode(subvalue, now, (content, source = content) => {
    eat.add(source, { type: 'text', value: content });
  });

  return;
}

/*
 * The locators `text` asks, with their slots, for one set of inline tokenizers: built once per set, where looking each
 * one up by name at every text run cost as much as the remembered searches it led to.
 */
function textLocatorsOf(parser: RemarkParser): readonly TextLocator[] {
  const tokenizers = parser.inlineTokenizers;
  let locators = TEXT_LOCATORS.get(tokenizers);
  if (!locators) {
    locators = [];
    const methods = parser.tokenizers.inlineMethods;
    for (const [slot, name] of methods.entries()) {
      const tokenizer = tokenizers[name];
      if (name === 'text' || !tokenizer) {
        continue;
      }
      const markers = MARKERS_OF_LOCATOR.get(tokenizer.locator);
      locators.push(markers ? { locator: tokenizer.locator, markers, slot } : { locator: tokenizer.locator, slot });
    }
    TEXT_LOCATORS.set(tokenizers, locators);
  }
  return locators;
}

// Reads `read` with every inline tokenizer but `text` removed, inside a link, as autolinks read their content.
function withTextOnly(parser: RemarkParser, read: () => RemarkNode[]): RemarkNode[] {
  const tokenizers = parser.inlineTokenizers;
  const exit = parser.enterLink();
  // One text-only set per set, so its list and dispatch are built once rather than at every autolink.
  let textOnly = TEXT_ONLY_TOKENIZERS.get(tokenizers);
  if (!textOnly) {
    textOnly = tokenizers.text ? { text: tokenizers.text } : {};
    TEXT_ONLY_TOKENIZERS.set(tokenizers, textOnly);
  }
  parser.inlineTokenizers = textOnly;
  try {
    return read();
  } finally {
    parser.inlineTokenizers = tokenizers;
    exit();
  }
}

/* eslint-enable complexity, no-magic-numbers, no-useless-assignment, no-useless-return, unicorn/consistent-boolean-name, unicorn/no-declarations-before-early-exit, unicorn/prefer-code-point, unicorn/prefer-combined-guards, unicorn/prefer-else-if, unicorn/prefer-includes-over-repeated-comparisons, unicorn/prefer-simple-condition-first, unicorn/prefer-switch -- The port ends here. */
