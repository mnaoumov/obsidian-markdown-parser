/**
 * @file
 *
 * The markdown line mode underneath the editor's classes: a TypeScript port of the CodeMirror 5 `markdown` mode
 * (MIT, copyright Marijn Haverbeke and others), as Obsidian forks it. With its editor layer, it is configured the
 * way HyperMD configures it and carries the rules Obsidian adds, and the Obsidian layer in `obsidian-mode.ts` wraps
 * it. Without that layer, it is the fork with its own default options, which is what a ```` ```markdown ```` block
 * runs.
 *
 * The port keeps the original's control flow on purpose: the editor's quirks are this tokenizer's behaviour, so the
 * structure is what makes them reproducible.
 */

/* eslint-disable complexity, no-magic-numbers, prefer-named-capture-group, unicorn/consistent-function-scoping, unicorn/name-replacements, unicorn/prefer-simple-condition-first -- A line-for-line port of an upstream tokenizer: its names, regular expressions, nested helpers and condition order stay as upstream wrote them. */

import type { StringStream as CodeMirrorStringStream } from '@codemirror/streamparser';

import type { AnyMode } from './mode.ts';

import { ensureNonNullable } from '../shared/ensure-non-nullable.ts';
import {
  copyState,
  startState
} from './mode.ts';

/**
 * The editor layer of the markdown mode: HyperMD's token types and options, and the rules Obsidian adds.
 */
export interface MarkdownEditorConfig {
  /**
   * Reads an Obsidian inline construct at the start of an inline token, when the layer above allows them.
   */
  readonly inlineHook: (stream: Stream, state: MarkdownState) => null | string;

  /**
   * Whether the line being read continues a block of the layer above, which is then never indented code.
   */
  readonly isContinuingBlock: (state: MarkdownState) => boolean;

  /**
   * Gives the length of the bare URL or email address at the cursor, or 0.
   */
  readonly matchBareUrl: (stream: Stream) => number;
}

/**
 * The HTML mode the markdown mode switches to.
 */
export interface MarkdownHtmlConfig {
  /**
   * Whether a state of the HTML mode sits in plain text outside every tag.
   */
  readonly isInText: (state: object) => boolean;

  /**
   * The HTML mode.
   */
  readonly mode: AnyMode;
}

/**
 * The markdown mode, with its internal token functions exposed for the layer that wraps it.
 */
export interface MarkdownMode {
  readonly blankLine: (state: MarkdownState) => null;
  readonly blockNormal: TokenFunction;
  readonly copyState: (state: MarkdownState) => MarkdownState;
  readonly footnoteLabelLink: TokenFunction;
  readonly footnoteUrl: TokenFunction;
  readonly footnoteUrlTitle: TokenFunction;
  readonly getType: (state: MarkdownState) => null | string;
  readonly htmlBlock: TokenFunction;
  readonly inlineNormal: TokenFunction;
  readonly internalLink: TokenFunction;
  readonly linkDefinitionInside: TokenFunction;
  readonly linkDefinitionUrl: TokenFunction;
  readonly startState: () => MarkdownState;
  readonly token: (stream: Stream, state: MarkdownState) => null | string;
}

/**
 * Configuration of {@link createMarkdownMode}.
 */
export interface MarkdownModeConfig {
  /**
   * The editor layer. Without it, the mode is Obsidian's fork with the options below.
   */
  readonly editor?: MarkdownEditorConfig;

  /**
   * Finds the mode for a fenced code block's info string.
   */
  readonly getCodeMode: (name: string) => AnyMode | null;

  /**
   * Whether formatting marks get `formatting-*` classes. Always on with the editor layer.
   */
  readonly highlightFormatting?: boolean;

  /**
   * The HTML mode, and whether a state of it sits in plain text outside every tag.
   */
  readonly html: MarkdownHtmlConfig;

  /**
   * Whether `~~` marks strikethrough. Always on with the editor layer.
   */
  readonly strikethrough?: boolean;

  /**
   * Whether a list item may open with a task marker. Always on with the editor layer.
   */
  readonly taskLists?: boolean;
}

/**
 * The markdown mode's state. Fields beyond the CodeMirror 5 ones belong to the Obsidian layer.
 */
export interface MarkdownState {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  block: TokenFunction;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  code: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  comment: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  em: false | string;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  extensionsAllowed: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  f: TokenFunction;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  fencedEndRE: null | RegExp;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  fenceIndent: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  fenceInList: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  formatting: Formatting;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  hashtag: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  header: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  highlight: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  highlightColor: string;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  hr: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  htmlState: null | object;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  image?: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  imageAltText?: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  imageMarker?: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  indentation: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  indentationDiff: null | number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  indentedCode: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  inline: TokenFunction;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  internalLink: InternalLinkState | null;
  // Obsidian 1.15: a mark closing emphasis, strikethrough or a code span wears `formatting-<kind>-end`.
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  isFormattingEndMarked: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  lineStartQuote: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  linkHref: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  linkText: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  linkTitle: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  list: boolean | null;
  readonly listStack: number[];
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  localMode: AnyMode | null;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  localState: null | object;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  mdInside: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  prevLine: LineInfo;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  quote: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  quoteFence: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  quoteOpen: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  setext: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  strikethrough: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  strong: false | string;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  taskClosed?: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  taskList: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  taskOpen?: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/no-undefined-return-type -- Mirrors CodeMirror 5's markdown mode, whose text handler answers `undefined` for no text, apart from `null`, the style of a token with no class.
  readonly text: (stream: Stream, state: MarkdownState) => null | string | undefined;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  thisLine: LineInfo;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  trailingSpace: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line tokenizer updates this state while consuming tokens and resetting lines.
  trailingSpaceNewLine: boolean;
}

/**
 * The line cursor the markdown mode reads, which can look at following lines.
 */
export interface Stream extends CodeMirrorStringStream {
  /**
   * Reads the line `n` lines after the current one.
   */
  // eslint-disable-next-line typescript-dev-toolkit/no-undefined-return-type -- Mirrors CodeMirror's StringStream.lookAhead, which answers `undefined` past the end of the document.
  readonly lookAhead: (n: number) => string | undefined;
}

/**
 * A token function: reads one token and returns its classes.
 */
export type TokenFunction = (stream: Stream, state: MarkdownState) => null | string;

type Formatting = false | string | string[];

interface InternalLinkState {
  readonly embed: boolean;
  readonly hasAlias: boolean;
  // Obsidian: the link opened at the `[` that opens a footnote label, which leaves the label's link text open after it.
  readonly isInFootnoteLabel?: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The tokenizer switches from the link target to its alias at the separator.
  part: 'alias' | 'target';
}

interface LineInfo {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The tokenizer records line classification after creating the line state.
  fencedCodeEnd?: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The tokenizer records line classification after creating the line state.
  header?: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The tokenizer records line classification after creating the line state.
  hr?: boolean;
  readonly stream: null | Stream;
}

