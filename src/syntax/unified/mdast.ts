/**
 * @file
 *
 * The Obsidian syntax as an `mdast-util-from-markdown` extension: the tokens of `micromark.ts` as mdast nodes.
 *
 * Where mdast already has a node for a construct, the extension gives that node: `footnoteReference` and
 * `footnoteDefinition` as in GFM, `yaml` as in `mdast-util-frontmatter`, and `inlineMath` and `math` as in
 * `mdast-util-math`. Every other construct gets a node of its own, and a task marker becomes fields of its list item.
 * {@link MDAST_NODE_TYPES} maps each node of {@link ObsidianNode} to its mdast node or field.
 */

import type {
  BlockContent,
  DefinitionContent,
  Literal,
  Node,
  Nodes,
  Parent,
  PhrasingContent,
  Root,
  Yaml
} from 'mdast';
import type {
  CompileContext,
  Extension as FromMarkdownExtension,
  Handle
} from 'mdast-util-from-markdown';
import type {
  Math,
  InlineMath as MdastInlineMath
} from 'mdast-util-math';
import type { Token } from 'micromark-util-types';

import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmAutolinkLiteralFromMarkdown } from 'mdast-util-gfm-autolink-literal';
import { gfmStrikethroughFromMarkdown } from 'mdast-util-gfm-strikethrough';
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table';
import { normalizeIdentifier } from 'micromark-util-normalize-identifier';

import type { ObsidianSyntaxOptions } from '../options.ts';
import type { ObsidianNodeName } from '../spec.ts';

import { ensureNonNullable } from '../../shared/ensure-non-nullable.ts';
import { hasBlankLineInside } from '../loose-list.ts';
import { resolveObsidianQuirks } from '../options.ts';
import { ObsidianNode } from '../spec.ts';
import { characterReferenceValue } from './micromark-quirks.ts';
import {
  createMicromarkObsidianMarkdown,
  micromarkObsidianMarkdown,
  ObsidianToken
} from './micromark.ts';

/**
 * A block id, `^id` at the end of a block.
 */
export interface BlockId extends Literal {
  /**
   * The node type.
   */
  readonly type: 'blockId';

  /**
   * The id, without its `^`.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The mdast handler fills the block id after consuming its token.
  value: string;
}

/**
 * A callout: a quote that opens with `[!type]`.
 */
export interface Callout extends Parent {
  /**
   * The callout type, between `[!` and `]`, as written.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The mdast handler fills callout fields as it consumes the header tokens.
  calloutType: string;

  /**
   * The content: the lines after the title line.
   */
  readonly children: (BlockContent | DefinitionContent)[];

  /**
   * The fold sign, or `null` without one.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The mdast handler fills callout fields as it consumes the header tokens.
  fold: '-' | '+' | null;

  /**
   * The title: the rest of the marker's line. Empty when the line holds none.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The mdast handler fills callout fields as it consumes the header tokens.
  title: PhrasingContent[];

  /**
   * The node type.
   */
  readonly type: 'callout';
}

/**
 * An embed, `![[target]]`.
 */
export interface Embed extends InternalLinkFields, Node {
  /**
   * The node type.
   */
  readonly type: 'embed';
}

/**
 * A highlight, `==text==`.
 */
export interface Highlight extends Parent {
  /**
   * The highlighted content.
   */
  readonly children: PhrasingContent[];

  /**
   * The node type.
   */
  readonly type: 'highlight';
}

/**
 * An inline footnote, `^[text]`.
 */
export interface InlineFootnote extends Parent {
  /**
   * The footnote's content.
   */
  readonly children: PhrasingContent[];

