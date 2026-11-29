/**
 * @file
 *
 * The micromark and mdast entry point (`@mnaoumov/obsidian-markdown-parser/mdast`): the Obsidian syntax as micromark and
 * `mdast-util-from-markdown` extensions.
 *
 * - {@link parseMdast} gives the mdast tree with the Obsidian syntax, and {@link micromarkObsidianMarkdown} and
 *   {@link mdastObsidianMarkdown} are that syntax as micromark and `mdast-util-from-markdown` extensions.
 * - {@link stringifyMdast} writes such a tree back as markdown, and {@link mdastObsidianMarkdownToMarkdown} and
 *   {@link remarkObsidianStringify} are that writer as `mdast-util-to-markdown` extensions and a `remark-stringify`
 *   plugin.
 * - {@link createMicromarkObsidianMarkdown} takes a preset with any of its flags overridden, and
 *   {@link micromarkQuirksHtml} renders micromark's events with Obsidian's quirks.
 */

export type {
  BlockId,
  Callout,
  Embed,
  Highlight,
  InlineFootnote,
  InlineMath,
  InternalLink,
  InternalLinkFields,
  MathBlock,
  ObsidianComment,
  ObsidianCommentBlock,
  Tag
} from '../syntax/unified/mdast.ts';

export type { ParseMdastOptions } from '../syntax/unified/mdast.ts';

export {
  MDAST_NODE_TYPES,
  mdastObsidianMarkdown,
  mdastObsidianSyntax,
  parseMdast
} from '../syntax/unified/mdast.ts';

export {
  micromarkObsidianTable,
  micromarkQuirksHtml
} from '../syntax/unified/micromark-quirks.ts';

export type { CreateMicromarkObsidianMarkdownOptions } from '../syntax/unified/micromark.ts';

export {
  createMicromarkObsidianMarkdown,
  createMicromarkObsidianSyntax,
  micromarkObsidianMarkdown,
  micromarkObsidianSyntax,
  ObsidianToken
} from '../syntax/unified/micromark.ts';

export type {
  RemarkStringifyProcessor,
  StringifyMdastOptions
} from '../syntax/unified/to-markdown.ts';

export {
  mdastObsidianMarkdownToMarkdown,
  mdastObsidianSyntaxToMarkdown,
  remarkObsidianStringify,
  stringifyMdast
} from '../syntax/unified/to-markdown.ts';
