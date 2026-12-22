/**
 * @file
 *
 * The Obsidian syntax as an `mdast-util-to-markdown` extension: the nodes `mdast.ts` gives, written back as markdown,
 * so a tree from `parseMdast` can be changed and serialized again, by {@link stringifyMdast} or by
 * `remark-stringify` with {@link remarkObsidianStringify}.
 *
 * The handlers and escapes are adapted from the to-markdown handlers of `@quartz-community/remark-obsidian` (MIT),
 * reshaped for the nodes and fields of `mdast.ts`.
 */

import type {
  FootnoteDefinition,
  FootnoteReference,
  ListItem,
  Nodes,
  Parents,
  ThematicBreak,
  Yaml
} from 'mdast';
import type {
  Info,
  State,
  Options as ToMarkdownExtension,
  Unsafe
} from 'mdast-util-to-markdown';

import { gfmAutolinkLiteralToMarkdown } from 'mdast-util-gfm-autolink-literal';
import { gfmStrikethroughToMarkdown } from 'mdast-util-gfm-strikethrough';
import { gfmTableToMarkdown } from 'mdast-util-gfm-table';
import {
  defaultHandlers,
  toMarkdown
} from 'mdast-util-to-markdown';

import type {
  BlockId,
  Callout,
  Embed,
  Highlight,
  InlineFootnote,
  InlineMath,
  InternalLink,
  MathBlock,
  ObsidianComment,
  ObsidianCommentBlock,
  Tag
} from './mdast.ts';

/* eslint-disable typescript-dev-toolkit/readonly-interface-members -- Every package that declares a key of this map must give it the same modifiers, and the micromark and mdast packages use none. */
declare module 'mdast-util-to-markdown' {
  interface ConstructNameMap {
    /**
     * A footnote definition, `[^label]: content`.
     */
    footnoteDefinition: 'footnoteDefinition';

    /**
     * The content of a highlight, `==text==`.
     */
    highlight: 'highlight';

    /**
     * The content of an inline footnote, `^[text]`.
     */
    inlineFootnote: 'inlineFootnote';
  }
}
/* eslint-enable typescript-dev-toolkit/readonly-interface-members -- Only the augmentation above shares its keys with other packages. */

/**
 * The processor `remark-stringify` reads its extensions from: the `data()` of a `unified` processor.
 */
export interface RemarkStringifyProcessor {
  /**
   * Gives the processor's data, where `remark-stringify` finds `toMarkdownExtensions`.
   */
  readonly data: () => RemarkStringifyProcessorData;
}

/**
 * The part of a `unified` processor's data that `remark-stringify` reads.
 */