  /**
   * The node type.
   */
  readonly type: 'inlineFootnote';
}

/**
 * Inline math, `$tex$` or `$$tex$$` inside a paragraph: the `InlineMath` node of `mdast-util-math`.
 */
export type InlineMath = MdastInlineMath;

/**
 * An internal link, `[[target]]`.
 */
export interface InternalLink extends InternalLinkFields, Node {
  /**
   * The node type.
   */
  readonly type: 'internalLink';
}

/**
 * The parts of an internal link or an embed.
 */
export interface InternalLinkFields {
  /**
   * The alias after the `|`, or `null` without one.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The mdast handler fills this link field after consuming its token.
  alias: null | string;

  /**
   * The link path, before any `#`. Empty for a link into the same note.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The mdast handler fills this link field after consuming its token.
  path: string;

  /**
   * The subpath from the `#` on, or `null` without one.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The mdast handler fills this link field after consuming its token.
  subpath: null | string;
}

/**
 * A math block, `$$` lines: the `Math` node of `mdast-util-math`. {@link parseMdast} sets no `meta`, because Obsidian
 * reads the rest of the opening line as math.
 */
export type MathBlock = Math;

/**
 * An inline comment, `%%text%%`.
 */
export interface ObsidianComment extends Literal {
  /**
   * The node type.
   */
  readonly type: 'obsidianComment';
}

/**
 * A comment block, `%%` lines.
 */
export interface ObsidianCommentBlock extends Literal {
  /**
   * The node type.
   */
  readonly type: 'obsidianCommentBlock';
}

/**
 * A tag, `#name`.
 */
export interface Tag extends Node {
  /**
   * The tag name, without its `#`.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The mdast handler fills the tag name after consuming its token.
  name: string;

  /**
   * The node type.
   */
  readonly type: 'tag';
}

// `math` and `inlineMath` are not declared here: the import of `mdast-util-math` brings its own declarations of them.
/* eslint-disable typescript-dev-toolkit/readonly-interface-members -- Every package that declares a key of these maps must give it the same modifiers, and the mdast packages use none. */
declare module 'mdast' {
  interface BlockContentMap {
    callout: Callout;
    obsidianCommentBlock: ObsidianCommentBlock;
  }

  interface ListItem {
    /**
     * The task marker's character, between `[` and `]`, or `null` for an item that is no task.
     */
    task?: null | string | undefined;
  }

  interface PhrasingContentMap {
    blockId: BlockId;
    embed: Embed;
    highlight: Highlight;
    inlineFootnote: InlineFootnote;
    internalLink: InternalLink;
    obsidianComment: ObsidianComment;
    tag: Tag;
  }

