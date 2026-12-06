/**
 * @file
 *
 * Obsidian's quirks as micromark extensions: where Obsidian reads valid CommonMark differently (see `options.ts`).
 *
 * - `setextHeading: 'single-line'`: micromark's setext underline construct is disabled and wrapped by one that first
 *   checks Obsidian's rule, so an underline Obsidian does not read stays text, or is a thematic break.
 * - `emptyListItem: 'interrupts-paragraph'`: micromark's list construct is wrapped by one that lets an empty item open
 *   a list where it interrupts a paragraph, unless the line is the paragraph's setext underline.
 * - `softLineBreak: 'hard-break'`: a line ending inside inline content gets a `hardBreakTrailing` token before it, so
 *   the HTML compiler and `mdast-util-from-markdown` read it as a hard line break.
 * - `looseList: 'blank-line-anywhere'`: the HTML compiler decides whether a list is loose, from the events. A resolver
 *   marks each list the quirk makes loose, and {@link micromarkQuirksHtml} reads the mark. `parseMdast` applies the
 *   quirk to the mdast tree itself.
 * - `htmlBlock`, `htmlComment`, `characterReference`, `autolink` and `linkDefinition`: constructs in place of
 *   micromark's `htmlFlow`, `htmlText`, `autolink` and `definition` (and beside its `characterReference`, in inline
 *   content), with micromark's tokens. A character reference's and an autolink's tokens carry what Obsidian reads, which
 *   {@link micromarkQuirksHtml} and `parseMdast` render. A probe at setext underlines leaves a one-line definition that
 *   one underlines to the paragraph.
 * - `gfmTable`: {@link micromarkObsidianTable} replaces `micromark-extension-gfm-table`, with its tokens.
 * - `listItem`: `obsidianList` (`micromark-list.ts`) replaces micromark's list construct, and the other list quirks build
 *   on it.
 *
 * The list handler of {@link micromarkQuirksHtml} is adapted from micromark's HTML compiler, and its table handlers from
 * `micromark-extension-gfm-table`'s, under their MIT license (see `THIRD-PARTY-NOTICES.md`).
 */

import type {
  Code,
  CompileContext,
  Construct,
  Effects,
  Event,
  Extension,
  HtmlExtension,
  State,
  Token,
  TokenizeContext,
  Tokenizer,
  TokenType
} from 'micromark-util-types';

import { decodeNamedCharacterReference } from 'decode-named-character-reference';
import { micromark } from 'micromark';
import {
  htmlFlow,
  htmlText,
  lineEnding,
  list,
  setextUnderline
} from 'micromark-core-commonmark';
import { decodeNumericCharacterReference } from 'micromark-util-decode-numeric-character-reference';
import { encode } from 'micromark-util-encode';
import { normalizeIdentifier } from 'micromark-util-normalize-identifier';
import { sanitizeUri } from 'micromark-util-sanitize-uri';
import { codes } from 'micromark-util-symbol';

import type {
  ObsidianQuirkFlags,
  ObsidianSyntaxFlags
} from '../options.ts';
import type {
  ObsidianAutolink,
  ObsidianCharacterReference,
  ObsidianDefinition,
  ObsidianHtmlBlockKind
} from '../quirk-rules.ts';
import type { StateResult } from './micromark-state.ts';

import { codeOf } from '../../shared/code-of.ts';
import { ensureNonNullable } from '../../shared/ensure-non-nullable.ts';
import {
  COMMENT_OPEN,
  decodeObsidianCharacterReferences,
  hasObsidianTableLeadingPipe,
  isObsidianHtmlComment,
  isObsidianTableRow,
  matchObsidianAutolink,
  matchObsidianCharacterReference,
  obsidianHtmlBlockKind,
  obsidianTableAlignments,
  obsidianTableCells,
  parseObsidianDefinition
} from '../quirk-rules.ts';
import { obsidianList } from './micromark-list.ts';

declare module 'micromark-util-types' {
  interface CompileData {
    /**
     * Whether the HTML compiler is inside a table the `gfmTable` quirk read.
     */
    readonly obsidianTable?: boolean | undefined;

    /**
     * The tag of the cells of the table row the HTML compiler is in: `th` in a header row.
     */
    readonly obsidianTableCellTag?: 'td' | 'th' | undefined;
  }

  interface Token {
    /**
     * On an `obsidianAutolinkTarget`: what the autolink shows and where it links to, decoded.
     */
    // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The quirk resolver annotates existing micromark tokens after tokenization.
    _obsidianAutolink?: ObsidianLinkTarget | undefined;

    /**
     * On a list: whether the `looseList` quirk made it loose.
     */
    // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The quirk resolver annotates existing micromark tokens after tokenization.
    _obsidianLoose?: boolean;

    /**
     * On a character reference's value: the text it stands for, when the `characterReference` quirk read it.
     */
    // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The quirk resolver annotates existing micromark tokens after tokenization.
    _obsidianValue?: string | undefined;
  }

  interface TokenTypeMap {
    readonly obsidianAutolinkTarget: 'obsidianAutolinkTarget';
    readonly obsidianTable: 'obsidianTable';
  }
}

/**
 * What an autolink the `autolink` quirk read shows, and where it links to, with their character references decoded.
 */
export interface ObsidianLinkTarget {
  /**
   * The text it shows.
   */
  readonly text: string;

  /**
   * Where it links to.
   */
  readonly url: string;
}

// Consumes the codes of so many characters of text.
interface ConsumeOp {
  readonly kind: 'consume';
  readonly length: number;
}

type ContextTokenizer = (context: TokenizeContext, effects: Effects, ok: State, nok: State) => State;

interface EnterOp {
  readonly contentType?: 'string' | 'text';
  readonly kind: 'enter';
  readonly type: TokenType;
}

interface ExitOp {
  readonly kind: 'exit';
  readonly type: TokenType;
}

// A list being scanned for a blank line followed by more of it.
interface LooseListScan {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- List scanning records blank lines as continuation lines are consumed.
  hasBlankLine: boolean;
  // How many quotes hold the list: a line with more quote prefixes has a quote of the list's own.
  readonly quoteDepth: number;
  readonly token: Token;
}

// The document's lines read so far by the loose list resolver.
interface LooseListsScan {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- List scanning updates container context for each successive line.
  hasItemMarker: boolean;
  readonly lists: LooseListScan[];
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- List scanning updates container context for each successive line.
  quoteDepth: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- List scanning updates container context for each successive line.
  quotePrefixes: number;
}

// The paragraph content open before a line: where it starts, and its text so far.
interface OpenContent {
  readonly from: number;
  readonly text: string;
}

// A step of a token layout: a definition's or a table's.
type TokenOp = ConsumeOp | EnterOp | ExitOp;

