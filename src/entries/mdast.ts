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
 * - {@link editMarkdown} changes a note through its tree and keeps every byte outside the changed nodes,
 *   {@link collectMarkdownEdits} gives those changes as text edits, and {@link applyTextEdits} applies them.
 * - {@link parseLossless} gives the same tree with every byte of the note kept in `node.data.lossless`, and
 *   {@link stringifyLossless} writes it back byte for byte. {@link readLosslessMarks} and {@link writeLosslessMarks} read
 *   and write the marks kept in that tree by name, such as a list item's bullet or a code block's fence.
 * - {@link createMicromarkObsidianMarkdown} takes a preset with any of its flags overridden, and
 *   {@link micromarkQuirksHtml} renders micromark's events with Obsidian's quirks.
 */

export type {
  CollectMarkdownEditsOptions,
  EditMarkdownOptions,
  MarkdownEditor,
  MarkdownEditorContent,
  MarkdownTransform,
  TextEdit
} from '../syntax/unified/edit.ts';

export {
  applyTextEdits,
  collectMarkdownEdits,
  editMarkdown
} from '../syntax/unified/edit.ts';

export type {
  LosslessAtxHeadingMarks,
  LosslessBullet,
  LosslessBulletMarks,
  LosslessEmphasisMarker,
  LosslessEmphasisMarks,
  LosslessFenceCharacter,
  LosslessFenceMarks,
  LosslessMarks,
  LosslessOrderedDelimiter,
  LosslessOrderedMarks,
  LosslessSetextHeadingMarks
} from '../syntax/unified/lossless-marks.ts';

export {
  readLosslessMarks,
  writeLosslessMarks
} from '../syntax/unified/lossless-marks.ts';

export type {
  LosslessRange,
  LosslessTrivia,
  LosslessTriviaField,
  LosslessTriviaRanges,
  ParseLosslessOptions
} from '../syntax/unified/lossless.ts';

export {
  addLosslessTrivia,
  parseLossless,
  stringifyLossless
} from '../syntax/unified/lossless.ts';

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