  interface RootContentMap {
    blockId: BlockId;
    callout: Callout;
    embed: Embed;
    highlight: Highlight;
    inlineFootnote: InlineFootnote;
    internalLink: InternalLink;
    obsidianComment: ObsidianComment;
    obsidianCommentBlock: ObsidianCommentBlock;
    tag: Tag;
  }
}
/* eslint-enable typescript-dev-toolkit/readonly-interface-members -- Only the augmentation above shares its keys with other packages. */

/**
 * Where each node of the Obsidian syntax goes in mdast: a node type, or a field of a node.
 */
export const MDAST_NODE_TYPES: Readonly<Record<ObsidianNodeName, string>> = {
  [ObsidianNode.BlockId]: 'blockId',
  [ObsidianNode.BlockIdMark]: 'blockId (not kept)',
  [ObsidianNode.Callout]: 'callout',
  [ObsidianNode.CalloutFold]: 'callout.fold',
  [ObsidianNode.CalloutMark]: 'callout (not kept)',
  [ObsidianNode.CalloutTitle]: 'callout.title',
  [ObsidianNode.CalloutType]: 'callout.calloutType',
  [ObsidianNode.Comment]: 'obsidianComment',
  [ObsidianNode.CommentBlock]: 'obsidianCommentBlock',
  [ObsidianNode.CommentMark]: 'obsidianComment, obsidianCommentBlock (not kept)',
  [ObsidianNode.Embed]: 'embed',
  [ObsidianNode.FootnoteDefinition]: 'footnoteDefinition',
  [ObsidianNode.FootnoteLabel]: 'footnoteReference.label, footnoteDefinition.label',
  [ObsidianNode.FootnoteMark]: 'footnoteReference, footnoteDefinition, inlineFootnote (not kept)',
  [ObsidianNode.FootnoteReference]: 'footnoteReference',
  [ObsidianNode.FrontMatter]: 'yaml',
  [ObsidianNode.FrontMatterContent]: 'yaml.value',
  [ObsidianNode.FrontMatterMark]: 'yaml (not kept)',
  [ObsidianNode.Highlight]: 'highlight',
  [ObsidianNode.HighlightMark]: 'highlight (not kept)',
  [ObsidianNode.InlineFootnote]: 'inlineFootnote',
  [ObsidianNode.InlineMath]: 'inlineMath',
  [ObsidianNode.InternalLink]: 'internalLink',
  [ObsidianNode.InternalLinkAlias]: 'internalLink.alias, embed.alias',
  [ObsidianNode.InternalLinkAliasMark]: 'internalLink, embed (not kept)',
  [ObsidianNode.InternalLinkMark]: 'internalLink, embed (not kept)',
  [ObsidianNode.InternalLinkPath]: 'internalLink.path, embed.path',
  [ObsidianNode.InternalLinkSubpath]: 'internalLink.subpath, embed.subpath',
  [ObsidianNode.MathBlock]: 'math',
  [ObsidianNode.MathMark]: 'inlineMath, math (not kept)',
  [ObsidianNode.Tag]: 'tag',
  [ObsidianNode.TagMark]: 'tag (not kept)',
  [ObsidianNode.TagName]: 'tag.name',
  [ObsidianNode.Task]: 'listItem.task, listItem.checked',
  [ObsidianNode.TaskMarker]: 'listItem.task'
};

// Where the marker of each callout starts, so its title paragraph can be told from the paragraphs after it.
const calloutMarkStarts = new WeakMap<Callout, number>();

// The node `this.buffer()` pushes to collect a callout's title.
interface Fragment extends Parent {
  readonly type: 'fragment';
}

// A node on the stack of nodes being built, which also holds the fragments of buffered text.
type StackNode = CompileContext['stack'][number];

interface WithType<Type> {
  readonly type: Type;
}

/**
 * The Obsidian syntax as an `mdast-util-from-markdown` extension, for the tokens of `micromarkObsidianSyntax`.
 */
export const mdastObsidianSyntax: FromMarkdownExtension = {
  canContainEols: ['highlight'],
  enter: {
    [ObsidianNode.BlockId]: enterNode(() => ({ type: 'blockId', value: '' })),
    [ObsidianNode.Callout]: enterNode(() => ({ calloutType: '', children: [], fold: null, title: [], type: 'callout' })),
    [ObsidianNode.CalloutTitle]: function enterCalloutTitle(this: CompileContext): undefined {
      this.buffer();
    },
    [ObsidianNode.Comment]: enterNode(() => ({ type: 'obsidianComment', value: '' })),
    [ObsidianNode.CommentBlock]: enterNode(() => ({ type: 'obsidianCommentBlock', value: '' })),
    [ObsidianNode.Embed]: enterNode(() => ({ alias: null, path: '', subpath: null, type: 'embed' })),
    [ObsidianNode.FootnoteDefinition]: enterNode(() => ({ children: [], identifier: '', label: '', type: 'footnoteDefinition' })),
    [ObsidianNode.FootnoteReference]: enterNode(() => ({ identifier: '', label: '', type: 'footnoteReference' })),
    [ObsidianNode.FrontMatter]: enterNode(() => ({ type: 'yaml', value: '' })),
    [ObsidianNode.Highlight]: enterNode(() => ({ children: [], type: 'highlight' })),
    [ObsidianNode.InlineFootnote]: enterNode(() => ({ children: [], type: 'inlineFootnote' })),
    [ObsidianNode.InlineMath]: enterNode(() => ({ type: 'inlineMath', value: '' })),
    [ObsidianNode.InternalLink]: enterNode(() => ({ alias: null, path: '', subpath: null, type: 'internalLink' })),
    [ObsidianNode.MathBlock]: enterNode(() => ({ type: 'math', value: '' })),
    [ObsidianNode.Tag]: enterNode(() => ({ name: '', type: 'tag' }))
  },
  exit: {
    [ObsidianNode.BlockId]: function exitBlockId(this: CompileContext, token: Token): undefined {
      withNode(this, 'blockId', (node) => {
        node.value = this.sliceSerialize(token).slice(1);
      });
      this.exit(token);
    },
    [ObsidianNode.Callout]: function exitCallout(this: CompileContext, token: Token): undefined {
      withNode(this, 'callout', (node) => {
        splitTitleParagraph(node);
      });
      this.exit(token);
    },
    [ObsidianNode.CalloutFold]: function exitCalloutFold(this: CompileContext, token: Token): undefined {
      withNode(this, 'callout', (node) => {
        node.fold = this.sliceSerialize(token) === '+' ? '+' : '-';
      });
    },
    [ObsidianNode.CalloutMark]: function exitCalloutMark(this: CompileContext, token: Token): undefined {
      withNode(this, 'callout', (node) => {
        calloutMarkStarts.set(node, token.start.offset);
      });
    },
    [ObsidianNode.CalloutTitle]: function exitCalloutTitle(this: CompileContext): undefined {
      const fragment = this.stack.pop() as Fragment;
      withNode(this, 'callout', (node) => {
        node.title = fragment.children as PhrasingContent[];
      });
    },
    [ObsidianNode.CalloutType]: function exitCalloutType(this: CompileContext, token: Token): undefined {
      withNode(this, 'callout', (node) => {
        node.calloutType = this.sliceSerialize(token);
      });
    },
    [ObsidianNode.Comment]: exitNode,
    [ObsidianNode.CommentBlock]: exitBlock,
    [ObsidianNode.Embed]: exitNode,
    [ObsidianNode.FootnoteDefinition]: exitNode,
    [ObsidianNode.FootnoteLabel]: function exitFootnoteLabel(this: CompileContext, token: Token): undefined {
      const node = nodeBeingBuilt(this, ofType('footnoteReference', 'footnoteDefinition'), 'the footnote of a label');
      const label = this.sliceSerialize(token);
      node.label = label;
      node.identifier = normalizeIdentifier(label).toLowerCase();
    },
    [ObsidianNode.FootnoteReference]: exitNode,
    [ObsidianNode.FrontMatter]: exitNode,
    [ObsidianNode.FrontMatterContent]: function exitFrontMatterContent(this: CompileContext, token: Token): undefined {
      withNode(this, 'yaml', (node: Yaml) => {
        node.value = this.sliceSerialize(token);
      });
    },
    [ObsidianNode.Highlight]: exitNode,
    [ObsidianNode.InlineFootnote]: exitNode,
    [ObsidianNode.InlineMath]: exitNode,
    [ObsidianNode.InternalLink]: exitNode,
    [ObsidianNode.InternalLinkAlias]: linkPart('alias'),
    [ObsidianNode.InternalLinkPath]: linkPart('path'),
    [ObsidianNode.InternalLinkSubpath]: linkPart('subpath'),
    [ObsidianNode.MathBlock]: exitBlock,
    [ObsidianNode.Tag]: exitNode,
    [ObsidianNode.TagName]: function exitTagName(this: CompileContext, token: Token): undefined {
      withNode(this, 'tag', (node) => {
        node.name = this.sliceSerialize(token);
      });
    },
    [ObsidianNode.TaskMarker]: function exitTaskMarker(this: CompileContext, token: Token): undefined {
      const listItem = nodeBeingBuilt(this, ofType('listItem'), 'the list item of a task');
      const marker = this.sliceSerialize(token).slice(1, -1);
      listItem.task = marker;
      listItem.checked = marker !== ' ';
    },
    [ObsidianToken.Content]: function exitContent(this: CompileContext, token: Token): undefined {
      nodeBeingBuilt(this, isLiteral, 'the node of a content').value = this.sliceSerialize(token);
    }
  }
};

/**
 * The Obsidian syntax with the GFM extensions Obsidian supports: tables, strikethrough and bare URLs.
 */
export const mdastObsidianMarkdown: readonly FromMarkdownExtension[] = [
  gfmTableFromMarkdown(),
  gfmStrikethroughFromMarkdown(),
  gfmAutolinkLiteralFromMarkdown(),
  mdastObsidianSyntax
];

/**
 * The options of {@link parseMdast}: the syntax to read, and the quirks to apply.
 */
export type ParseMdastOptions = ObsidianSyntaxOptions;

/**
 * Parses a markdown document into an mdast tree with the Obsidian syntax, or with the syntax and the quirks the options
 * ask for.
 *
 * With the `looseList: 'blank-line-anywhere'` quirk, a list item is `spread` when a blank line inside it is followed by
 * more of it, as in Obsidian's tree, so a list renders loose when any of its items is.
 *
 * @param markdown - The document to parse.
 * @param options - The syntax to read, and the quirks to apply.
 * @returns The document's mdast tree.
 */
export function parseMdast(markdown: string, options?: ParseMdastOptions): Root {
  const extensions = options === undefined ? [...micromarkObsidianMarkdown] : createMicromarkObsidianMarkdown(options);
  const root = fromMarkdown(markdown, { extensions, mdastExtensions: [...mdastObsidianMarkdown, mdastQuirks] });
  if (options !== undefined && resolveObsidianQuirks(options).looseList === 'blank-line-anywhere') {
    spreadListItems(root, markdown, 0);
  }
  return root;
}

declare module 'mdast-util-from-markdown' {
  interface CompileData {
    /**
     * Whether the compiler is inside a table the `gfmTable` quirk read.
     */
    // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The compiler switches its active table context when entering and leaving tables.
    obsidianTable?: boolean | undefined;
  }
}

// The escapes `mdast-util-gfm-table` takes off in a table's code spans.
const TABLE_ESCAPE_RE = /\\\|/gu;

/*
 * An autolink the `autolink` quirk read shows the text and links to the address its target token carries. A character
 * reference the `characterReference` quirk read stands for the text its token carries. Any other is decoded as
 * `mdast-util-from-markdown` decodes it.
 */
const mdastQuirks: FromMarkdownExtension = {
  enter: {
    obsidianAutolinkTarget(this: CompileContext, token: Token): undefined {
      const link = nodeBeingBuilt(this, ofType('link'), 'the link of an autolink');
      const target = ensureNonNullable(token._obsidianAutolink, 'the target of an autolink');
      link.url = target.url;
      this.enter({ type: 'text', value: target.text }, token);
    },
    obsidianTable(this: CompileContext): undefined {
      this.data.obsidianTable = true;
    }
  },
  exit: {
    characterReferenceValue(this: CompileContext, token: Token): undefined {
      const type = this.data.characterReferenceType;
      this.data.characterReferenceType = undefined;
      nodeBeingBuilt(this, isLiteral, 'the text of a character reference').value += characterReferenceValue(this.sliceSerialize(token), type, token);
    },
    // `mdast-util-gfm-table`'s own handler, except in an Obsidian table, whose code spans keep their escapes.
    codeText(this: CompileContext, token: Token): undefined {
      let value = this.resume();
      if (this.data.inTable === true && this.data.obsidianTable !== true) {
        value = value.replaceAll(TABLE_ESCAPE_RE, '|');
      }
      nodeBeingBuilt(this, ofType('inlineCode'), 'the code span').value = value;
      this.exit(token);
    },
    obsidianAutolinkTarget(this: CompileContext, token: Token): undefined {
      this.exit(token);
    },
    obsidianTable(this: CompileContext): undefined {
      this.data.obsidianTable = undefined;
    }
  }
};

function enterNode(create: () => Nodes): Handle {
  return function enter(this: CompileContext, token: Token): undefined {
    this.enter(create(), token);
  };
}

// A block's value is its text between the delimiters, without the line endings after the opener and before the closer.
function exitBlock(this: CompileContext, token: Token): undefined {
  const node = nodeBeingBuilt(this, isLiteral, 'the node of a block');
  node.value = node.value.replace(/^(?:\r\n|\r|\n)/u, '').replace(/(?:\r\n|\r|\n)$/u, '');
  this.exit(token);
}

function exitNode(this: CompileContext, token: Token): undefined {
  this.exit(token);
}

function isLiteral(node: StackNode): node is Extract<Nodes, Literal> {
  return 'value' in node;
}

function linkPart(field: keyof InternalLinkFields): Handle {
  return function exitLinkPart(this: CompileContext, token: Token): undefined {
    nodeBeingBuilt(this, ofType('internalLink', 'embed'), 'the link of a link part')[field] = this.sliceSerialize(token);
  };
}

/*
 * The callout's first paragraph opens with the marker and the title, which the title holds already. What follows the
 * title line in that paragraph is the content's first paragraph; an empty one is dropped.
 */
// The innermost node being built that `isWanted` accepts, which the handler's token is inside of by construction.
function nodeBeingBuilt<Wanted extends Nodes>(context: CompileContext, isWanted: (node: StackNode) => node is Wanted, what: string): Wanted {
  return ensureNonNullable(context.stack.findLast(isWanted), what);
}

// A guard for the nodes of the given types.
function ofType<Type extends Nodes['type']>(...types: readonly Type[]): (node: StackNode) => node is Extract<Nodes, WithType<Type>> {
  return (node): node is Extract<Nodes, WithType<Type>> => (types as readonly string[]).includes(node.type);
}

function splitTitleParagraph(callout: Callout): void {
  const [first] = callout.children;
  const markStart = calloutMarkStarts.get(callout);
  if (markStart === undefined || first?.type !== 'paragraph' || first.position?.start.offset !== markStart) {
    return;
  }
  const [firstChild] = first.children;
  if (!firstChild) {
    callout.children.shift();
    return;
  }
  first.position.start = { ...ensureNonNullable(firstChild.position, 'the position of a node').start };
}

// Marks every list item that a blank line inside, followed by more of it, makes loose by Obsidian's rule.
function spreadListItems(parent: Nodes, markdown: string, quoteDepth: number): void {
  if (!('children' in parent)) {
    return;
  }
  const depth = parent.type === 'blockquote' || parent.type === 'callout' ? quoteDepth + 1 : quoteDepth;
  for (const child of parent.children) {
    if (child.type === 'listItem' && child.position && hasBlankLineInside(markdown.slice(child.position.start.offset, child.position.end.offset), depth)) {
      child.spread = true;
    }
    spreadListItems(child, markdown, depth);
  }
}

function withNode<Type extends Nodes['type']>(context: CompileContext, type: Type, update: (node: Extract<Nodes, WithType<Type>>) => void): void {
  const node = ensureNonNullable(context.stack.findLast((candidate) => candidate.type === type), `the ${type} node being built`);
  update(node as Extract<Nodes, WithType<Type>>);
}