// The fork's own token types, which HyperMD overrides for the editor.
const DEFAULT_TOKEN_TYPES = {
  code: 'comment',
  em: 'em',
  formatting: 'formatting',
  header: 'header',
  hr: 'hr',
  image: 'image',
  imageAltText: 'image-alt-text',
  imageMarker: 'image-marker',
  linkEmail: 'link',
  linkHref: 'string',
  linkInline: 'link',
  linkText: 'link',
  list1: 'variable-2',
  list2: 'variable-3',
  list3: 'keyword',
  quote: 'quote',
  strikethrough: 'strikethrough',
  strong: 'strong'
} as const;

const EDITOR_TOKEN_TYPES = {
  code: 'inline-code',
  em: 'em',
  formatting: 'formatting',
  header: 'header',
  hr: 'line-HyperMD-hr line-background-HyperMD-hr-bg hr',
  image: 'image',
  imageAltText: 'image-alt-text',
  imageMarker: 'image-marker',
  linkEmail: 'link',
  linkHref: 'string',
  linkInline: 'link',
  linkText: 'link',
  list1: 'list-1',
  list2: 'list-2',
  list3: 'list-3',
  quote: 'quote',
  strikethrough: 'strikethrough',
  strong: 'strong'
} as const;

const HR_RE = /^([*\-_])(?:\s*\1){2,}\s*$/u;
const LIST_RE = /^(?:[*\-+]|^[0-9]+([.)]))\s+/u;
const TASK_LIST_RE = /^\[(.)\](?=\s)/u;

/**
 * A bare URL, as HyperMD recognises one (from the CodeMirror 5 GFM mode).
 */