export interface RemarkStringifyProcessorData {
  /**
   * The `mdast-util-to-markdown` extensions `remark-stringify` writes with.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- A plugin adds its extensions to the processor's own list, as remark-gfm does.
  toMarkdownExtensions?: ToMarkdownExtension[] | undefined;
}

/**
 * The options of {@link stringifyMdast}: those of `mdast-util-to-markdown`, without its extensions, which
 * {@link mdastObsidianMarkdownToMarkdown} gives.
 */
export type StringifyMdastOptions = Pick<ToMarkdownExtension, Exclude<keyof ToMarkdownExtension, 'extensions'>>;

/*
 * Text that would read as Obsidian syntax is escaped, so it stays text when the markdown is read again:
 *
 * - `==` would open a highlight, and `%%` a comment.
 * - `$` would open math.
 * - `#` before a character that is no whitespace would be a tag where a tag may start: at a line start, after
 *   whitespace or after ASCII punctuation. After a letter or digit, as in `page#section` or `C#`, it is left alone.
 * - `^` before a word character would end a paragraph as a block id, and before `[` would open an inline footnote.
 * - `]` would close an inline footnote.
 * - `:` right after a footnote reference would make the reference, at a line start, a footnote definition.
 */
const OBSIDIAN_UNSAFE: Unsafe[] = [
  { after: '=', character: '=', inConstruct: 'phrasing' },
  { after: '%', character: '%', inConstruct: 'phrasing' },
  { character: '$', inConstruct: 'phrasing' },
  { after: String.raw`[^\s]`, before: String.raw`[\s!-/:-@\[-${'`'}{-~]`, character: '#', inConstruct: 'phrasing' },
  { after: String.raw`[^\s]`, atBreak: true, character: '#', inConstruct: 'phrasing' },
  { after: String.raw`[\w\[-]`, character: '^', inConstruct: 'phrasing' },
  { character: ']', inConstruct: 'inlineFootnote' },
  { before: String.raw`\]`, character: ':', inConstruct: 'phrasing' }
];

// Obsidian's own markers, as its editor writes a new list or rule: `-` bullets and rules, one space after a list marker.
export const DEFAULT_STRINGIFY_OPTIONS: StringifyMdastOptions = {
  bullet: '-',
  listItemIndent: 'one',
  rule: '-'
};

// The width of a quote's `> `, and a footnote definition's indent.
const QUOTE_PREFIX_WIDTH = 2;
const FOOTNOTE_INDENT_WIDTH = 4;
const FOOTNOTE_INDENT = ' '.repeat(FOOTNOTE_INDENT_WIDTH);

// The containers whose children are blocks, where a comment block stands on lines of its own.
const FLOW_PARENTS: ReadonlySet<string> = new Set(['blockquote', 'callout', 'footnoteDefinition', 'listItem', 'root']);

/**
 * The Obsidian syntax as an `mdast-util-to-markdown` extension, for the nodes of `mdastObsidianSyntax`.
 */
export const mdastObsidianSyntaxToMarkdown: ToMarkdownExtension = {
  handlers: {
    blockId: function blockId(node: BlockId): string {
      return `^${node.value}`;
    },
    callout,
    embed: function embed(node: Embed, _parent: Parents | undefined, state: State): string {
      return `!${internalLinkText(node, state)}`;
    },
    footnoteDefinition,
    footnoteReference: function footnoteReference(node: FootnoteReference): string {
      return `[^${node.label ?? node.identifier}]`;
    },
    highlight,
    inlineFootnote,
    inlineMath,
    internalLink: function internalLink(node: InternalLink, _parent: Parents | undefined, state: State): string {
      return internalLinkText(node, state);
    },
    listItem,
    math: function math(node: MathBlock): string {
      return `$$\n${node.value}\n$$`;
    },
    obsidianComment: function obsidianComment(node: ObsidianComment): string {
      return `%%${node.value}%%`;
    },
    obsidianCommentBlock: function obsidianCommentBlock(node: ObsidianCommentBlock, parent: Parents | undefined): string {
      return parent === undefined || FLOW_PARENTS.has(parent.type) ? `%%\n${node.value}\n%%` : `%%${node.value}%%`;
    },
    tag: function tag(node: Tag): string {
      return `#${node.name}`;
    },
    thematicBreak,
    yaml: function yaml(node: Yaml): string {
      return `---\n${node.value}\n---`;
    }
  },
  unsafe: OBSIDIAN_UNSAFE
};

/**
 * The Obsidian syntax with the GFM extensions Obsidian supports: tables, strikethrough and bare URLs, as
 * `mdast-util-to-markdown` extensions. The counterpart of `mdastObsidianMarkdown`.
 */
export const mdastObsidianMarkdownToMarkdown: readonly ToMarkdownExtension[] = [
  gfmTableToMarkdown(),
  gfmStrikethroughToMarkdown(),
  gfmAutolinkLiteralToMarkdown(),
  mdastObsidianSyntaxToMarkdown
];

/**
 * A `unified` plugin that teaches `remark-stringify` the Obsidian syntax, as `remark-gfm` teaches it GFM: use it as
 * `unified().use(remarkStringify).use(remarkObsidianStringify)`.
 *
 * @param this - The processor.
 */
export function remarkObsidianStringify(this: RemarkStringifyProcessor): void {
  const data = this.data();
  data.toMarkdownExtensions ??= [];
  data.toMarkdownExtensions.push(...mdastObsidianMarkdownToMarkdown);
}

/**
 * Writes an mdast tree with the Obsidian syntax, such as one `parseMdast` gives, as markdown.
 *
 * @param tree - The tree.
 * @param options - The options of `mdast-util-to-markdown`, such as the bullet or the emphasis marker.
 * @returns The markdown.
 */
export function stringifyMdast(tree: Nodes, options?: StringifyMdastOptions): string {
  return toMarkdown(tree, { ...DEFAULT_STRINGIFY_OPTIONS, ...options, extensions: [...mdastObsidianMarkdownToMarkdown] });
}

/*
 * A callout is a quote whose first line is the marker, `[!type]`, its fold sign and its title; its content follows on
 * the lines after it.
 */
function callout(node: Callout, _parent: Parents | undefined, state: State, info: Info): string {
  const exit = state.enter('blockquote');
  const tracker = state.createTracker(info);
  tracker.move('> ');
  tracker.shift(QUOTE_PREFIX_WIDTH);
  const exitPhrasing = state.enter('phrasing');
  const title = state.containerPhrasing({ children: node.title, type: 'paragraph' }, { ...info, ...tracker.current() });
  exitPhrasing();
  const head = `[!${node.calloutType}]${node.fold ?? ''}${title === '' ? '' : ` ${title}`}`;
  const content = node.children.length > 0 ? state.containerFlow({ children: node.children, type: 'root' }, tracker.current()) : '';
  const value = state.indentLines(content === '' ? head : `${head}\n${content}`, quotePrefix);
  exit();
  return value;
}

// A footnote definition's content goes after its label, and its later lines are indented by four spaces.
function footnoteDefinition(node: FootnoteDefinition, _parent: Parents | undefined, state: State, info: Info): string {
  const tracker = state.createTracker(info);
  let value = tracker.move('[^');
  const exit = state.enter('footnoteDefinition');
  value += tracker.move(node.label ?? node.identifier);
  value += tracker.move(']:');
  if (node.children.length > 0) {
    tracker.shift(FOOTNOTE_INDENT.length);
    const content = state.containerFlow({ children: node.children, type: 'root' }, tracker.current());
    value += tracker.move(` ${state.indentLines(content, footnoteIndent)}`);
  }
  exit();
  return value;
}

function footnoteIndent(line: string, index: number, isBlank: boolean): string {
  return index === 0 || isBlank ? line : `${FOOTNOTE_INDENT}${line}`;
}

function highlight(node: Highlight, _parent: Parents | undefined, state: State, info: Info): string {
  const exit = state.enter('highlight');
  const content = state.containerPhrasing(node, { ...info, after: '==', before: '==' });
  exit();
  return `==${content}==`;
}

function inlineFootnote(node: InlineFootnote, _parent: Parents | undefined, state: State, info: Info): string {
  const tracker = state.createTracker(info);
  const exit = state.enter('inlineFootnote');
  let value = tracker.move('^[');
  value += tracker.move(state.containerPhrasing(node, { ...tracker.current(), after: ']', before: value }));
  value += tracker.move(']');
  exit();
  return value;
}

/*
 * `$tex$`, unless the TeX is empty, opens or ends with whitespace, or holds a `$`, which a single `$` cannot hold:
 * then `$$tex$$`. The tree does not say which of the two the source used.
 */
function inlineMath(node: InlineMath): string {
  const delimiter = node.value === '' || /^\s|\s$|\$/u.test(node.value) ? '$$' : '$';
  return `${delimiter}${node.value}${delimiter}`;
}

// `[[path#subpath|alias]]`; in a table cell, the `|` before the alias is escaped, as Obsidian writes it there.
function internalLinkText(node: Embed | InternalLink, state: State): string {
  const alias = node.alias === null ? '' : `|${node.alias}`;
  const text = `[[${node.path}${node.subpath ?? ''}${alias}]]`;
  return state.stack.includes('tableCell') ? text.replaceAll('|', String.raw`\|`) : text;
}

// A task item writes its marker, `[x]` or any other character, right after the bullet.
function listItem(node: ListItem, parent: Parents | undefined, state: State, info: Info): string {
  const task = typeof node.task === 'string' ? node.task : null;
  if (task === null) {
    return defaultHandlers.listItem(node, parent, state, info);
  }
  const checkbox = `[${task}] `;
  const tracker = state.createTracker(info);
  tracker.move(checkbox);
  /*
   * The default handler numbers an ordered item by its index in its parent, so the item itself is written, without
   * the fields that would make the handler write a `[x]` of its own.
   */
  const { checked } = node;
  node.checked = null;
  node.task = null;
  let value: string;
  try {
    value = defaultHandlers.listItem(node, parent, state, { ...info, ...tracker.current() });
  } finally {
    node.checked = checked;
    node.task = task;
  }
  return node.children.length === 0
    ? `${value.trimEnd()} ${checkbox.trimEnd()}`
    : value.replace(/^(?:[*+-]|\d+[.)])(?:[\r\n]| {1,4})/u, (marker) => `${marker.replace(/[\r\n]$/u, ' ')}${checkbox}`);
}

function quotePrefix(line: string, _index: number, isBlank: boolean): string {
  return `>${isBlank ? '' : ' '}${line}`;
}

// A `---` rule that opens the document would open front matter, so that one is written `***`.
function thematicBreak(node: ThematicBreak, parent: Parents | undefined, state: State): string {
  const value = defaultHandlers.thematicBreak(node, parent, state);
  return parent?.type === 'root' && parent.children.indexOf(node) === 0 && value.startsWith('-') ? value.replaceAll('-', '*') : value;
}