const Char = {
  Asterisk: codeOf('*'),
  CloseParen: codeOf(')'),
  Dash: codeOf('-'),
  Dot: codeOf('.'),
  Equals: codeOf('='),
  One: codeOf('1'),
  Plus: codeOf('+')
} as const;

// The token a lookahead consumes into, as `micromark.ts` names it. It never reaches the events.
const PEEK = 'ObsidianPeek';

const LINE_BREAK_RE = /\r\n|\r|\n/u;
const TRAILING_LINE_ENDING_RE = /(?:\r\n|\r|\n)$/u;
const BARE_UNDERLINE_RE = /^(?:=+|-+)$/u;
const SETEXT_UNDERLINE_RE = /^(?:=+|-+)[\t ]*$/u;
const BLANK_LINE_RE = /^[\t ]*(?:\r\n|\r|\n)?$/u;
const DEFINITION_START_RE = /^ {0,3}\[/u;
// The start of a lazy line that ends the containers it would continue: an ATX heading, a code fence, HTML or indented code.
const LAZY_ROW_INTERRUPT_RE = /^(?: {0,3}(?:#{1,6}(?:[\t ]|$)|`{3}|~{3}|<[!/?A-Za-z])| {4}|\t)/u;
const DIGIT_COUNT = 10;
const DECIMAL = 10;
const HEXADECIMAL = 16;
const DIGIT_CODES = Array.from({ length: DIGIT_COUNT }, (_, digit) => codeOf('0') + digit);
const BULLET_CODES: ReadonlySet<Code> = new Set([Char.Asterisk, Char.Dash, Char.Plus]);
const LIST_START_CODES = [Char.Asterisk, Char.Plus, Char.Dash, ...DIGIT_CODES];

const SPACE_OR_TAB_CODES: ReadonlySet<Code> = new Set([codes.horizontalTab, codes.space, codes.virtualSpace]);
const LINE_ENDING_CODES: ReadonlySet<Code> = new Set([codes.carriageReturn, codes.carriageReturnLineFeed, codes.lineFeed]);

// The paragraphs whose single line is a definition that a setext underline makes a heading, by where they start.
const definitionHeadings = new WeakMap<TokenizeContext['parser'], Set<number>>();

// The line endings the soft line break construct read, which are the ones of inline content.
const softLineEndings = new WeakSet<Token>();

// The comment is decided at its first `-->` after the opener, or at the end of the content.
const COMMENT_MIN_LENGTH = COMMENT_OPEN.length + 1;
const COMMENT_CLOSE = '-->';
// What a character reference holds after its `&`, read ahead until anything else.
// The `<` and `>` around an autolink.
const AUTOLINK_MARKERS = 2;
// The schemes micromark links an autolink to unless dangerous protocols are allowed, as its HTML compiler does.
const PROTOCOL_HREF_RE = /^(?:https?|ircs?|mailto|xmpp)$/iu;
// A table's header row and delimiter row.
const TABLE_HEAD_LINES = 2;
// The escapes `micromark-extension-gfm-table` takes off in a table's code spans.
const TABLE_ESCAPE_RE = /\\\|/gu;
const TABLE_ALIGNMENT_ATTRIBUTES: Readonly<Record<string, string>> = { center: ' align="center"', left: ' align="left"', none: '', right: ' align="right"' };
const CHARACTER_REFERENCE_CHAR_RE = /^[#;\dA-Za-z]$/u;

const bareUnderline: Construct = { partial: true, tokenize: tokenizeBareUnderline };
const emptyNextLine: Construct = { partial: true, tokenize: tokenizeEmptyNextLine };
const nextLineInContainers: Construct = { partial: true, tokenize: withContext(tokenizeNextLineInContainers) };
// Whether a `<` opens anything but a comment CommonMark 0.30 does not read.
const obsidianHtmlCommentAhead = scanAhead((text, next) => {
  if (text.length <= COMMENT_OPEN.length && !COMMENT_OPEN.startsWith(text)) {
    return true;
  }
  const isDecided = next === null || (text.length >= COMMENT_MIN_LENGTH && text.endsWith(COMMENT_CLOSE));
  return isDecided ? text.length < COMMENT_OPEN.length || isObsidianHtmlComment(text) : null;
});
const emptyListItemLine: Construct = { partial: true, tokenize: tokenizeEmptyListItemLine };

/**
 * The micromark syntax extension for the quirks asked for. The CommonMark behaviour of every quirk needs none.
 *
 * @param quirks - The quirks.
 * @param flags - The syntax flags the quirks depend on: with footnotes, a `[^label]:` is no link reference definition.
 * @returns The extension.
 */
export function createMicromarkQuirks(quirks: ObsidianQuirkFlags, flags: Pick<ObsidianSyntaxFlags, 'footnote'>): Extension {
  const extension: Extension = {};
  const isSingleLine = quirks.setextHeading === 'single-line';
  if (isSingleLine) {
    const singleLineSetextUnderline: Construct = {
      ...setextUnderline,
      name: 'obsidianSingleLineSetextUnderline',
      tokenize: withContext(tokenizeSingleLineSetextUnderline)
    };
    extension.flow = { [Char.Dash]: singleLineSetextUnderline, [Char.Equals]: singleLineSetextUnderline };
    extension.disable = { null: ['setextUnderline'] };
  }
  const listStarts = listStartConstructs(quirks, isSingleLine);
  if (listStarts.length > 0) {
    extension.document = Object.fromEntries(LIST_START_CODES.map((code) => [code, listStarts]));
  }
  const text: Record<number, Construct[]> = {};
  const disabled: string[] = quirks.listItem === 'obsidian' ? ['list'] : [];
  if (quirks.linkDefinition === 'obsidian') {
    const headingProbe: Construct = { name: 'obsidianDefinitionHeadingProbe', tokenize: withContext((context, effects, _ok, nok) => tokenizeDefinitionHeadingProbe(context, effects, nok, isSingleLine)) };
    extension.flow = { ...extension.flow, [Char.Dash]: [headingProbe, ...asList(extension.flow?.[Char.Dash])], [Char.Equals]: [headingProbe, ...asList(extension.flow?.[Char.Equals])] };
    extension.contentInitial = { [codes.leftSquareBracket]: { name: 'obsidianDefinition', tokenize: withContext((context, effects, ok, nok) => tokenizeObsidianDefinition(context, effects, ok, nok, flags.footnote)) } };
    disabled.push('definition', 'obsidianLinkDefinition');
  }
  if (quirks.htmlBlock === 'obsidian') {
    extension.flow = { ...extension.flow, [codes.lessThan]: { ...htmlFlow, name: 'obsidianHtmlFlow', tokenize: withContext(tokenizeObsidianHtmlFlow) } };
    disabled.push('htmlFlow');
  }
  addTextConstructs(quirks, text, disabled);
  if (Object.keys(text).length > 0) {
    extension.text = text;
  }
  if (disabled.length > 0) {
    extension.disable = { null: [...(extension.disable?.null ?? []), ...disabled] };
  }
  return extension;
}

/**
 * The micromark HTML extension for the quirks: a list the `looseList` quirk made loose renders loose, a character
 * reference or an autolink a quirk read renders as Obsidian reads it, and a table the `gfmTable` quirk read keeps the
 * escapes of its code spans and has its header row cut or padded to its columns, so it goes after `gfmTableHtml`. The
 * compiler decides whether a list is loose, so its list handlers are replaced by ones that also read the quirk's mark.
 * Without the quirks, it renders as the compiler does.
 */
export const micromarkQuirksHtml: HtmlExtension = {
  enter: {
    listOrdered: listEnterHandler('ol'),
    listUnordered: listEnterHandler('ul'),
    obsidianAutolinkTarget(this: CompileContext, token: Token): undefined {
      const target = ensureNonNullable(token._obsidianAutolink, 'the target of an autolink');
      this.tag(`<a href="${sanitizeUri(target.url, this.options.allowDangerousProtocol === true ? undefined : PROTOCOL_HREF_RE)}">`);
      this.raw(encode(target.text));
      this.tag('</a>');
    },
    obsidianTable(this: CompileContext): undefined {
      this.setData('obsidianTable', true);
    },
    // `gfmTableHtml`'s own handler, except that a header cell past the delimiter row's columns renders nothing.
    tableHeader(this: CompileContext): undefined {
      const align = TABLE_ALIGNMENT_ATTRIBUTES[tableAlignOf(this)[tableColumnOf(this)] ?? ''];
      this.setData('obsidianTableCellTag', 'th');
      if (align === undefined) {
        this.buffer();
        return;
      }
      this.lineEndingIfNeeded();
      this.tag(`<th${align}>`);
    },
    // `gfmTableHtml`'s own handler, which the header row's padding needs to know the row of.
    tableRow(this: CompileContext): undefined {
      this.setData('tableColumn', 0);
      this.setData('obsidianTableCellTag');
      this.lineEndingIfNeeded();
      this.tag('<tr>');
    }
  },
  exit: {
    characterReferenceValue(this: CompileContext, token: Token): undefined {
      const type = this.getData('characterReferenceType');
      this.setData('characterReferenceType');
      const value = characterReferenceValue(this.sliceSerialize(token), type, token);
      this.raw(encode(value));
    },
    // `gfmTableHtml`'s own handler, except in an Obsidian table, whose code spans keep their escapes.
    codeTextData(this: CompileContext, token: Token): undefined {
      let value = this.sliceSerialize(token);
      if (this.getData('tableAlign') && this.getData('obsidianTable') !== true) {
        value = value.replaceAll(TABLE_ESCAPE_RE, '|');
      }
      this.raw(this.encode(value));
    },
    obsidianTable(this: CompileContext): undefined {
      this.setData('obsidianTable');
    },
    tableHeader(this: CompileContext): undefined {
      const tableAlign = tableAlignOf(this);
      const tableColumn = tableColumnOf(this);
      if (tableColumn < tableAlign.length) {
        this.tag('</th>');
      } else {
        this.resume();
      }
      this.setData('tableColumn', tableColumn + 1);
    },
    // `gfmTableHtml`'s own handler, except that a header row is padded with header cells.
    tableRow(this: CompileContext): undefined {
      const tableAlign = tableAlignOf(this);
      const tag = this.getData('obsidianTableCellTag') ?? 'td';
      let tableColumn = tableColumnOf(this);
      while (tableColumn < tableAlign.length) {
        this.lineEndingIfNeeded();
        const alignment = ensureNonNullable(tableAlign[tableColumn], 'the alignment of a column');
        this.tag(`<${tag}${ensureNonNullable(TABLE_ALIGNMENT_ATTRIBUTES[alignment], 'the attribute of an alignment')}></${tag}>`);
        tableColumn++;
      }
      this.setData('tableColumn', tableColumn);
      this.lineEndingIfNeeded();
      this.tag('</tr>');
    }
  }
};

/**
 * The text a character reference's value token stands for: what the `characterReference` quirk read, or what micromark
 * decodes, as its HTML compiler and `mdast-util-from-markdown` do.
 *
 * @param source - The value's source.
 * @param markerType - The type of the marker before the value, for a numeric reference.
 * @param token - The value token.
 * @returns The text.
 */
export function characterReferenceValue(source: string, markerType: string | undefined, token: Token): string {
  if (token._obsidianValue !== undefined) {
    return token._obsidianValue;
  }
  if (markerType) {
    return decodeNumericCharacterReference(source, markerType === 'characterReferenceMarkerNumeric' ? DECIMAL : HEXADECIMAL);
  }
  const named = decodeNamedCharacterReference(source);
  return named === false ? source : named;
}

// The text constructs of the inline quirks, and the constructs of micromark's they disable.
function addTextConstructs(quirks: ObsidianQuirkFlags, text: Record<number, Construct[]>, disabled: string[]): void {
  if (quirks.softLineBreak === 'hard-break') {
    const softLineBreak: Construct = {
      name: 'obsidianSoftLineBreak',
      resolveAll: resolveSoftLineBreaks,
      tokenize: withContext(tokenizeSoftLineBreak)
    };
    for (const code of [codes.carriageReturn, codes.carriageReturnLineFeed, codes.lineFeed]) {
      text[code] = [softLineBreak];
    }
  }
  if (quirks.characterReference === 'obsidian') {
    text[codes.ampersand] = [{ name: 'obsidianCharacterReference', tokenize: tokenizeObsidianCharacterReference }];
  }
  if (quirks.autolink === 'obsidian') {
    text[codes.lessThan] = [{ name: 'obsidianAutolink', tokenize: tokenizeObsidianAutolink }];
    disabled.push('autolink');
  }
  if (quirks.htmlComment !== 'obsidian') {
    return;
  }

  text[codes.lessThan] = [...(text[codes.lessThan] ?? []), { ...htmlText, name: 'obsidianHtmlText', tokenize: withContext(tokenizeObsidianHtmlText) }];
  disabled.push('htmlText');
}

function asList(constructs: Construct | Construct[] | undefined): Construct[] {
  return constructs === undefined ? [] : [constructs].flat();
}

/*
 * The lines of content after the link reference definitions it opens with, found by rendering its first lines: a
 * document of nothing but definitions renders empty.
 */
function contentParagraphLines(content: string): number {
  const lines = content.split(LINE_BREAK_RE);
  if (lines.at(-1) === '') {
    lines.pop();
  }
  if (lines.length <= 1 || !DEFINITION_START_RE.test(ensureNonNullable(lines[0], 'the first line'))) {
    return lines.length;
  }
  for (let definitionLines = lines.length - 1; definitionLines > 0; definitionLines--) {
    if (micromark(lines.slice(0, definitionLines).join('\n')) === '') {
      return lines.length - definitionLines;
    }
  }
  return lines.length;
}

// The tokens of a definition, in the layout micromark's own definition construct gives.
function definitionOps(text: string, definition: ObsidianDefinition): TokenOp[] {
  const { destination, label, title } = definition;
  const afterDestination = title?.from ?? definition.length;
  const labelString = definitionString(text.slice(label.from + 1, label.to - 1));
  const isPointy = text.charAt(destination.from) === '<';
  const destinationString = definitionString(isPointy ? text.slice(destination.from + 1, destination.to - 1) : text.slice(destination.from, destination.to));
  const destinationOps = isPointy
    ? delimited('definitionDestinationLiteral', 'definitionDestinationLiteralMarker', 'definitionDestinationString', destinationString)
    : nodeOps('definitionDestinationRaw', nodeOps('definitionDestinationString', destinationString));
  const titleOps = title ? delimited('definitionTitle', 'definitionTitleMarker', 'definitionTitleString', definitionString(text.slice(title.from + 1, title.to - 1))) : [];
  return nodeOps('definition', [
    ...delimited('definitionLabel', 'definitionLabelMarker', 'definitionLabelString', labelString),
    ...leafOps('definitionMarker', 1),
    ...definitionWhitespace(text.slice(label.to + 1, destination.from)),
    ...nodeOps('definitionDestination', destinationOps),
    ...definitionWhitespace(text.slice(destination.to, afterDestination)),
    ...titleOps,
    ...definitionWhitespace(text.slice(title?.to ?? afterDestination, definition.length))
  ]);
}

// A string of a definition, read by micromark's string tokenizer a line at a time, with the line endings between.
function definitionString(text: string): TokenOp[] {
  return text.split('\n').flatMap((line, index) => [
    ...(index > 0 ? leafOps('lineEnding', 1) : []),
    ...(line.length > 0 ? stringChunk(line.length) : [])
  ]);
}

function definitionWhitespace(text: string): TokenOp[] {
  return text.split('\n').flatMap((part, index) => [...(index > 0 ? leafOps('lineEnding', 1) : []), ...leafOps('lineSuffix', part.length)]);
}

// A part of a definition between two one-character markers, holding a string.
function delimited(type: TokenType, markerType: TokenType, stringType: TokenType, $string: TokenOp[]): TokenOp[] {
  return nodeOps(type, [...leafOps(markerType, 1), ...nodeOps(stringType, $string), ...leafOps(markerType, 1)]);
}
// Whether the line so far, in a container tokenizer's events, starts with whitespace.
function isIndented(context: TokenizeContext): boolean {
  const tail = context.events.at(-1);
  return tail?.[1].type === 'linePrefix' && tail[1].start.line === context.now().line;
}

function isLineEnding(code: Code): boolean {
  return LINE_ENDING_CODES.has(code);
}

function leafOps(type: TokenType, length: number): TokenOp[] {
  return length > 0 ? [{ kind: 'enter', type }, { kind: 'consume', length }, { kind: 'exit', type }] : [];
}

// The compiler's own list handler, with the `looseList` quirk's mark read beside its own.
function listEnterHandler(tag: string): (this: CompileContext, token: Token) => undefined {
  return function onEnterList(this: CompileContext, token: Token): undefined {
    this.getData('tightStack').push(token._loose !== true && token._obsidianLoose !== true);
    this.lineEndingIfNeeded();
    this.tag(`<${tag}`);
    this.setData('expectFirstItem', true);
  };
}

// The list constructs of the list quirks, on Obsidian's list structure or micromark's.
function listStartConstructs(quirks: ObsidianQuirkFlags, isSingleLine: boolean): Construct[] {
  const baseList = quirks.listItem === 'obsidian' ? obsidianList : list;
  const listStarts: Construct[] = [];
  if (quirks.emptyListItem === 'interrupts-paragraph') {
    listStarts.push({
      ...baseList,
      name: 'obsidianEmptyListItem',
      tokenize: withContext((context, effects, ok, nok) => tokenizeEmptyListItem(context, effects, ok, nok, isSingleLine, baseList))
    });
  }
  if (quirks.looseList === 'blank-line-anywhere') {
    // Starts every list micromark starts, so that its resolver sees the document's lists.
    listStarts.push({ ...baseList, name: 'obsidianLooseList', resolveAll: resolveLooseLists });
  }
  if (quirks.listItem === 'obsidian') {
    listStarts.push(obsidianList);
  }
  return listStarts;
}

function nodeOps(type: TokenType, children: TokenOp[]): TokenOp[] {
  return [{ kind: 'enter', type }, ...children, { kind: 'exit', type }];
}

// The paragraph content open before the line being tried: where it starts, and its text so far.
function openContent(context: TokenizeContext): OpenContent {
  const chunks: string[] = [];
  for (let index = context.events.length - 1;; index--) {
    const [kind, token, tokenizer] = ensureNonNullable(context.events[index], 'an event of the open paragraph');
    if (token.type === 'content') {
      return { from: token.start.offset, text: chunks.toReversed().join('') };
    }
    if (kind === 'exit' && token.type === 'chunkContent') {
      chunks.push(tokenizer.sliceSerialize(token));
    }
  }
}

/*
 * How many lines the last paragraph of a flow tokenizer holds before `line`. A paragraph that has just closed (the
 * construct is reading the line that closed it) has its own events. One that is still open (the construct is trying to
 * interrupt it) is still content, which may open with link reference definitions: they are not paragraph lines.
 */
function paragraphLinesBefore(flow: TokenizeContext, line: number): number {
  const chunks: string[] = [];
  for (let index = flow.events.length - 1; index >= 0; index--) {
    const [kind, token, tokenizer] = ensureNonNullable(flow.events[index], 'an event of a flow tokenizer');
    if (token.type === 'paragraph') {
      return line - token.start.line;
    }
    if (kind === 'enter' && token.type === 'content') {
      return contentParagraphLines(chunks.toReversed().join(''));
    }
    if (kind === 'exit' && token.type === 'chunkContent') {
      chunks.push(tokenizer.sliceSerialize(token));
    }
  }
  return 0;
}

// The flow tokenizer the document tokenizer feeds, from the last flow chunk it wrote.
function paragraphLinesBeforeDocumentLine(context: TokenizeContext): number {
  for (let index = context.events.length - 1;; index--) {
    const [, token] = ensureNonNullable(context.events[index], 'an event of the document');
    if (token.type === 'chunkFlow') {
      return paragraphLinesBefore(ensureNonNullable(token._tokenizer, 'the tokenizer of a flow chunk'), context.now().line);
    }
  }
}

/*
 * Marks a list loose when a blank line inside it is followed by more of it, reading the document's lines: each line's
 * flow chunk, after the prefixes of its containers. A line holding a list item's marker, or a prefix of a quote inside the
 * list, is not blank even with nothing after it.
 */
function resolveLooseLists(events: Event[], context: TokenizeContext): Event[] {
  const scan: LooseListsScan = { hasItemMarker: false, lists: [], quoteDepth: 0, quotePrefixes: 0 };
  for (const [kind, token] of events) {
    scanLooseListEvent(scan, kind === 'enter', token, context);
  }
  return events;
}

/*
 * Turns the line endings of inline content into hard line breaks: the trailing whitespace before one becomes the
 * break, and one with none gets an empty break before it.
 */
function resolveSoftLineBreaks(events: Event[], context: TokenizeContext): Event[] {
  for (let index = events.length - 1; index > 0; index--) {
    const $event = events[index];
    if ($event?.[0] !== 'enter' || !softLineEndings.has($event[1])) {
      continue;
    }
    const before = events[index - 1]?.[1];
    if (before?.type === 'hardBreakTrailing' || before?.type === 'hardBreakEscape') {
      continue;
    }
    if (before?.type === 'lineSuffix') {
      before.type = 'hardBreakTrailing';
      continue;
    }
    const point = { ...$event[1].start };
    const hardBreak: Token = { end: point, start: point, type: 'hardBreakTrailing' };
    events.splice(index, 0, ['enter', hardBreak, context], ['exit', hardBreak, context]);
  }
  return events;
}

/*
 * Runs a token layout: enters and exits tokens, and consumes the given number of characters of the text the codes give
 * (see `textOf`).
 */
function runTokenOps(effects: Effects, ops: readonly TokenOp[], ok: State): State {
  let index = 0;
  let left = 0;
  return step;

  function step(code: Code): StateResult {
    for (let op = ops[index]; op !== undefined; op = ops[index]) {
      if (op.kind === 'consume') {
        if (left === 0) {
          left = op.length;
        }
        // Every length was measured on the text read before the end of the document.
        const character = ensureNonNullable(code, 'a character an op takes');
        effects.consume(character);
        left -= textOf(character).length;
        if (left <= 0) {
          left = 0;
          index++;
        }
        return step;
      }
      if (op.kind === 'enter') {
        effects.enter(op.type, op.contentType ? { contentType: op.contentType } : undefined);
      } else {
        effects.exit(op.type);
      }
      index++;
    }
    return ok(code);
  }
}

/*
 * Reads the text ahead a code at a time, without consuming it, until `decide` answers `true` for `ok` or `false` for
 * `nok`, where `null` reads on. At the end of the content, where `next` is `null`, it must answer.
 */
function scanAhead(decide: (text: string, next: Code) => boolean | null): Construct {
  return {
    partial: true,
    tokenize(effects: Effects, ok: State, nok: State): State {
      let text = '';
      let isEntered = false;
      return step;

      function step(code: Code): StateResult {
        const answer = decide(text, code);
        if (answer !== null) {
          if (isEntered) {
            effects.exit(PEEK);
          }
          return answer ? ok(code) : nok(code);
        }
        if (!isEntered) {
          effects.enter(PEEK);
          isEntered = true;
        }
        // Every `decide` answers at the end of the document.
        const character = ensureNonNullable(code, 'a character ahead');
        text += textOf(character);
        effects.consume(character);
        return step;
      }
    }
  };
}

// Ends a line of the scan: a blank one opens a gap in the lists it belongs to, and any other closes the gaps open.
function scanListLine(scan: LooseListsScan, isBlankChunk: boolean): void {
  for (const open of scan.lists) {
    if (isBlankChunk && scan.quotePrefixes <= open.quoteDepth) {
      open.hasBlankLine = true;
    } else if (open.hasBlankLine) {
      open.token._obsidianLoose = true;
    }
  }
  scan.quotePrefixes = 0;
  scan.hasItemMarker = false;
}

function scanLooseListEvent(scan: LooseListsScan, isEnter: boolean, token: Token, context: TokenizeContext): void {
  switch (token.type) {
    case 'blockQuote': {
      scan.quoteDepth += isEnter ? 1 : -1;
      return;
    }
    case 'blockQuotePrefix': {
      scan.quotePrefixes += isEnter ? 1 : 0;
      return;
    }
    case 'chunkFlow': {
      if (!isEnter) {
        scanListLine(scan, !scan.hasItemMarker && BLANK_LINE_RE.test(context.sliceSerialize(token)));
      }
      return;
    }
    case 'listItemPrefix': {
      scan.hasItemMarker = true;
      return;
    }
    case 'listOrdered':
    case 'listUnordered': {
      if (isEnter) {
        scan.lists.push({ hasBlankLine: false, quoteDepth: scan.quoteDepth, token });
      } else {
        scan.lists.pop();
      }
      break;
    }
    default:
  }
}

// The tokens of a definition's whitespace: spaces and tabs, and line endings.
// A chunk of a definition's string, which micromark's string tokenizer reads.
function stringChunk(length: number): TokenOp[] {
  return [{ contentType: 'string', kind: 'enter', type: 'chunkString' }, { kind: 'consume', length }, { kind: 'exit', type: 'chunkString' }];
}

function textOf(code: number): string {
  if (isLineEnding(code)) {
    return '\n';
  }
  if (code === codes.virtualSpace) {
    return ' ';
  }
  return code === codes.horizontalTab ? '\t' : String.fromCodePoint(code);
}

// A setext underline with nothing after its sequence of `=` or `-`.
function tokenizeBareUnderline(effects: Effects, ok: State, nok: State): State {
  let marker: Code = null;
  return start;

  function start(code: Code): StateResult {
    marker = code;
    effects.enter(PEEK);
    return inside(code);
  }

  function inside(code: Code): StateResult {
    if (code === marker) {
      effects.consume(code);
      return inside;
    }
    effects.exit(PEEK);
    return code === null || isLineEnding(code) ? ok(code) : nok(code);
  }
}

/*
 * Notes a paragraph whose single line is a link reference definition, where a setext underline interrupts it:
 * Obsidian reads the line as the heading's text, so `tokenizeObsidianDefinition` leaves it. It never matches itself.
 */
function tokenizeDefinitionHeadingProbe(context: TokenizeContext, effects: Effects, nok: State, isSingleLine: boolean): State {
  return (code) => {
    const content = context.interrupt ? openContent(context) : null;
    const line = content?.text.replace(TRAILING_LINE_ENDING_RE, '') ?? '';
    const definition = content && !line.includes('\n') ? parseObsidianDefinition(line, true) : null;
    if (!content || definition === null || definition === 'pending' || (isSingleLine && isIndented(context))) {
      return nok(code);
    }
    const underline = scanAhead((text, next) => next === null || isLineEnding(next) ? (isSingleLine ? BARE_UNDERLINE_RE : SETEXT_UNDERLINE_RE).test(text) : null);
    return effects.check(underline, (next) => {
      let starts = definitionHeadings.get(context.parser);
      if (!starts) {
        starts = new Set();
        definitionHeadings.set(context.parser, starts);
      }
      starts.add(content.from);
      return nok(next);
    }, nok)(code);
  };
}

/*
 * An empty list item opens a list where it interrupts a paragraph: the list construct runs as if it did not interrupt.
 * A line the paragraph takes as its setext underline is left to it.
 */
function tokenizeEmptyListItem(context: TokenizeContext, effects: Effects, ok: State, nok: State, isSingleLine: boolean, baseList: Construct): State {
  const startList = baseList.tokenize.call(context, effects, ok, nok);
  return start;

  function start(code: Code): StateResult {
    if (!context.interrupt) {
      return nok(code);
    }
    return effects.check(emptyListItemLine, code === Char.Dash ? afterDash : interrupting, nok)(code);
  }

  function afterDash(code: Code): StateResult {
    if (!isSingleLine) {
      return nok(code);
    }
    return effects.check(bareUnderline, isSingleLineUnderline() ? nok : interrupting, interrupting)(code);
  }

  function isSingleLineUnderline(): boolean {
    return !isIndented(context) && paragraphLinesBeforeDocumentLine(context) === 1;
  }

  function interrupting(code: Code): StateResult {
    context.interrupt = undefined;
    return startList(code);
  }
}

// A list marker with nothing but whitespace after it: `*`, `+`, `-`, `1.` or `1)`.
function tokenizeEmptyListItemLine(effects: Effects, ok: State, nok: State): State {
  return start;

  function start(code: Code): StateResult {
    effects.enter(PEEK);
    if (BULLET_CODES.has(code)) {
      effects.consume(code);
      return whitespace;
    }
    if (code === Char.One) {
      effects.consume(code);
      return delimiter;
    }
    return nok(code);
  }

  function delimiter(code: Code): StateResult {
    if (code === Char.Dot || code === Char.CloseParen) {
      effects.consume(code);
      return whitespace;
    }
    return nok(code);
  }

  function whitespace(code: Code): StateResult {
    if (SPACE_OR_TAB_CODES.has(code)) {
      effects.consume(code);
      return whitespace;
    }
    effects.exit(PEEK);
    return code === null || isLineEnding(code) ? ok(code) : nok(code);
  }
}

// The next line is empty: nothing follows the prefixes of its containers.
function tokenizeEmptyNextLine(effects: Effects, ok: State, nok: State): State {
  return start;

  function start(code: Code): StateResult {
    effects.enter('lineEnding');
    effects.consume(code);
    effects.exit('lineEnding');
    return after;
  }

  function after(code: Code): StateResult {
    return code === null || isLineEnding(code) ? ok(code) : nok(code);
  }
}

// The next line continues the containers of this one: it is no lazy line.
function tokenizeNextLineInContainers(context: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  return start;

  function start(code: Code): StateResult {
    effects.enter('lineEnding');
    effects.consume(code);
    effects.exit('lineEnding');
    return after;
  }

  function after(code: Code): StateResult {
    return code === null || context.parser.lazy[context.now().line] === true ? nok(code) : ok(code);
  }
}

/**
 * The micromark table extension of the `gfmTable` quirk: tables as Obsidian reads them, with the tokens of
 * `micromark-extension-gfm-table`, which it replaces, so `gfmTableHtml` and `mdast-util-gfm-table` compile them.
 * `micromarkQuirksHtml`, after `gfmTableHtml`, keeps the backslash of `\|` in their code spans.
 */
export const micromarkObsidianTable: Extension = {
  flow: { null: [{ name: 'obsidianTable', tokenize: withContext(tokenizeObsidianTable) }] }
};

/*
 * The tokens of a table row: one cell token per cell, from the end of the cell before it, or the row's start, to its
 * closing pipe, or the row's end for the last, holding its pipes, its whitespace, and its content as text. None is
 * empty. `offset` is how many characters of `text` come before the codes the row consumes: the indentation micromark
 * took as a line prefix.
 */
function tableAlignOf(context: CompileContext): readonly string[] {
  return ensureNonNullable(context.getData('tableAlign'), 'the alignments of a table');
}

function tableColumnOf(context: CompileContext): number {
  return ensureNonNullable(context.getData('tableColumn'), 'the column of a table cell');
}

// The pipes of a table row that are no escaped ones.
function tablePipes(text: string): number[] {
  const pipes: number[] = [];
  for (let pos = 0; pos < text.length; pos++) {
    if (text.charAt(pos) === '\\') {
      pos++;
    } else if (text.charAt(pos) === '|') {
      pipes.push(pos);
    }
  }
  return pipes;
}

// The pipes and the whitespace of a table row between two positions.
function tableRegionOps(from: number, to: number, pipes: readonly number[]): TokenOp[] {
  const ops: TokenOp[] = [];
  let runFrom = from;
  for (let pos = from; pos < to; pos++) {
    if (!pipes.includes(pos)) {
      continue;
    }

    ops.push(...leafOps('whitespace', pos - runFrom), ...leafOps('tableCellDivider', 1));
    runFrom = pos + 1;
  }
  ops.push(...leafOps('whitespace', to - runFrom));
  return ops;
}

function tableRowOps(text: string, offset: number, cellType: TokenType): TokenOp[] {
  const cells = obsidianTableCells(text);
  const pipes = tablePipes(text);
  // The pipe that closes each cell: a row that starts with its pipe opens with one that closes none.
  const closers = hasObsidianTableLeadingPipe(text) ? pipes.slice(1) : pipes;
  const ops: TokenOp[] = [{ kind: 'enter', type: 'tableRow' }];
  let from = offset;
  for (const [index, cell] of cells.entries()) {
    const closer = closers[index];
    const to = closer === undefined || index === cells.length - 1 ? text.length : closer + 1;
    const content: TokenOp[] = cell.to > cell.from
      ? [{ kind: 'enter', type: 'tableContent' }, { contentType: 'text', kind: 'enter', type: 'chunkText' }, { kind: 'consume', length: cell.to - cell.from }, { kind: 'exit', type: 'chunkText' }, { kind: 'exit', type: 'tableContent' }]
      : [];
    ops.push({ kind: 'enter', type: cellType }, ...tableRegionOps(from, cell.from, pipes), ...content, ...tableRegionOps(Math.max(cell.to, from), to, pipes), { kind: 'exit', type: cellType });
    from = to;
  }
  ops.push({ kind: 'exit', type: 'tableRow' });
  return ops;
}
/*
 * An autolink as Obsidian reads it: its markers as micromark's own, and an `obsidianAutolinkTarget` between them that
 * carries what it shows and where it links to, which `micromarkQuirksHtml` and `parseMdast` read. A CommonMark
 * autolink that is no autolink in Obsidian is left to raw HTML, which reads it as text.
 */
function tokenizeObsidianAutolink(effects: Effects, ok: State, nok: State): State {
  let autolink: null | ObsidianAutolink = null;
  let left = 0;
  const ahead = scanAhead((text, next) => {
    if (next !== null && !isLineEnding(next) && !SPACE_OR_TAB_CODES.has(next) && !text.endsWith('>')) {
      return null;
    }
    autolink = matchObsidianAutolink(text);
    return autolink !== null;
  });
  return start;

  function start(code: Code): StateResult {
    return effects.check(ahead, open, nok)(code);
  }

  function open(code: Code): StateResult {
    effects.enter('autolink');
    effects.enter('autolinkMarker');
    effects.consume(code);
    effects.exit('autolinkMarker');
    const target = effects.enter('obsidianAutolinkTarget');
    // The check that led here read the autolink.
    const link = ensureNonNullable<ObsidianAutolink>(autolink, 'the autolink');
    target._obsidianAutolink = { text: decodeObsidianCharacterReferences(link.text), url: decodeObsidianCharacterReferences(link.url, true) };
    left = link.length - AUTOLINK_MARKERS;
    return inside;
  }

  function inside(code: Code): StateResult {
    if (left > 0) {
      effects.consume(code);
      // Micromark reads UTF-16 code units, as the length is measured in.
      left--;
      return inside;
    }
    effects.exit('obsidianAutolinkTarget');
    effects.enter('autolinkMarker');
    effects.consume(code);
    effects.exit('autolinkMarker');
    effects.exit('autolink');
    return ok;
  }
}

/*
 * A character reference as Obsidian reads it, with the tokens of micromark's own. Its value token carries the text it
 * stands for, which `micromarkQuirksHtml` and `parseMdast` read.
 */
function tokenizeObsidianCharacterReference(effects: Effects, ok: State, nok: State): State {
  let reference: null | ObsidianCharacterReference = null;
  let source = '';
  let index = 0;
  const ahead = scanAhead((text, next) => {
    if (next !== null && (text === '' || (CHARACTER_REFERENCE_CHAR_RE.test(textOf(next)) && !text.endsWith(';')))) {
      return null;
    }
    reference = matchObsidianCharacterReference(text);
    source = text.slice(0, reference?.length ?? 0);
    return reference !== null;
  });
  return start;

  function start(code: Code): StateResult {
    return effects.check(ahead, open, nok)(code);
  }

  function open(code: Code): StateResult {
    effects.enter('characterReference');
    marker(code, 'characterReferenceMarker');
    return source.charAt(index) === '#' ? numeric : value;
  }

  function numeric(code: Code): StateResult {
    marker(code, 'characterReferenceMarkerNumeric');
    return source.charAt(index).toLowerCase() === 'x' ? hexadecimal : value;
  }

  function hexadecimal(code: Code): StateResult {
    marker(code, 'characterReferenceMarkerHexadecimal');
    return value;
  }

  function value(code: Code): StateResult {
    const token = effects.enter('characterReferenceValue');
    token._obsidianValue = reference?.value;
    return inValue(code);
  }

  function inValue(code: Code): StateResult {
    const isSemicolon = source.charAt(index) === ';';
    if (!isSemicolon && index < source.length) {
      effects.consume(code);
      index++;
      return inValue;
    }
    effects.exit('characterReferenceValue');
    if (isSemicolon) {
      marker(code, 'characterReferenceMarker');
      return done;
    }
    return done(code);
  }

  function done(code: Code): StateResult {
    effects.exit('characterReference');
    return ok(code);
  }

  function marker(code: Code, type: TokenType): void {
    effects.enter(type);
    effects.consume(code);
    effects.exit(type);
    index++;
  }
}

/*
 * A link reference definition as Obsidian reads it (see `parseObsidianDefinition`), with the tokens of micromark's own,
 * read from the paragraph content it opens. One that a setext underline makes a heading is left to the paragraph, and
 * with footnotes so is a `[^label]:`.
 */
function tokenizeObsidianDefinition(context: TokenizeContext, effects: Effects, ok: State, nok: State, hasFootnotes: boolean): State {
  let ops: TokenOp[] = [];
  const ahead = scanAhead((text, next) => {
    if (next !== null) {
      return null;
    }
    const definition = parseObsidianDefinition(text, true);
    if (definition === null || definition === 'pending' || (hasFootnotes && text.startsWith('[^'))) {
      return false;
    }
    ops = definitionOps(text, definition);
    context.parser.defined.push(normalizeIdentifier(text.slice(definition.label.from + 1, definition.label.to - 1)));
    return true;
  });
  return (code) => {
    return definitionHeadings.get(context.parser)?.has(context.now().offset) === true ? nok(code) : effects.check(ahead, (next) => runTokenOps(effects, ops, ok)(next), nok)(code);
  };
}

/*
 * An HTML block as Obsidian reads it (see `obsidianHtmlBlockKind`), with the tokens of micromark's own. It runs to the
 * line that holds its end, or to the line before an empty one, or to the end of its containers.
 */
function tokenizeObsidianHtmlFlow(context: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  let kind: null | ObsidianHtmlBlockKind = null;
  let lineText = '';
  const firstLine = scanAhead((text, next) => {
    if (next !== null && !isLineEnding(next)) {
      return null;
    }
    kind = obsidianHtmlBlockKind(text);
    return kind !== null && (context.interrupt !== true || kind.canInterrupt);
  });
  return start;

  function start(code: Code): StateResult {
    return effects.check(firstLine, opened, nok)(code);
  }

  function opened(code: Code): StateResult {
    // An interrupting construct only has to show that it starts.
    if (context.interrupt) {
      return ok(code);
    }
    effects.enter('htmlFlow');
    return lineStart(code);
  }

  function lineStart(code: Code): StateResult {
    if (code === null || isLineEnding(code)) {
      return lineEnd(code);
    }
    effects.enter('htmlFlowData');
    lineText = '';
    return inLine(code);
  }

  function inLine(code: Code): StateResult {
    if (code === null || isLineEnding(code)) {
      effects.exit('htmlFlowData');
      return kind?.end?.test(lineText) === true ? done(code) : lineEnd(code);
    }
    lineText += textOf(code);
    effects.consume(code);
    return inLine;
  }

  function lineEnd(code: Code): StateResult {
    if (code === null) {
      return done(code);
    }
    return kind?.end === null ? effects.check(emptyNextLine, done, nextLine)(code) : nextLine(code);
  }

  function nextLine(code: Code): StateResult {
    return effects.check(nextLineInContainers, atNextLine, done)(code);
  }

  function atNextLine(code: Code): StateResult {
    effects.enter('lineEnding');
    effects.consume(code);
    effects.exit('lineEnding');
    return lineStart;
  }

  function done(code: Code): StateResult {
    effects.exit('htmlFlow');
    return ok(code);
  }
}

// Raw inline HTML as micromark reads it, except a `<!--` that opens no comment of CommonMark 0.30, which is text.
function tokenizeObsidianHtmlText(context: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  return effects.check(obsidianHtmlCommentAhead, htmlText.tokenize.call(context, effects, ok, nok), nok);
}

/*
 * A table as Obsidian reads it (see `ObsidianQuirkFlags.gfmTable`): a header row and a delimiter row that agree on the
 * leading pipe, then the lines after them that do. It interrupts no paragraph, and its rows are no other block, but a
 * container that a row opens ends it, as micromark's containers come before its flow.
 */
function tokenizeObsidianTable(context: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  let lines: string[] = [];
  let headerOffset = 0;
  let hasLeadingPipe = false;
  let next = '';
  const startAhead: Construct = {
    partial: true,
    tokenize(aheadEffects, aheadOk, aheadNok) {
      let text = '';
      return inLine;

      function inLine(code: Code): StateResult {
        if (code !== null && !isLineEnding(code)) {
          if (text === '') {
            aheadEffects.enter(PEEK);
          }
          text += textOf(code);
          aheadEffects.consume(code);
          return inLine;
        }
        if (text !== '') {
          aheadEffects.exit(PEEK);
        }
        lines.push(text);
        text = '';
        if (lines.length === TABLE_HEAD_LINES) {
          return isTableStart() ? aheadOk(code) : aheadNok(code);
        }
        if (code === null) {
          return aheadNok(code);
        }
        aheadEffects.enter('lineEnding');
        aheadEffects.consume(code);
        aheadEffects.exit('lineEnding');
        // A delimiter row that is a lazy line of a quote still makes a table, as in Obsidian.
        return inLine;
      }
    }
  };
  const rowAhead = scanAhead((text, code) => {
    if (code !== null && !isLineEnding(code)) {
      return null;
    }
    next = text;
    // A lazy line of the containers around the table is a row unless it opens a block that ends them, as in Obsidian.
    const isInterrupting = context.parser.lazy[context.now().line] === true && LAZY_ROW_INTERRUPT_RE.test(text);
    return !isInterrupting && isObsidianTableRow(text) && hasObsidianTableLeadingPipe(text) === hasLeadingPipe;
  });
  const rowAheadAfterLineEnding: Construct = { partial: true, tokenize: tokenizeRowAheadAfterLineEnding };
  return start;

  function start(code: Code): StateResult {
    if (context.interrupt) {
      return nok(code);
    }
    lines = [];
    // The indentation micromark took as a line prefix makes a row start without its pipe.
    headerOffset = isIndented(context) ? 1 : 0;
    return effects.check(startAhead, open, nok)(code);
  }

  // The header row, with the indentation micromark took, and the delimiter row.
  function headLines(): [string, string] {
    return [' '.repeat(headerOffset) + ensureNonNullable(lines[0], 'the header row'), ensureNonNullable(lines[1], 'the delimiter row')];
  }

  function isTableStart(): boolean {
    const [header, delimiter] = headLines();
    hasLeadingPipe = hasObsidianTableLeadingPipe(header);
    return isObsidianTableRow(header) && isObsidianTableRow(delimiter) && hasObsidianTableLeadingPipe(delimiter) === hasLeadingPipe && obsidianTableAlignments(delimiter) !== null;
  }

  function open(code: Code): StateResult {
    const [header, delimiter] = headLines();
    effects.enter('obsidianTable');
    const table = effects.enter('table');
    table._align = ensureNonNullable(obsidianTableAlignments(delimiter), 'the alignments of a table').map((alignment) => alignment ?? 'none');
    return runTokenOps(effects, [
      { kind: 'enter', type: 'tableHead' },
      ...tableRowOps(header, headerOffset, 'tableHeader'),
      ...leafOps('lineEnding', 1),
      ...nodeOps('tableDelimiterRow', leafOps('tableDelimiterFiller', delimiter.length)),
      { kind: 'exit', type: 'tableHead' }
    ], afterHead)(code);
  }

  function afterHead(code: Code): StateResult {
    return code === null ? done(code) : effects.check(rowAheadAfterLineEnding, startBody, done)(code);
  }

  // The line ending before the body is outside it, as in `micromark-extension-gfm-table`'s layout.
  function startBody(code: Code): StateResult {
    return runTokenOps(effects, [...leafOps('lineEnding', 1), { kind: 'enter', type: 'tableBody' }, ...tableRowOps(next, 0, 'tableData')], afterBodyRow)(code);
  }

  function bodyRow(code: Code): StateResult {
    return runTokenOps(effects, [...leafOps('lineEnding', 1), ...tableRowOps(next, 0, 'tableData')], afterBodyRow)(code);
  }

  function afterBodyRow(code: Code): StateResult {
    return code === null ? endBody(code) : effects.check(rowAheadAfterLineEnding, bodyRow, endBody)(code);
  }

  function endBody(code: Code): StateResult {
    effects.exit('tableBody');
    return done(code);
  }

  function done(code: Code): StateResult {
    effects.exit('table');
    effects.exit('obsidianTable');
    return ok(code);
  }

  // The next line is a row of this table: read after its line ending.
  function tokenizeRowAheadAfterLineEnding(aheadEffects: Effects, aheadOk: State, aheadNok: State): State {
    return (code) => {
      aheadEffects.enter('lineEnding');
      aheadEffects.consume(code);
      aheadEffects.exit('lineEnding');
      return aheadEffects.check(rowAhead, aheadOk, aheadNok);
    };
  }
}

/*
 * Obsidian's setext underline: under a paragraph of one line, at the start of its line, and with nothing after its
 * sequence. Anything else is left to the other constructs, as if micromark had no setext heading.
 */
function tokenizeSingleLineSetextUnderline(context: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  const underline = setextUnderline.tokenize.call(context, effects, ok, nok);
  return start;

  function start(code: Code): StateResult {
    return isIndented(context) || paragraphLinesBefore(context, context.now().line) !== 1 ? nok(code) : effects.check(bareUnderline, underline, nok)(code);
  }
}

// A line ending of inline content, read as micromark reads it, and recorded so the resolver finds it.
function tokenizeSoftLineBreak(context: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  return lineEnding.tokenize.call(context, effects, (code) => {
    softLineEndings.add(ensureNonNullable(context.events.findLast(($event) => $event[1].type === 'lineEnding'), 'the line ending')[1]);
    return ok(code);
  }, nok);
}

// Hands a tokenizer its context as a parameter.
function withContext(tokenize: ContextTokenizer): Tokenizer {
  return function tokenizeWithContext(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
    return tokenize(this, effects, ok, nok);
  };
}