// CSpell:disable -- URI scheme names.
export const URL_RE =
  /^((?:(?:aaas?|about|acap|adiumxtra|af[ps]|aim|apt|attachment|aw|beshare|bitcoin|bolo|callto|cap|chrome(?:-extension)?|cid|coap|com-eventbrite-attendee|content|crid|cvs|data|dav|dict|dlna-(?:playcontainer|playsingle)|dns|doi|dtn|dvb|ed2k|facetime|feed|file|finger|fish|ftp|geo|gg|git|gizmoproject|go|gopher|gtalk|h323|hcp|https?|iax|icap|icon|im|imap|info|ipn|ipp|irc[6s]?|iris(?:\.beep|\.lwz|\.xpc|\.xpcs)?|itms|jar|javascript|jms|keyparc|lastfm|ldaps?|magnet|mailto|maps|market|message|mid|mms|ms-help|msnim|msrps?|mtqp|mumble|mupdate|mvn|news|nfs|nih?|nntp|notes|oid|opaquelocktoken|palm|paparazzi|platform|pop|pres|proxy|psyc|query|res(?:ource)?|rmi|rsync|rtmp|rtsp|secondlife|service|session|sftp|sgn|shttp|sieve|sips?|skype|sm[bs]|snmp|soap\.beeps?|soldat|spotify|ssh|steam|svn|tag|teamspeak|tel(?:net)?|tftp|things|thismessage|tip|tn3270|tv|udp|unreal|urn|ut2004|vemmi|ventrilo|view-source|webcal|wss?|wtai|wyciwyg|xcon(?:-userid)?|xfire|xmlrpc\.beeps?|xmpp|xri|ymsgr|z39\.50[rs]?):(?:\/{1,3}|[a-z0-9%])|www\d{0,3}[.]|[a-z0-9.-]+[.][a-z]{2,4}\/)(?:[^\s()<>]|\([^\s()<>]*\))+(?:\([^\s()<>]*\)|[^\s`*!()[\]{};:'".,<>?«»“”‘’]))/iu;
// CSpell:enable
const ATX_HEADER_RE = /^(#+)(?: |$)/u;
const SETEXT_HEADER_RE = /^ {0,3}(?:={1,}|-{2,})\s*$/u;
// Obsidian: a run of text also stops at `|` and `$`, the table and math marks.
const TEXT_RE = /^[^#![\]*_\\<>` "'(~:=|$%^]+/u;
const FENCED_CODE_RE = /^(~~~+|```+)[ \t]*([\w/+#-]*)[^\n`]*$/u;
const LINK_DEF_RE = /^\s*\[[^\]]+?\]:.*$/u;
// Obsidian: a definition whose label is a `^` with whitespace after it, which the editor reads as no footnote's.
const PLAIN_LINK_DEFINITION_RE = /^\[\^(?:[^\]\\]|\\.)*?\s(?:[^\]\\]|\\.)*\]:/u;
const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~\p{P}]/u;
const EXPANDED_TAB = ' '.repeat(4);
// Obsidian: the marks of a footnote definition, which wear no other style.
const FOOTNOTE_MARK = 'formatting formatting-link link';
// Obsidian: the color markers a highlight may open with, each two UTF-16 code units long.
const HIGHLIGHT_COLORS: ReadonlyMap<string, string> = new Map([
  ['🔴', 'red'],
  ['🔵', 'blue'],
  ['🟠', 'orange'],
  ['🟡', 'yellow'],
  ['🟢', 'green'],
  ['🟣', 'purple'],
  ['🟥', 'red'],
  ['🟦', 'blue'],
  ['🟧', 'orange'],
  ['🟨', 'yellow'],
  ['🟩', 'green'],
  ['🟪', 'purple']
]);
// The fork: the characters a backslash escapes, as CommonMark defines them.
const ESCAPABLE_RE = /^[\\`*{}[\]()#+\-.!_>~|\n"$%&',/:;<=?@^]/u;

const LINK_RE = {
  ')': /^(?:[^\\()]|\\.|\((?:[^\\()]|\\.)*\))*?(?=\))/u,
  ']': /^(?:[^\\[\]]|\\.|\[(?:[^\\[\]]|\\.)*\])*?(?=\])/u
} as const;

/**
 * Creates the markdown mode.
 *
 * @param config - The sub-modes it switches to, and its options.
 * @returns The mode.
 */
export function createMarkdownMode(config: MarkdownModeConfig): MarkdownMode {
  const htmlMode = config.html.mode;
  const editor = config.editor;
  const isEditor = editor !== undefined;
  const isHighlightFormatting = isEditor || config.highlightFormatting === true;
  const isStrikethrough = isEditor || config.strikethrough === true;
  const isTaskLists = isEditor || config.taskLists === true;
  const TOKEN_TYPES = isEditor ? EDITOR_TOKEN_TYPES : DEFAULT_TOKEN_TYPES;

  function setFormatting(state: MarkdownState, formatting: Formatting): void {
    if (isHighlightFormatting) {
      state.formatting = formatting;
    }
  }

  function switchInline(stream: Stream, state: MarkdownState, f: TokenFunction): null | string {
    state.f = f;
    state.inline = f;
    return f(stream, state);
  }

  function switchBlock(stream: Stream, state: MarkdownState, f: TokenFunction): null | string {
    state.f = f;
    state.block = f;
    return f(stream, state);
  }

  function blankLine(state: MarkdownState): null {
    state.linkTitle = false;
    state.linkHref = false;
    state.linkText = false;
    state.em = false;
    state.strong = false;
    state.strikethrough = false;
    state.highlight = false;
    state.quote = 0;
    state.indentedCode = false;
    /*
     * The original also leaves an HTML block here when its state is back in text. In this port that never holds at a
     * blank line: `htmlBlock` leaves the block on the token that brings its state back to text.
     */
    state.trailingSpace = 0;
    state.trailingSpaceNewLine = false;
    state.prevLine = state.thisLine;
    state.thisLine = { stream: null };
    return null;
  }

  function blockNormal(stream: Stream, state: MarkdownState): null | string {
    const isFirstTokenOnLine = stream.column() === state.indentation;
    const isPreviousLineIsEmpty = isLineEmpty(state.prevLine.stream);
    const isPreviousLineIsIndentedCode = state.indentedCode;
    const previousLineIsHr = state.prevLine.hr;
    const isPreviousLineIsList = state.list !== false;
    const maxNonCodeIndentation = (state.listStack.at(-1) ?? 0) + 3;

    state.indentedCode = false;

    const lineIndentation = state.indentation;
    if (state.indentationDiff === null) {
      state.indentationDiff = state.indentation;
      if (isPreviousLineIsList) {
        state.list = null;
        while (lineIndentation < (state.listStack.at(-1) ?? 0)) {
          state.listStack.pop();
          if (state.listStack.length > 0) {
            state.indentation = ensureNonNullable(state.listStack.at(-1), 'the indentation of the enclosing list item');
          } else {
            state.list = false;
          }
        }
        if (state.list !== false) {
          // A list item still open holds its indentation on the stack.
          state.indentationDiff = lineIndentation - ensureNonNullable(state.listStack.at(-1), 'the indentation of the enclosing list item');
        }
      }
    }

    const isAllowsInlineContinuation = !isPreviousLineIsEmpty && !previousLineIsHr && !state.prevLine.header
      && (!isPreviousLineIsList || !isPreviousLineIsIndentedCode) && !state.prevLine.fencedCodeEnd;

    const isHr = (state.list === false || previousLineIsHr === true || isPreviousLineIsEmpty)
      && state.indentation <= maxNonCodeIndentation && matchRe(stream, HR_RE) !== null;

    // Obsidian: a line that continues a footnote definition is never indented code.
    if (
      state.indentationDiff >= 4 && !(isEditor && editor.isContinuingBlock(state))
      && (isPreviousLineIsIndentedCode || state.prevLine.fencedCodeEnd === true || state.prevLine.header === true || isPreviousLineIsEmpty)
    ) {
      stream.skipToEnd();
      state.indentedCode = true;
      return TOKEN_TYPES.code;
    }
    if (stream.eatSpace()) {
      return null;
    }
    let match: null | RegExpMatchArray = null;
    if (
      isFirstTokenOnLine && state.indentation <= maxNonCodeIndentation && (match = matchRe(stream, ATX_HEADER_RE))
      && ensureNonNullable(match[1], 'the heading mark').length <= 6
    ) {
      state.quote = 0;
      state.header = ensureNonNullable(match[1], 'the heading mark').length;
      state.thisLine.header = true;
      setFormatting(state, 'header');
      state.f = state.inline;
      return getType(state);
    }
    if (state.indentation <= maxNonCodeIndentation && stream.eat('>')) {
      state.quote = isFirstTokenOnLine ? 1 : state.quote + 1;
      state.quoteOpen = true;
      setFormatting(state, 'quote');
      stream.eatSpace();
      // Obsidian: a callout marker joins the quote mark, and is one only before whitespace or the end of its line.
      // A callout opens a quote: on a line's first mark only when the line above is not a quote line, even in a quote fence.
      return isEditor && (!isFirstTokenOnLine || state.lineStartQuote === 0) && matchRe(stream, /^\[![^\]]+\][+-]?(?:\s|$)\s*/u)
        ? `${ensureNonNullable(getType(state), 'the classes of the quote mark')} hmd-callout line-HyperMD-callout`
        : getType(state);
    }
    /*
     * Obsidian: a fence inside a quote toggles an inline-code state instead of opening a code block. It must be the
     * first inline token after a quote mark, which may be on an earlier line when nothing followed that mark; a fence
     * that could open a code block is read as one first. That includes a fence after a quote mark whose column equals a
     * block indentation left behind when the line closed every list item, since the mark is then not the first token.
     * The fork alone reads such a fence in `inlineNormal`.
     */
    const isAfterQuoteMark = />\s*$/u.test(stream.string.slice(0, stream.start)) || (state.quoteOpen && state.indentation > maxNonCodeIndentation);
    const isFenceCanOpenBlock = isFirstTokenOnLine && state.indentation <= maxNonCodeIndentation;
    if (isEditor && state.quote && isAfterQuoteMark && !isFenceCanOpenBlock && (match = matchRe(stream, FENCED_CODE_RE))) {
      state.quoteFence = state.quoteFence ? 0 : ensureNonNullable(match[1], 'the fence').length;
      return withCodeStyle(getType(state));
    }
    if (!isHr && !state.setext && isFirstTokenOnLine && state.indentation <= maxNonCodeIndentation && (match = matchRe(stream, LIST_RE))) {
      const listType = match[1] ? 'ol' : 'ul';

      state.indentation = lineIndentation + stream.current().length;
      state.list = true;
      state.quote = 0;

      state.listStack.push(state.indentation);
      state.em = false;
      state.strong = false;
      state.code = 0;
      state.quoteFence = 0;
      state.strikethrough = false;
      // The fork: a highlight does not carry into a list item either.
      state.highlight = false;

      if (isTaskLists && matchRe(stream, TASK_LIST_RE, false)) {
        state.taskList = true;
      }
      state.f = state.inline;
      setFormatting(state, ['list', `list-${listType}`]);
      return getType(state);
    }
    if (isFirstTokenOnLine && state.indentation <= maxNonCodeIndentation && (match = matchRe(stream, FENCED_CODE_RE))) {
      return openFence(stream, state, match);
    }
    if (
      state.setext !== 0 || (
        (!isAllowsInlineContinuation || !isPreviousLineIsList) && !state.quote && state.list === false
        && !state.code && !state.quoteFence && !isHr && !LINK_DEF_RE.test(stream.string)
        && (match = SETEXT_HEADER_RE.exec(stream.lookAhead(1) ?? '')) !== null
        && stream.lookAhead(1) !== undefined
      )
    ) {
      if (state.setext) {
        state.header = state.setext;
        state.setext = 0;
        stream.skipToEnd();
        setFormatting(state, 'header');
      } else {
        state.header = match?.[0].startsWith('=') ? 1 : 2;
        state.setext = state.header;
      }
      state.thisLine.header = true;
      state.f = state.inline;
      return getType(state);
    }
    if (isHr) {
      stream.skipToEnd();
      state.hr = true;
      state.thisLine.hr = true;
      return TOKEN_TYPES.hr;
    }
    return switchInline(stream, state, stream.peek() === '[' ? footnoteLink : state.inline);
  }

  function openFence(stream: Stream, state: MarkdownState, match: RegExpMatchArray): null | string {
    state.quote = 0;
    state.quoteFence = 0;
    state.fenceIndent = stream.indentation();
    state.fenceInList = state.list !== false;
    state.fencedEndRE = new RegExp(String.raw`^\s*${ensureNonNullable(match[1], 'the fence')}+ *$`, 'u');
    state.localMode = config.getCodeMode(ensureNonNullable(match[2], 'the language of the fence'));
    if (state.localMode) {
      state.localState = startState(state.localMode);
    }
    state.f = local;
    state.block = local;
    setFormatting(state, 'code-block');
    state.code = -1;
    return getType(state);
  }

  function htmlBlock(stream: Stream, state: MarkdownState): null | string {
    // The HTML block opens with its state, and leaves it on the token that closes it.
    const htmlState = ensureNonNullable(state.htmlState, 'the state of the HTML block');
    const style = htmlMode.token(stream, htmlState);
    if (config.html.isInText(htmlState) || (state.mdInside && stream.current().includes('>'))) {
      // Obsidian: HTML that ends inside the label of a definition opening its line hands the label back.
      state.f = isEditor && state.linkText && state.inline === footnoteLink ? footnoteLinkInside : inlineNormal;
      state.block = blockNormal;
      state.htmlState = null;
    }
    return style;
  }

  function local(stream: Stream, state: MarkdownState): null | string {
    // Obsidian: a fence line keeps its indentation in its own token, and a fence ignores the end of its list item.
    if (stream.sol()) {
      state.indentation = ensureNonNullable(/^\s*/u.exec(stream.string), 'the indentation of the line')[0].replaceAll('\t', () => EXPANDED_TAB).length;
    }
    const currentListInd = state.listStack.at(-1) ?? 0;
    const maxFencedEndInd = currentListInd + 3;
    // Obsidian: a closing fence is indented like the opening line, or at least as far in a list item.
    const isIndentFits = state.fenceInList ? state.indentation >= state.fenceIndent : state.indentation === state.fenceIndent;
    if (state.fencedEndRE && stream.sol() && state.indentation <= maxFencedEndInd && isIndentFits && matchRe(stream, state.fencedEndRE)) {
      setFormatting(state, 'code-block');
      const returnType = getType(state);
      state.localMode = null;
      state.localState = null;
      state.block = blockNormal;
      state.f = inlineNormal;
      state.fencedEndRE = null;
      state.code = 0;
      state.thisLine.fencedCodeEnd = true;
      return returnType;
    }
    if (state.localMode && state.localState) {
      return state.localMode.token(stream, state.localState);
    }
    stream.skipToEnd();
    return TOKEN_TYPES.code;
  }

  function getType(state: MarkdownState): null | string {
    const styles: string[] = [];

    if (state.formatting) {
      styles.push(TOKEN_TYPES.formatting);
      if (typeof state.formatting === 'string') {
        setFormatting(state, [state.formatting]);
      }
      for (const formatting of state.formatting) {
        styles.push(`${TOKEN_TYPES.formatting}-${formatting}`);
        if (formatting === 'header') {
          styles.push(`${TOKEN_TYPES.formatting}-${formatting}-${String(state.header)}`);
        } else if (formatting === 'quote') {
          styles.push(`${TOKEN_TYPES.formatting}-${formatting}-${String(state.quote)}`);
        }
      }
    }

    if (state.taskOpen) {
      styles.push('meta');
      return styles.join(' ');
    }
    if (state.taskClosed) {
      styles.push('property');
      return styles.join(' ');
    }

    if (state.linkHref) {
      styles.push(TOKEN_TYPES.linkHref, 'url');
    }
    // The fork styles a link's address like the text around it.
    if (state.strong) {
      styles.push(TOKEN_TYPES.strong);
    }
    if (state.em) {
      styles.push(TOKEN_TYPES.em);
    }
    if (state.strikethrough) {
      styles.push(TOKEN_TYPES.strikethrough);
    }
    if (state.highlight) {
      styles.push('highlight');
      if (state.highlightColor) {
        styles.push(`highlight-${state.highlightColor}`);
      }
    }
    if (state.linkText) {
      styles.push(TOKEN_TYPES.linkText);
    }
    // Obsidian: a quote mark never wears the code style of a span it sits in.
    if ((state.code || state.quoteFence) && !styles.includes('formatting-quote')) {
      styles.push(TOKEN_TYPES.code);
    }
    if (state.image) {
      styles.push(TOKEN_TYPES.image);
    }
    if (state.imageAltText) {
      styles.push(TOKEN_TYPES.imageAltText, 'link');
    }
    if (state.imageMarker) {
      styles.push(TOKEN_TYPES.imageMarker);
    }

    if (state.header) {
      styles.push(TOKEN_TYPES.header, `${TOKEN_TYPES.header}-${String(state.header)}`);
    }

    if (state.quote) {
      styles.push(TOKEN_TYPES.quote, `${TOKEN_TYPES.quote}-${String(state.quote)}`);
    }

    if (state.list !== false) {
      const listModule = (state.listStack.length - 1) % 3;
      if (!listModule) {
        styles.push(TOKEN_TYPES.list1);
      } else if (listModule === 1) {
        styles.push(TOKEN_TYPES.list2);
      } else {
        styles.push(TOKEN_TYPES.list3);
      }
    }

    if (state.trailingSpaceNewLine) {
      styles.push('trailing-space-new-line');
    } else if (state.trailingSpace) {
      styles.push(`trailing-space-${state.trailingSpace % 2 ? 'a' : 'b'}`);
    }

    return styles.length > 0 ? styles.join(' ') : null;
  }

  // Obsidian: a token of a quote fence wears the code style once, whether or not the state already gives it.
  function withCodeStyle(type: null | string): string {
    return type?.split(' ').includes(TOKEN_TYPES.code) ? type : [type, TOKEN_TYPES.code].filter(Boolean).join(' ');
  }

  // eslint-disable-next-line typescript-dev-toolkit/no-undefined-return-type -- Mirrors CodeMirror 5's markdown mode, whose text handler answers `undefined` for no text, apart from `null`, the style of a token with no class.
  function handleText(stream: Stream, state: MarkdownState): null | string | undefined {
    return matchRe(stream, TEXT_RE) ? getType(state) : undefined;
  }

  function inlineNormal(stream: Stream, state: MarkdownState): null | string {
    const isFirstTokenInQuote = state.quoteOpen;
    state.quoteOpen = false;
    const isExtensionsAllowed = isEditor && state.extensionsAllowed;
    const hooked = isExtensionsAllowed ? editor.inlineHook(stream, state) : null;
    if (hooked !== null) {
      return hooked;
    }

    const style = state.text(stream, state);
    if (style !== undefined) {
      return style;
    }

    // The fork: an internal link right after a list marker leaves the marker's state for the link's end to clear.
    if (state.list && !(isExtensionsAllowed && !state.image && matchRe(stream, /^\[\[.*?\]\]/u, false))) {
      state.list = null;
      /*
       * Obsidian: a fence right after a list marker opens a code block. A heading mark makes a heading only right after a
       * bullet, which the editor's own layer reads (`obsidian-mode.ts`), not after an ordered list marker.
       */
      const fence = matchRe(stream, FENCED_CODE_RE);
      return fence ? openFence(stream, state, fence) : getType(state);
    }

    if (state.taskList) {
      const task = matchRe(stream, TASK_LIST_RE);
      state.taskList = false;
      /*
       * The list marker set `taskList` only where a task mark follows it, so outside the editor the mark is read here.
       * In the editor a layer above may read first, and the token is a task mark all the same.
       */
      if (task?.[1] === ' ') {
        state.taskOpen = true;
      } else {
        state.taskClosed = true;
      }
      setFormatting(state, 'task');
      return isEditor ? `${ensureNonNullable(getType(state), 'the classes of the task mark')} line-HyperMD-task-line` : getType(state);
    }

    state.taskOpen = false;
    state.taskClosed = false;

    // The fork: a fence as the first inline token after a quote mark toggles a code span.
    if (!isEditor && isFirstTokenInQuote && matchRe(stream, FENCED_CODE_RE)) {
      const t = getType(state);
      state.code = state.code === 3 ? 0 : 3;
      return state.code ? getType(state) : t;
    }

    if (state.header && matchRe(stream, /^#+$/u)) {
      setFormatting(state, 'header');
      return getType(state);
    }

    if (state.quoteFence) {
      // A backtick run as long as the fence closes the state, like a code span.
      const run = matchRe(stream, /^`+/u);
      if (run && run[0].length >= 3) {
        state.quoteFence = 0;
        return `${getType(state) ?? ''} formatting formatting-code${state.isFormattingEndMarked ? ' formatting-code-end' : ''} inline-code`;
      }
      // Anything else is read one character at a time, so a closing heading mark is still seen.
      if (!run) {
        stream.next();
      }
      return withCodeStyle(getType(state));
    }

    const ch = stream.next() ?? '';

    if (state.linkTitle) {
      state.linkTitle = false;
      let matchCh = ch === '(' ? ')' : ch;
      matchCh = matchCh.replaceAll(/([.?*+^[\]\\(){}|-])/gu, String.raw`\$1`);
      const regex = String.raw`^\s*(?:[^${matchCh}\\]+|\\\\|\\.)${matchCh}`;
      if (matchRe(stream, new RegExp(regex, 'u'))) {
        return TOKEN_TYPES.linkHref;
      }
    }

    if (ch === '`') {
      const previousFormatting = state.formatting;
      setFormatting(state, 'code');
      stream.eatWhile('`');
      const count = stream.current().length;
      if (state.code === 0 && (!state.quote || count === 1)) {
        state.code = count;
        return getType(state);
      }
      if (count === state.code) {
        if (state.isFormattingEndMarked) {
          setFormatting(state, ['code', 'code-end']);
        }
        const t = getType(state);
        state.code = 0;
        return t;
      }
      state.formatting = previousFormatting;
      return getType(state);
    }
    if (state.code) {
      return getType(state);
    }

    // The fork: a backslash takes the character after it only when CommonMark lets it escape that character.
    if (ch === '\\' && matchRe(stream, ESCAPABLE_RE) && isHighlightFormatting) {
      const type = getType(state);
      const formattingEscape = `${TOKEN_TYPES.formatting}-escape`;
      return type ? `${type} ${formattingEscape}` : formattingEscape;
    }

    // Obsidian: `%%` comments.
    if (ch === '%' && isExtensionsAllowed && stream.eat('%')) {
      if (state.comment) {
        const t = getType(state);
        state.comment = false;
        return `${t ?? ''} comment-end formatting`;
      }
      state.comment = true;
      return `${getType(state) ?? ''} comment comment-start formatting`;
    }

    // Obsidian: `==highlight==`.
    if (ch === '=' && isEditor && stream.eat('=')) {
      const runStart = stream.pos - 2;
      stream.eatWhile('=');
      if (state.highlight) {
        setFormatting(state, ['highlight', 'highlight-end']);
        const t = getType(state);
        state.highlight = false;
        return t;
      }
      if (matchRe(stream, /^[^\s>]/u, false)) {
        state.highlight = true;
        // A color marker right after the mark is part of it.
        state.highlightColor = HIGHLIGHT_COLORS.get(stream.string.slice(stream.pos, stream.pos + 2)) ?? '';
        if (state.highlightColor) {
          stream.pos += 2;
        }
        setFormatting(state, 'highlight');
        return getType(state);
      }
      stream.pos = runStart + 1;
    } else if (ch === ' ' && isEditor && stream.match('==', true)) {
      // A mark with a space on each side neither opens nor closes.
      if (stream.peek() === ' ') {
        return getType(state);
      }
      stream.backUp(2);
    }

    // Obsidian: `[[internal links]]` and `![[embeds]]`, when the line closes them, link text included.
    if ((ch === '[' || ch === '!') && isExtensionsAllowed && !state.image) {
      const isEmbed = ch === '!';
      const linkMatch = matchRe(stream, isEmbed ? /^\[\[(.*?)\]\]/u : /^\[(.*?)\]\]/u, false);
      if (linkMatch) {
        stream.pos += isEmbed ? 2 : 1;
        state.internalLink = { embed: isEmbed, hasAlias: ensureNonNullable(linkMatch[1], 'the internal link').includes('|'), part: 'target' };
        state.f = internalLink;
        state.inline = internalLink;
        return `${getType(state) ?? ''} formatting-link formatting-link-start${isEmbed ? ' formatting-embed' : ''}`;
      }
    }

    if (ch === '!' && matchRe(stream, /^\[[^\]]*\] ?(?:\(|\[)/u, false)) {
      state.imageMarker = true;
      state.image = true;
      setFormatting(state, 'image');
      return getType(state);
    }

    if (ch === '[' && state.imageMarker && matchRe(stream, /^[^\]]*\](\(.*?\)| ?\[.*?\])/u, false)) {
      state.imageMarker = false;
      state.imageAltText = true;
      setFormatting(state, 'image');
      return getType(state);
    }

    if (ch === ']' && state.imageAltText) {
      setFormatting(state, 'image');
      const type = getType(state);
      state.imageAltText = false;
      state.image = false;
      state.inline = linkHref;
      state.f = linkHref;
      return type;
    }

    if (ch === '[' && !state.image) {
      if (state.linkText && matchRe(stream, /^.*?\]/u)) {
        return getType(state);
      }
      state.linkText = true;
      setFormatting(state, 'link');
      return getType(state);
    }

    if (ch === ']' && state.linkText) {
      setFormatting(state, 'link');
      const type = getType(state);
      state.linkText = false;
      // Obsidian: a reference label must follow the link text with no space.
      const next = matchRe(stream, /^\(.*?\)|^\[.*?\]/u, false) ? linkHref : inlineNormal;
      state.inline = next;
      state.f = next;
      return type;
    }

    if (ch === '<' && matchRe(stream, /^(https?|ftps?):\/\/(?:[^\\>]|\\.)+>/u, false)) {
      state.f = linkInline;
      state.inline = linkInline;
      setFormatting(state, 'link');
      const type = getType(state);
      return `${type ? `${type} ` : ''}${TOKEN_TYPES.linkInline}`;
    }

    if (ch === '<' && matchRe(stream, /^[^> \\]+@(?:[^\\>]|\\.)+>/u, false)) {
      state.f = linkEmailInline;
      state.inline = linkEmailInline;
      setFormatting(state, 'link');
      const type = getType(state);
      return `${type ? `${type} ` : ''}${TOKEN_TYPES.linkEmail}`;
    }

    if (ch === '<' && matchRe(stream, /^(!--|\?|!\[CDATA\[|[a-z][a-z0-9-]*(?:\s+[a-z_:.-]+(?:\s*=\s*[^>]+)?)*\s*(?:>|$))/iu, false)) {
      const end = stream.string.indexOf('>', stream.pos);
      if (end !== -1) {
        const atts = stream.string.slice(stream.start, end);
        if (/markdown\s*=\s*(?:'|"){0,1}1(?:'|"){0,1}/u.test(atts)) {
          state.mdInside = true;
        }
      }
      stream.backUp(1);
      state.htmlState = startState(htmlMode);
      return switchBlock(stream, state, htmlBlock);
    }

    if (ch === '<' && matchRe(stream, /^\/\w*?>/u)) {
      state.mdInside = false;
      return 'tag';
    }
    if (ch === '*' || ch === '_') {
      let length = 1;
      const before = stream.pos === 1 ? ' ' : stream.string.charAt(stream.pos - 2);
      while (length < 3 && stream.eat(ch)) {
        length++;
      }
      const after = stream.peek() ?? ' ';
      const isLeftFlanking = !/\s/u.test(after) && (!PUNCTUATION.test(after) || /\s/u.test(before) || PUNCTUATION.test(before));
      const isRightFlanking = !/\s/u.test(before) && (!PUNCTUATION.test(before) || /\s/u.test(after) || PUNCTUATION.test(after));
      let nextEm: boolean | null = null;
      let nextStrong: boolean | null = null;
      if (length % 2) {
        if (!state.em && isLeftFlanking && (ch === '*' || !isRightFlanking || PUNCTUATION.test(before))) {
          nextEm = true;
        } else if (state.em === ch && isRightFlanking && (ch === '*' || !isLeftFlanking || PUNCTUATION.test(after))) {
          nextEm = false;
        }
      }
      if (length > 1) {
        if (!state.strong && isLeftFlanking && (ch === '*' || !isRightFlanking || PUNCTUATION.test(before))) {
          nextStrong = true;
        } else if (state.strong === ch && isRightFlanking && (ch === '*' || !isLeftFlanking || PUNCTUATION.test(after))) {
          nextStrong = false;
        }
      }
      if (nextStrong !== null || nextEm !== null) {
        if (state.isFormattingEndMarked) {
          setFormatting(state, [
            ...(nextStrong === null ? [] : ['strong']),
            ...(nextStrong === false ? ['strong-end'] : []),
            ...(nextEm === null ? [] : ['em']),
            ...(nextEm === false ? ['em-end'] : [])
          ]);
        } else if (nextEm === null) {
          setFormatting(state, 'strong');
        } else if (nextStrong === null) {
          setFormatting(state, 'em');
        } else {
          setFormatting(state, 'strong em');
        }
        if (nextEm === true) {
          state.em = ch;
        }
        if (nextStrong === true) {
          state.strong = ch;
        }
        const t = getType(state);
        if (nextEm === false) {
          state.em = false;
        }
        if (nextStrong === false) {
          state.strong = false;
        }
        return t;
      }
    } else if (ch === ' ' && (stream.eat('*') || stream.eat('_'))) {
      if (stream.peek() === ' ') {
        return getType(state);
      }
      stream.backUp(1);
    }

    if (ch === '~' && isStrikethrough && stream.eatWhile(ch)) {
      if (state.strikethrough) {
        setFormatting(state, state.isFormattingEndMarked ? ['strikethrough', 'strikethrough-end'] : 'strikethrough');
        const t = getType(state);
        state.strikethrough = false;
        return t;
      }
      if (matchRe(stream, /^[^\s]/u, false)) {
        state.strikethrough = true;
        setFormatting(state, 'strikethrough');
        return getType(state);
      }
    } else if (ch === ' ' && isStrikethrough && stream.match('~~', true)) {
      if (stream.peek() === ' ') {
        return getType(state);
      }
      stream.backUp(2);
    }

    if (ch === ' ') {
      if (matchRe(stream, /^ +$/u, false)) {
        state.trailingSpace++;
      } else if (state.trailingSpace) {
        state.trailingSpaceNewLine = true;
      }
    }

    return getType(state);
  }

  function internalLink(stream: Stream, state: MarkdownState): null | string {
    const link = state.internalLink;
    /*
     * The fork: the link's pipes, comment marks and end are read as markdown on the state itself, which clears a list
     * marker's state the link's opening left.
     */
    if (state.list && (stream.match(']]', false) || stream.peek() === '|' || stream.match('%%', false))) {
      state.list = null;
    }
    if (!link || stream.match(']]')) {
      state.internalLink = null;
      // Obsidian: after a link opened at a footnote label's `[`, the rest of the line is the label's link text.
      const next = link?.isInFootnoteLabel ? footnoteLabelLinkRest : inlineNormal;
      state.f = next;
      state.inline = next;
      // Obsidian: the closing mark is read as inline markdown, which takes no definition's title after it.
      state.linkTitle = false;
      // Obsidian: an internal link opened in link text ends the link text with its closing mark.
      state.linkText = Boolean(link?.isInFootnoteLabel);
      return `${getType(state) ?? ''} formatting-link formatting-link-end`;
    }
    const embed = link.embed ? ' hmd-embed' : '';
    // Obsidian: every pipe of the link is a pipe, in the alias too.
    if (stream.eat('|')) {
      link.part = 'alias';
      return `${getType(state) ?? ''} hmd-internal-link link-alias-pipe${embed}`;
    }
    const part = link.part === 'alias' ? ' link-alias' : (link.hasAlias ? ' link-has-alias' : '');
    // Obsidian: a `%%` inside the link opens or closes a comment.
    if (state.extensionsAllowed && stream.match('%%', false)) {
      return [inlineNormal(stream, state), `hmd-internal-link${embed}${part}`].filter(Boolean).join(' ');
    }
    /*
     * Obsidian: any other character of the link is a token of its own, whose classes are a read of it as inline markdown
     * on a copy of the state, without Obsidian's syntax, so a `[` there wears the classes of opening link text and a `\`
     * those of an escape, and the characters after them none. A footnote reference is read by the layer above. While a
     * list marker's state is left, the read gives only the context's classes.
     */
    if (state.list) {
      stream.next();
      return `${ensureNonNullable(getType(state), 'the classes of the list item')} hmd-internal-link${embed}${part}`;
    }
    const readState = copyMarkdownState(state);
    readState.f = inlineNormal;
    readState.inline = inlineNormal;
    readState.extensionsAllowed = false;
    const start = stream.pos;
    const type = inlineNormal(stream, readState);
    stream.pos = start + 1;
    return `${type ?? ''} hmd-internal-link${embed}${part}`;
  }

  function copyMarkdownState(s: MarkdownState): MarkdownState {
    return {
      ...s,
      formatting: false,
      htmlState: s.htmlState && copyState(htmlMode, s.htmlState),
      listStack: [...s.listStack],
      localState: s.localMode && s.localState ? copyState(s.localMode, s.localState) : null
    };
  }

  // An email autolink's address: Obsidian gives the whole of it `url`.
  function linkEmailInline(stream: Stream, state: MarkdownState): null | string {
    if (stream.peek() === '>') {
      return linkInline(stream, state);
    }
    matchRe(stream, /^[^>]+/u);
    return isEditor ? `${TOKEN_TYPES.linkInline} url` : TOKEN_TYPES.linkInline;
  }

  function linkInline(stream: Stream, state: MarkdownState): null | string {
    if (stream.peek() === '>') {
      stream.next();
      state.f = inlineNormal;
      state.inline = inlineNormal;
      setFormatting(state, 'link');
      const type = getType(state);
      return `${type ? `${type} ` : ''}${TOKEN_TYPES.linkInline}`;
    }

    /*
     * Obsidian: the part of an autolink's address a bare URL would take is also a URL, outside a link's text. The rest
     * of the address, from a mark, a space or a bracket on, is the link alone.
     */
    if (isEditor && !state.linkText && matchRe(stream, URL_RE)) {
      return `${TOKEN_TYPES.linkInline} url`;
    }

    stream.next();
    matchRe(stream, /^[^>]+/u);
    return TOKEN_TYPES.linkInline;
  }

  /*
   * The original also reads whitespace and any other character here, the latter as an error. This port enters it only
   * when a `(` or a `[` follows the link text, so the token always opens the destination or the label.
   */
  function linkHref(stream: Stream, state: MarkdownState): null | string {
    const inside = getLinkHrefInside(stream.next() === '[' ? ']' : ')');
    state.f = inside;
    state.inline = inside;
    setFormatting(state, 'link-string');
    state.linkHref = true;
    return getType(state);
  }

  function getLinkHrefInside(endChar: ')' | ']'): TokenFunction {
    return (stream, state) => {
      const ch = stream.next();

      if (ch === endChar) {
        state.f = inlineNormal;
        state.inline = inlineNormal;
        setFormatting(state, 'link-string');
        const returnState = getType(state);
        state.linkHref = false;
        return returnState;
      }

      matchRe(stream, LINK_RE[endChar]);
      state.linkHref = true;
      return getType(state);
    };
  }

  function footnoteLink(stream: Stream, state: MarkdownState): null | string {
    if (matchRe(stream, /^(?:[^\]\\]|\\.)*\]:/u, false)) {
      /*
       * Obsidian: only a definition at its line's first character is a footnote's, and not one whose label is a `^` with
       * whitespace after it. Any other is read as the fork reads it.
       */
      const isFootnote = isEditor && stream.pos === 0 && !matchRe(stream, PLAIN_LINK_DEFINITION_RE, false);
      state.f = isFootnote ? footnoteLinkInside : linkDefinitionInside;
      stream.next();
      setFormatting(state, 'link');
      state.linkText = true;
      if (!isFootnote) {
        return getType(state);
      }
      // Obsidian: the `^` of a footnote definition belongs to the opening mark.
      stream.eat('^');
      // Obsidian joins the comment class onto this mark without a space, unless a code span hides the comment.
      return state.comment && state.extensionsAllowed ? `comment${FOOTNOTE_MARK}` : FOOTNOTE_MARK;
    }
    return switchInline(stream, state, inlineNormal);
  }

  function footnoteLinkInside(stream: Stream, state: MarkdownState): null | string {
    if (stream.match(']:', true)) {
      state.f = footnoteUrl;
      state.inline = footnoteUrl;
      setFormatting(state, 'link');
      state.linkText = false;
      return FOOTNOTE_MARK;
    }

    /*
     * Obsidian: a `[` that opens the label opens link text inside it, which runs to the label's `]:`: the `[` is a link
     * mark, a later `[` is text, and every token of the label wears the link style once more.
     */
    if (isEditor && stream.string.startsWith('[^[') && stream.pos >= 2) {
      if (stream.pos === 2) {
        /*
         * Obsidian: an internal link the line closes opens at that `[`, whose token is the label's link mark and the
         * link's opening mark at once. Its target and alias are read as in link text, without the label's classes. A
         * definition's label is read only where Obsidian's syntax is, at its line's start outside code and HTML.
         */
        const linkMatch = matchRe(stream, /^\[\[(.*?)\]\]/u, false);
        if (linkMatch) {
          stream.pos += 2;
          setFormatting(state, 'link');
          const type = ensureNonNullable(getType(state), 'the classes of the link mark');
          state.internalLink = {
            embed: false,
            hasAlias: ensureNonNullable(linkMatch[1], 'the internal link').includes('|'),
            isInFootnoteLabel: true,
            part: 'target'
          };
          state.f = internalLink;
          state.inline = internalLink;
          return `${type} ${TOKEN_TYPES.linkText} formatting-link formatting-link-start`;
        }
        stream.next();
        setFormatting(state, 'link');
        return `${ensureNonNullable(getType(state), 'the classes of the link mark')} ${TOKEN_TYPES.linkText}`;
      }
      const type = matchRe(stream, /^\[[^\]\\]*/u) ? getType(state) : inlineNormal(stream, state);
      return [type, TOKEN_TYPES.linkText].filter(Boolean).join(' ');
    }

    /*
     * Obsidian: a `[` after label text ends the label and opens link text, which the line reads on as inline markdown:
     * the `[` wears the label's mark style and the link style, and the `]` that closes the link text is a plain link
     * mark, after which nothing of the definition is left.
     */
    if (isEditor && stream.peek() === '[' && !stream.string.startsWith('[^[') && !(state.extensionsAllowed && matchRe(stream, /^\[\[.*?\]\]/u, false))) {
      stream.next();
      setFormatting(state, 'link');
      state.f = footnoteLabelLink;
      state.inline = footnoteLabelLink;
      return `${ensureNonNullable(getType(state), 'the classes of the link mark')} ${TOKEN_TYPES.linkText}`;
    }

    /*
     * Obsidian: the label is read as inline markdown, as the editor reads the line from the label on as a line of its
     * own, so it wears the context styles, while the definition's marks wear none.
     */
    return inlineNormal(stream, state);
  }

  /*
   * Obsidian: the link text a `[` after a footnote label's text opens. A `[` right after it is text up to the next `]`, as
   * a `[` inside link text is, and the line reads on as inline markdown. The label's `]:` is always such a `]`.
   */
  function footnoteLabelLink(stream: Stream, state: MarkdownState): null | string {
    state.f = inlineNormal;
    state.inline = inlineNormal;
    if (stream.peek() === '[') {
      matchRe(stream, /^\[.*?\]/u);
      return getType(state);
    }
    return inlineNormal(stream, state);
  }

  /*
   * Obsidian: the rest of the line after an internal link opened at a footnote label's `[` is link text, read as no
   * markdown. A `]` there stops the editor's own tokenizer, which throws, so it is read as text here too.
   */
  function footnoteLabelLinkRest(stream: Stream, state: MarkdownState): null | string {
    stream.skipToEnd();
    return getType(state);
  }

  function linkDefinitionInside(stream: Stream, state: MarkdownState): null | string {
    if (stream.match(']:', true)) {
      state.f = linkDefinitionUrl;
      state.inline = linkDefinitionUrl;
      setFormatting(state, 'link');
      const returnType = getType(state);
      state.linkText = false;
      return returnType;
    }

    const comment = takeDefinitionCommentMark(stream, state);
    if (comment !== null) {
      return `${TOKEN_TYPES.linkText} ${comment}`;
    }

    matchRe(stream, /^(?:[^\]\\]|\\.)+/u);
    return TOKEN_TYPES.linkText;
  }

  // Obsidian: a `%%` that starts a token of a definition opens or closes a comment.
  function takeDefinitionCommentMark(stream: Stream, state: MarkdownState): null | string {
    if (!isEditor || !state.extensionsAllowed || !stream.match('%%', true)) {
      return null;
    }
    state.comment = !state.comment;
    return state.comment ? 'comment comment-start formatting' : 'comment-end formatting';
  }

  function linkDefinitionUrl(stream: Stream, state: MarkdownState): null | string {
    if (stream.eatSpace()) {
      return null;
    }
    const isExtensionsAllowed = isEditor && state.extensionsAllowed;
    // Obsidian: math before the URL leaves the next word to be the URL.
    const math = isExtensionsAllowed && stream.peek() === '$' ? editor.inlineHook(stream, state) : null;
    if (math !== null) {
      return math;
    }
    state.f = inlineNormal;
    state.inline = inlineNormal;
    const start = stream.pos;
    const urlLength = isExtensionsAllowed ? editor.matchBareUrl(stream) : 0;
    const internalLinkMatch = isExtensionsAllowed ? matchRe(stream, /^(!?)\[\[(.*?)\]\]/u, false) : null;
    // The fork: the next word is the URL, and a title may follow it, on this line or the next.
    matchRe(stream, /^[^\s]+/u);
    if (stream.peek() === undefined) {
      state.linkTitle = true;
    } else {
      matchRe(stream, /^(?:\s+(?:"(?:[^"\\]|\\.)+"|'(?:[^'\\]|\\.)+'|\((?:[^)\\]|\\.)+\)))?/u);
    }
    const type = `${TOKEN_TYPES.linkHref} url`;
    /*
     * Obsidian: a mark that starts the URL cuts its token to the mark, and the rest is inline text. Whether a title may
     * follow on the next line stays as the whole word's read left it.
     */
    if (urlLength > 0) {
      stream.pos = start + urlLength;
      return `${type} url`;
    }
    if (internalLinkMatch) {
      const isEmbed = internalLinkMatch[1] === '!';
      stream.pos = start + (isEmbed ? 3 : 2);
      state.internalLink = { embed: isEmbed, hasAlias: ensureNonNullable(internalLinkMatch[2], 'the internal link').includes('|'), part: 'target' };
      state.f = internalLink;
      state.inline = internalLink;
      return `${type} formatting-link formatting-link-start${isEmbed ? ' formatting-embed' : ''}`;
    }
    const end = stream.pos;
    stream.pos = start;
    const comment = takeDefinitionCommentMark(stream, state);
    if (comment !== null) {
      return `${type} ${comment}`;
    }
    stream.pos = end;
    return type;
  }

  function footnoteUrl(stream: Stream, state: MarkdownState): null | string {
    if (stream.eatSpace()) {
      return null;
    }
    // Obsidian: math right after the `]:` leaves the next word to be read here, after its spaces, which wear no class.
    const math = isEditor && state.extensionsAllowed && stream.peek() === '$' ? editor.inlineHook(stream, state) : null;
    if (math !== null) {
      return math;
    }
    state.f = inlineNormal;
    state.inline = inlineNormal;
    // Obsidian: only a URL is marked after a definition's `]:`; anything else is plain text. A title may follow the URL.
    if (matchRe(stream, URL_RE)) {
      state.f = footnoteUrlTitle;
      return 'url hmd-footnote-url';
    }
    return inlineNormal(stream, state);
  }

  function footnoteUrlTitle(stream: Stream, state: MarkdownState): null | string {
    if (stream.eatSpace()) {
      return null;
    }
    state.f = inlineNormal;
    return matchRe(stream, /^(["']).*?\1/u) || matchRe(stream, /^\([^)]*?\)/u) ? 'hmd-footnote-url-title' : inlineNormal(stream, state);
  }

  return {
    blankLine,
    blockNormal,
    copyState: copyMarkdownState,
    footnoteLabelLink,
    footnoteUrl,
    footnoteUrlTitle,
    getType,
    htmlBlock,
    inlineNormal,
    internalLink,
    linkDefinitionInside,
    linkDefinitionUrl,
    startState(): MarkdownState {
      return {
        block: blockNormal,
        code: 0,
        comment: false,
        em: false,
        extensionsAllowed: true,
        f: blockNormal,
        fencedEndRE: null,
        fenceIndent: 0,
        fenceInList: false,
        formatting: false,
        hashtag: false,
        header: 0,
        highlight: false,
        highlightColor: '',
        hr: false,
        htmlState: null,
        indentation: 0,
        indentationDiff: null,
        indentedCode: false,
        inline: inlineNormal,
        internalLink: null,
        isFormattingEndMarked: false,
        lineStartQuote: 0,
        linkHref: false,
        linkText: false,
        linkTitle: false,
        list: false,
        listStack: [],
        localMode: null,
        localState: null,
        mdInside: false,
        prevLine: { stream: null },
        quote: 0,
        quoteFence: 0,
        quoteOpen: false,
        setext: 0,
        strikethrough: false,
        strong: false,
        taskList: false,
        text: handleText,
        thisLine: { stream: null },
        trailingSpace: 0,
        trailingSpaceNewLine: false
      };
    },
    token(stream: Stream, state: MarkdownState): null | string {
      state.formatting = false;

      if (stream !== state.thisLine.stream) {
        state.header = 0;
        state.hr = false;

        if (matchRe(stream, /^\s*$/u)) {
          blankLine(state);
          return null;
        }

        state.prevLine = state.thisLine;
        state.thisLine = { stream };
        state.lineStartQuote = state.quote;

        state.taskList = false;
        // The fork: link text and an unfinished image do not run past the end of their line.
        state.linkText = false;
        state.image = false;
        state.imageMarker = false;
        state.imageAltText = false;

        state.trailingSpace = 0;
        state.trailingSpaceNewLine = false;

        if (!state.localState && state.block !== local) {
          state.f = state.block;
          if (state.f !== htmlBlock) {
            const indentation = ensureNonNullable(matchRe(stream, /^\s*/u), 'the indentation of the line')[0].replaceAll('\t', () => EXPANDED_TAB).length;
            state.indentation = indentation;
            state.indentationDiff = null;
            if (indentation > 0) {
              return null;
            }
          }
        }
      }
      return state.f(stream, state);
    }
  };
}

/**
 * Matches a pattern at the cursor.
 *
 * @param stream - The cursor.
 * @param pattern - The pattern, anchored with `^`.
 * @param shouldConsume - Whether to advance past the match.
 * @returns The match, or `null`.
 */
export function matchRe(stream: CodeMirrorStringStream, pattern: RegExp, shouldConsume = true): null | RegExpMatchArray {
  const match = stream.match(pattern, shouldConsume);
  return match && typeof match === 'object' ? match : null;
}

function isLineEmpty(line: null | Stream): boolean {
  return !line || !/\S/u.test(line.string);
}

/* eslint-enable complexity, no-magic-numbers, prefer-named-capture-group, unicorn/consistent-function-scoping, unicorn/name-replacements, unicorn/prefer-simple-condition-first -- The port ends here. */
