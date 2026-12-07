/**
 * @file
 *
 * Source-preserving edits of a note through its mdast tree. A callback looks at the tree and names the changes; each
 * becomes a text edit on a node's source range, so every byte outside those ranges stays as written. A node that is
 * written again keeps the source of the parts of it that did not change.
 */

import type {
  List,
  Nodes,
  Parents,
  PhrasingContent,
  Root,
  RootContent
} from 'mdast';
import type {
  ConstructName,
  Handle,
  Info,
  State,
  Options as ToMarkdownExtension
} from 'mdast-util-to-markdown';

import {
  defaultHandlers,
  toMarkdown
} from 'mdast-util-to-markdown';

import type {
  LosslessRange,
  LosslessTriviaField
} from './lossless.ts';
import type {
  BlockId,
  ParseMdastOptions
} from './mdast.ts';
import type { StringifyMdastOptions } from './to-markdown.ts';

import { ensureNonNullable } from '../../shared/ensure-non-nullable.ts';
import { addLosslessTrivia } from './lossless.ts';
import { parseMdast } from './mdast.ts';
import {
  DEFAULT_STRINGIFY_OPTIONS,
  mdastObsidianMarkdownToMarkdown
} from './to-markdown.ts';

/**
 * The options of {@link collectMarkdownEdits}.
 */
export type CollectMarkdownEditsOptions = EditMarkdownOptions;

/**
 * The options of {@link editMarkdown}.
 */
export interface EditMarkdownOptions {
  /**
   * Whether the tree carries `node.data.lossless`, as `parseLossless` gives it. A trivia field or `raw` the transform
   * changes is written as an edit of exactly the range it was parsed from, such as a node's trailing spaces or the blank
   * lines before it.
   */
  readonly lossless?: boolean;

  /**
   * The options of `parseMdast`.
   */
  readonly parse?: ParseMdastOptions;

  /**
   * The options nodes are written with, those of `stringifyMdast`.
   */
  readonly stringify?: StringifyMdastOptions;
}

/**
 * Names the changes to a note. Every node given as a target must be a node of the tree the callback got.
 */
export interface MarkdownEditor {
  /**
   * Inserts content after a node. A block goes on lines of its own, with the blank lines it needs.
   *
   * @param target - The node.
   * @param content - The nodes to write, or markdown to insert verbatim.
   */
  readonly insertAfter: (target: Nodes, content: MarkdownEditorContent) => void;

  /**
   * Inserts content before a node. A block goes on lines of its own, with the blank lines it needs.
   *
   * @param target - The node.
   * @param content - The nodes to write, or markdown to insert verbatim.
   */
  readonly insertBefore: (target: Nodes, content: MarkdownEditorContent) => void;

  /**
   * Removes a node, a block with the blank lines that set it apart. The only item of a list takes the list with it.
   *
   * @param target - The node.
   */
  readonly remove: (target: Nodes) => void;

  /**
   * Replaces a node.
   *
   * @param target - The node.
   * @param content - The nodes to write, or markdown to insert verbatim.
   */
  readonly replace: (target: Nodes, content: MarkdownEditorContent) => void;

  /**
   * Replaces a range of the source.
   *
   * @param start - The offset the range starts at, such as a node's `position.start.offset`.
   * @param end - The offset after the range's last character.
   * @param text - The text to put there verbatim.
   */
  readonly replaceRange: (start: number, end: number, text: string) => void;

  /**
   * Writes a node again after its fields or children were changed. The parts of it that did not change keep their
   * source, and a node that did not change at all is left alone.
   *
   * @param target - The node.
   */
  readonly rewrite: (target: Nodes) => void;

  /**
   * Gives the source a node was parsed from, container prefixes of its later lines included.
   *
   * @param target - The node.
   * @returns The source.
   */
  readonly sourceOf: (target: Nodes) => string;
}

/**
 * What to write: a node, several, or markdown to insert verbatim.
 */
export type MarkdownEditorContent = Nodes | readonly Nodes[] | string;

/**
 * Looks at the tree of a note and names the changes to make.
 *
 * @param tree - The tree. It may be changed, but only {@link MarkdownEditor} calls change the note.
 * @param editor - Names the changes.
 */
export type MarkdownTransform = (tree: Root, editor: MarkdownEditor) => void;

/**
 * A change to a text: the range to replace and the text to put there.
 */
export interface TextEdit {
  /**
   * The offset after the range's last character.
   */
  readonly end: number;

  /**
   * The offset the range starts at. An insertion starts where it ends.
   */
  readonly start: number;

  /**
   * The text to put in the range's place.
   */
  readonly text: string;
}

interface OriginalNode {
  readonly end: number;
  readonly next: Nodes | null;
  readonly node: Nodes;
  readonly parent: null | Parents;
  readonly previous: Nodes | null;
  readonly snapshot: Nodes;
  readonly start: number;
}

interface TextRange {
  readonly end: number;
  readonly start: number;
}

const BYTE_ORDER_MARK = '\u{FEFF}';

const FOOTNOTE_PREFIX_WIDTH = 4;
const FOOTNOTE_PREFIX = ' '.repeat(FOOTNOTE_PREFIX_WIDTH);
const MAX_LIST_MARKER_PADDING = 4;
const MAX_SETEXT_DEPTH = 2;

// What the writer must know it is inside of to escape text as that place needs.
const CONSTRUCTS: ReadonlyMap<string, ConstructName> = new Map<string, ConstructName>([
  ['heading', 'headingAtx'],
  ['highlight', 'highlight'],
  ['inlineFootnote', 'inlineFootnote'],
  ['link', 'label'],
  ['linkReference', 'label'],
  ['tableCell', 'tableCell']
]);

const CONTAINERS: ReadonlySet<string> = new Set(['blockquote', 'callout', 'footnoteDefinition', 'listItem']);

// The nodes whose children are blocks, rows or items, each on lines of its own.
const BLOCK_PARENTS: ReadonlySet<string> = new Set(['blockquote', 'callout', 'footnoteDefinition', 'list', 'listItem', 'root', 'table']);

// The parts of a list or table are spelled to match each other, so each is written again with the whole.
const NEVER_VERBATIM: ReadonlySet<string> = new Set(['listItem', 'root', 'tableCell', 'tableRow']);

const PHRASING: ReadonlySet<string> = new Set([
  'blockId',
  'break',
  'delete',
  'embed',
  'emphasis',
  'footnoteReference',
  'highlight',
  'image',
  'imageReference',
  'inlineCode',
  'inlineFootnote',
  'inlineMath',
  'internalLink',
  'link',
  'linkReference',
  'obsidianComment',
  'strong',
  'tag',
  'text'
]);

// The nodes that stand both between blocks and in text.
const FLOW_OR_PHRASING: ReadonlySet<string> = new Set(['html', 'obsidianCommentBlock']);

/* eslint-disable unicorn/consistent-class-member-order -- perfectionist/sort-classes orders public members first, and the two rules disagree. */
class SourceEditor implements MarkdownEditor {
  private readonly edits: TextEdit[] = [];
  private readonly eol: string;
  private readonly originals = new Map<Nodes, OriginalNode>();
  private readonly source: string;
  private readonly stringifyOptions: StringifyMdastOptions;

  public constructor(source: string, tree: Root, stringifyOptions: StringifyMdastOptions) {
    this.source = source;
    this.stringifyOptions = stringifyOptions;
    this.eol = /\r\n|\n|\r/u.exec(source)?.[0] ?? '\n';
    this.record(tree, structuredClone(tree), null, null, null);
  }

  public collect(): TextEdit[] {
    return sortEdits(this.edits).filter((edit) => this.source.slice(edit.start, edit.end) !== edit.text);
  }

  public insertAfter(target: Nodes, content: MarkdownEditorContent): void {
    const original = this.editableOf(target);
    if (typeof content === 'string') {
      this.replaceRange(original.end, original.end, content);
      return;
    }
    const nodes = nodesOf(content);
    if (nodes.length === 0) {
      return;
    }
    const text = this.write(nodes, original, { end: original.end, start: original.end }, 1);
    if (!isBlock(original)) {
      this.replaceRange(original.end, original.end, text);
      return;
    }
    const after = original.next === null || this.isSeparated(original, this.originalOf(original.next)) ? '' : this.blankLineAfter(original);
    this.replaceRange(original.end, original.end, `${this.separator(original)}${text}${after}`);
  }

  public insertBefore(target: Nodes, content: MarkdownEditorContent): void {
    const original = this.editableOf(target);
    const { start } = original;
    if (typeof content === 'string') {
      this.replaceRange(start, start, content);
      return;
    }
    const nodes = nodesOf(content);
    if (nodes.length === 0) {
      return;
    }
    const text = this.write(nodes, original, { end: start, start }, 0);
    if (!isBlock(original)) {
      this.replaceRange(start, start, text);
      return;
    }
    const before = original.previous === null || this.isSeparated(this.originalOf(original.previous), original) ? '' : this.blankLine(original);
    this.replaceRange(start, start, `${before}${text}${this.separator(original)}`);
  }

  public remove(target: Nodes): void {
    const original = this.editableOf(target);
    const { end, next, parent, previous, start } = original;
    if (!isBlock(original)) {
      this.replaceRange(start, end, '');
      return;
    }
    if (next === null && previous === null && parent?.type === 'list') {
      this.remove(parent);
      return;
    }
    const before = previous === null ? null : this.originalOf(previous);
    const after = next === null ? null : this.originalOf(next);
    if (after === null) {
      this.replaceRange(before?.end ?? start, end, '');
    } else if (before === null || isRowOrItem(original) || this.isSeparated(before, original)) {
      this.replaceRange(start, after.start, '');
    } else if (this.isSeparated(original, after)) {
      this.replaceRange(before.end, end, '');
    } else {
      this.replaceRange(start, after.start, this.blankLine(original));
    }
  }

  public replace(target: Nodes, content: MarkdownEditorContent): void {
    const original = this.editableOf(target);
    const { end, start } = original;
    if (typeof content === 'string') {
      this.replaceRange(start, end, content);
      return;
    }
    const nodes = nodesOf(content);
    const [first] = nodes;
    const last = nodes.at(-1);
    if (first === undefined || last === undefined) {
      this.remove(target);
      return;
    }
    const text = this.write(nodes, original, { end, start }, 0);
    if (!isBlock(original) || isRowOrItem(original)) {
      this.replaceRange(start, end, text);
      return;
    }
    // A block of another type may need a blank line where the old one needed none.
    const { next, previous, snapshot } = original;
    const isBeforeNeeded = previous !== null && first.type !== snapshot.type && !this.isSeparated(this.originalOf(previous), original);
    const isAfterNeeded = next !== null && last.type !== snapshot.type && !this.isSeparated(original, this.originalOf(next));
    this.replaceRange(start, end, `${isBeforeNeeded ? this.blankLine(original) : ''}${text}${isAfterNeeded ? this.blankLineAfter(original) : ''}`);
  }

  public replaceRange(start: number, end: number, text: string): void {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end > this.source.length) {
      throw new RangeError(`The range ${String(start)}-${String(end)} is not inside the source, whose length is ${String(this.source.length)}.`);
    }
    this.edits.push({ end, start, text });
  }

  public rewrite(target: Nodes): void {
    if (!this.isUnchanged(this.editableOf(target))) {
      this.replace(target, target);
    }
  }

  public sourceOf(target: Nodes): string {
    const { end, start } = this.originalOf(target);
    return this.source.slice(start, end);
  }

  // What, at the start of a block, leaves that line blank and opens the next one.
  private blankLine(original: OriginalNode): string {
    return this.lineBreak(original);
  }

  // What makes a block that needs no blank line after it need one.
  private blankLineAfter(original: OriginalNode): string {
    return this.eol + this.containerPrefix(original).trimEnd();
  }

  /*
   * What a later line of the node's containers opens with, such as `> ` or an item's indent. The containers of a line
   * that opens none are read from the source, so its own spelling is kept.
   */
  private containerPrefix(original: OriginalNode): string {
    for (let parent = original.parent; parent !== null; parent = this.originalOf(parent).parent) {
      if (CONTAINERS.has(parent.type)) {
        return this.contentPrefix(this.originalOf(parent));
      }
    }
    return '';
  }

  private contentPrefix(container: OriginalNode): string {
    const linePrefix = this.linePrefix(container.start);
    const outer = /^[\s>]*$/u.test(linePrefix) ? linePrefix : this.containerPrefix(container);
    return outer + this.ownPrefix(container);
  }

  private editableOf(target: Nodes): OriginalNode {
    const original = this.originalOf(target);
    if (original.parent === null) {
      throw new Error('The root cannot be edited as a node. Edit its children.');
    }
    return original;
  }

  private hasSameNeighbor(neighbor: Nodes | null, current: Nodes | undefined): boolean {
    return neighbor === null ? current === undefined : neighbor === current && this.isUnchanged(this.originalOf(neighbor));
  }

  private isInTableCell(original: OriginalNode): boolean {
    for (let parent = original.parent; parent !== null; parent = this.originalOf(parent).parent) {
      if (parent.type === 'tableCell') {
        return true;
      }
    }
    return false;
  }

  // Whether a blank line stands between two siblings, or they need none.
  private isSeparated(first: OriginalNode, second: OriginalNode): boolean {
    return isRowOrItem(first) || /(?:\r\n|\n|\r)[ \t>]*(?:\r\n|\n|\r)/u.test(this.source.slice(first.end, second.start));
  }

  private isUnchanged(original: OriginalNode): boolean {
    return JSON.stringify(original.node) === JSON.stringify(original.snapshot);
  }

  private lineBreak(original: OriginalNode): string {
    return this.eol + this.containerPrefix(original);
  }

  private linePrefix(offset: number): string {
    return ensureNonNullable(/[^\r\n]*$/u.exec(this.source.slice(0, offset)), 'the start of a line')[0];
  }

  private originalOf(node: Nodes): OriginalNode {
    const original = this.originals.get(node);
    if (original === undefined) {
      throw new Error(`The ${node.type} node is not a node of the parsed tree.`);
    }
    return original;
  }

  private ownPrefix(container: OriginalNode): string {
    switch (container.snapshot.type) {
      case 'footnoteDefinition': {
        return FOOTNOTE_PREFIX;
      }
      case 'listItem': {
        const match = /^(?<marker>[*+-]|\d+[.)])(?<padding>[ \t]*)(?<rest>[^\r\n]?)/u.exec(this.source.slice(container.start, container.end));
        const { marker = '', padding = '', rest = '' } = ensureNonNullable(match?.groups, 'the marker of a list item');
        return ' '.repeat(marker.length) + (rest === '' || padding.length > MAX_LIST_MARKER_PADDING ? ' ' : padding);
      }
      default: {
        return '> ';
      }
    }
  }

  // A copy of a node to write, where what did not change is written as its source.
  private project(node: Nodes, parent: Nodes | null, isInTableCell: boolean, verbatim: Map<Nodes, string>): Nodes {
    const source = parent === null ? null : this.verbatimSource(node, parent, isInTableCell);
    if (source !== null) {
      const copy = PHRASING.has(node.type) ? createStandIn(source) : { ...node };
      verbatim.set(copy, source);
      return copy;
    }
    const isCell = isInTableCell || node.type === 'tableCell';
    return {
      ...node,
      ...('children' in node && { children: childrenOf(node).map((child) => this.project(child, node, isCell, verbatim)) }),
      ...(node.type === 'callout' && { title: titleOf(node).map((child) => this.project(child, node, isCell, verbatim)) })
    } as Nodes;
  }

  private record(node: Nodes, snapshot: Nodes, parent: null | Parents, previous: Nodes | null, next: Nodes | null): void {
    const end = node.position?.end.offset ?? 0;
    const start = this.startOf(node, parent, previous);
    this.originals.set(node, { end, next, node, parent, previous, snapshot, start });
    for (const [children, snapshots] of [[titleOf(node), titleOf(snapshot)], [childrenOf(node), childrenOf(snapshot)]] as const) {
      for (const [index, child] of children.entries()) {
        const childSnapshot = ensureNonNullable(snapshots[index], 'the snapshot of a child');
        this.record(child, childSnapshot, node as Parents, children[index - 1] ?? null, children[index + 1] ?? null);
      }
    }
  }

  // What stands between a block and the one after it: a line break between rows and items, else a blank line.
  private separator(original: OriginalNode): string {
    return isRowOrItem(original) && !isSpreadList(original.parent) ? this.lineBreak(original) : `${this.eol}${this.containerPrefix(original).trimEnd()}${this.lineBreak(original)}`;
  }

  private startOf(node: Nodes, parent: null | Parents, previous: Nodes | null): number {
    const { end, start } = { end: node.position?.end.offset ?? 0, start: node.position?.start.offset ?? 0 };
    if (previous !== null) {
      // A setext heading starts at the definitions its paragraph opened with, which are nodes before it.
      return this.originalOf(previous).end > start ? ensureNonNullable(childrenOf(node)[0]?.position?.start.offset, 'the start of the first child') : start;
    }
    if (parent?.type === 'listItem' && node.type === 'paragraph' && typeof parent.task === 'string') {
      // The paragraph of a task item starts at the item's marker, which is the item's, not the paragraph's.
      return start + ensureNonNullable(/^\[[^\r\n]\][ \t]*/u.exec(this.source.slice(start, end)), 'the marker of a task')[0].length;
    }
    return start;
  }

  // The source with the container prefixes of its later lines taken off, or `null` when a line does not carry them.
  private unprefixedSource(original: OriginalNode): null | string {
    const [first = '', ...rest] = this.source.slice(original.start, original.end).split(/\r\n|\n|\r/u);
    const prefix = this.containerPrefix(original);
    const lines = [first];
    for (const line of rest) {
      if (line.startsWith(prefix)) {
        lines.push(line.slice(prefix.length));
      } else if (line.trimEnd() === prefix.trimEnd()) {
        lines.push('');
      } else {
        return null;
      }
    }
    return lines.join('\n');
  }

  // The source of an unchanged node that stands where it stood, or `null` when it must be written.
  private verbatimSource(node: Nodes, parent: Nodes, isInTableCell: boolean): null | string {
    const original = this.originals.get(node);
    if (original === undefined || NEVER_VERBATIM.has(node.type) || original.parent !== parent || !this.isUnchanged(original)) {
      return null;
    }
    if (node.type === 'text') {
      const siblings = titleOf(parent).includes(node) ? titleOf(parent) : childrenOf(parent);
      const index = siblings.indexOf(node);
      if (!this.hasSameNeighbor(original.previous, siblings[index - 1]) || !this.hasSameNeighbor(original.next, siblings[index + 1])) {
        return null;
      }
    }
    const source = this.isInTableCell(original) === isInTableCell ? this.unprefixedSource(original) : null;
    // A heading of a level that only # writes has one line.
    return parent.type === 'heading' && parent.depth > MAX_SETEXT_DEPTH && source?.includes('\n') === true ? null : source;
  }

  // Writes nodes for the place of a node: its escapes, its line endings and the prefixes of its containers.
  private write(nodes: readonly Nodes[], original: OriginalNode, range: TextRange, itemOffset: number): string {
    if (original.snapshot.type === 'tableCell') {
      throw new Error('A table cell cannot be written as a node. Edit its children, or give markdown.');
    }
    const isBlockPlace = isBlock(original);
    for (const node of nodes) {
      if (isRowOrItem(original) ? node.type !== original.snapshot.type : (isBlockPlace ? PHRASING.has(node.type) : !isPhrasing(node))) {
        throw new Error(`A ${node.type} node cannot stand in the place of a ${original.snapshot.type} node.`);
      }
    }
    const verbatim = new Map<Nodes, string>();
    const projected = nodes.map((node) => this.project(node, null, this.isInTableCell(original), verbatim));
    let value = '';
    const place = createStandIn('');
    const extension: ToMarkdownExtension = {
      handlers: {
        ...createBlockHandlers(verbatim),
        blockId: (node: BlockId, _parent: Parents | undefined, state: State, info: Info): string => {
          if (node !== place) {
            return verbatim.get(node) ?? `^${node.value}`;
          }
          if (isRowOrItem(original)) {
            value = this.writeParts(projected, original, state, info, itemOffset);
          } else if (isBlockPlace) {
            value = this.writeBlocks(projected as readonly RootContent[], range, state, info);
          } else {
            value = this.writePhrasing(projected as readonly PhrasingContent[], original, range, state, info);
          }
          return value;
        }
      }
    };
    toMarkdown(place, {
      ...DEFAULT_STRINGIFY_OPTIONS,
      ...this.stringifyOptions,
      extensions: [...mdastObsidianMarkdownToMarkdown, extension]
    });
    const prefix = this.containerPrefix(original);
    return value.split('\n').map((line, index) => index === 0 ? line : (line === '' ? prefix.trimEnd() : prefix + line)).join(this.eol);
  }

  private writeBlocks(nodes: readonly RootContent[], range: TextRange, state: State, info: Info): string {
    // Only the block that opens the note may not be a `---` rule, which would open front matter.
    const type = range.start === 0 ? 'root' : 'blockquote';
    return state.containerFlow({ children: [...nodes], type } as Root, info);
  }

  // Items and rows are written alone, an item with the marker of the item it stands for.
  private writeParts(nodes: readonly Nodes[], original: OriginalNode, state: State, info: Info, itemOffset: number): string {
    const parts = nodes.map((node, index) => {
      const match = /^(?:(?<ordinal>\d+)(?<delimiter>[.)])|(?<bullet>[*+-]))/u.exec(this.source.slice(original.start));
      if (match === null || node.type !== 'listItem') {
        return state.handle(node, undefined, state, info);
      }
      const { bullet, delimiter, ordinal } = ensureNonNullable(match.groups, 'the marker of a list item');
      const list: List = { children: [node], type: 'list' };
      if (ordinal !== undefined) {
        list.ordered = true;
        list.start = Number(ordinal) + index + itemOffset;
      }
      state.bulletCurrent = bullet ?? delimiter;
      const text = state.handle(node, list, state, info);
      state.bulletCurrent = undefined;
      return text;
    });
    return parts.join(isSpreadList(original.parent) ? '\n\n' : '\n');
  }

  private writePhrasing(nodes: readonly PhrasingContent[], original: OriginalNode, range: TextRange, state: State, info: Info): string {
    let isFirst = true;
    // Phrasing content is always inside a block, so the walk up stops before the root.
    for (let current = original; !isBlock(current); current = this.originalOf(parentOf(current))) {
      const construct = CONSTRUCTS.get(parentOf(current).type);
      if (construct !== undefined) {
        state.enter(construct);
      }
      isFirst &&= current.previous === null && current.parent?.type === 'paragraph';
    }
    state.enter('phrasing');
    // The start of the paragraph, or of one of its lines.
    const isAtBreak = /^[\s>]*$/u.test(this.linePrefix(range.start)) || (range.start === original.start && isFirst);
    const nextCharacter = /^[^\r\n]/u.exec(this.source.slice(range.end))?.[0] ?? '\n';
    return state.containerPhrasing({ children: [...nodes], type: 'paragraph' }, {
      ...info,
      after: nextCharacter,
      before: isAtBreak ? '\n' : this.source.charAt(range.start - 1)
    });
  }
}

/* eslint-enable unicorn/consistent-class-member-order -- The rule is off for SourceEditor only. */

/**
 * Applies text edits to a text.
 *
 * @param source - The text.
 * @param edits - The edits, in any order. Insertions at one offset are applied in the order given.
 * @returns The changed text.
 * @throws Error if two edits overlap.
 */
export function applyTextEdits(source: string, edits: readonly TextEdit[]): string {
  let result = '';
  let offset = 0;
  for (const edit of sortEdits(edits)) {
    result += source.slice(offset, edit.start) + edit.text;
    offset = edit.end;
  }
  return result + source.slice(offset);
}

/**
 * Collects the changes a transform names as text edits, such as an editor plugin dispatches.
 *
 * @param source - The note.
 * @param transform - Looks at the tree and names the changes.
 * @param options - How to parse the note and write nodes.
 * @returns The edits, sorted by offset, none overlapping another.
 * @throws Error if two edits overlap.
 */
export function collectMarkdownEdits(source: string, transform: MarkdownTransform, options: CollectMarkdownEditsOptions = {}): TextEdit[] {
  // The parser's offsets do not count a byte order mark.
  const shift = source.startsWith(BYTE_ORDER_MARK) ? BYTE_ORDER_MARK.length : 0;
  const text = source.slice(shift);
  const tree = parseMdast(text, options.parse);
  const losslessRanges = options.lossless === true ? addLosslessTrivia(tree, text) : undefined;
  const editor = new SourceEditor(text, tree, options.stringify ?? {});
  // The interface's members are function properties, so a caller may pass one on detached, as in `node.children.map(editor.sourceOf)`.
  transform(tree, {
    insertAfter: (target, content) => {
      editor.insertAfter(target, content);
    },
    insertBefore: (target, content) => {
      // eslint-disable-next-line unicorn/prefer-modern-dom-apis -- The editor is no DOM node; its insertBefore takes mdast nodes.
      editor.insertBefore(target, content);
    },
    remove: (target) => {
      editor.remove(target);
    },
    replace: (target, content) => {
      editor.replace(target, content);
    },
    replaceRange: (start, end, replacement) => {
      editor.replaceRange(start, end, replacement);
    },
    rewrite: (target) => {
      editor.rewrite(target);
    },
    sourceOf: (target) => editor.sourceOf(target)
  });
  if (losslessRanges !== undefined) {
    for (const [node, fields] of losslessRanges) {
      editChangedTrivia(editor, text, node, fields);
    }
  }
  return editor.collect().map((edit) => ({ end: edit.end + shift, start: edit.start + shift, text: edit.text }));
}

/**
 * Changes a note through its mdast tree, keeping every byte outside the changed nodes as written.
 *
 * @param source - The note.
 * @param transform - Looks at the tree and names the changes.
 * @param options - How to parse the note and write nodes.
 * @returns The changed note.
 * @throws Error if two edits overlap.
 */
export function editMarkdown(source: string, transform: MarkdownTransform, options: EditMarkdownOptions = {}): string {
  return applyTextEdits(source, collectMarkdownEdits(source, transform, options));
}

function childrenOf(node: Nodes): readonly Nodes[] {
  return 'children' in node ? node.children : [];
}

// Inline nodes are written verbatim as nodes of a type of their own, but blocks keep theirs, which decides the blank lines around them.
function createBlockHandlers(verbatim: ReadonlyMap<Nodes, string>): Record<string, Handle> {
  const handlers: Record<string, Handle> = { ...defaultHandlers };
  for (const extension of mdastObsidianMarkdownToMarkdown) {
    Object.assign(handlers, extension.handlers);
  }
  const entries = Object.entries(handlers).filter(([type]) => !PHRASING.has(type));
  return Object.fromEntries(entries.map(([type, handle]) => [
    type,
    (node: Nodes, parent: Parents | undefined, state: State, info: Info): string => verbatim.get(node) ?? handle(node, parent, state, info)
  ]));
}

// A node of the writer's own: the place to write at, or an inline node written as its source. Its handler tells them apart, and the writer sees the line breaks of its value.
function createStandIn(source: string): BlockId {
  return { type: 'blockId', value: source };
}

// A trivia field or `raw` the transform changed becomes an edit of the range it was parsed from.
function editChangedTrivia(
  editor: SourceEditor,
  text: string,
  node: Nodes,
  fields: ReadonlyMap<LosslessTriviaField, LosslessRange>
): void {
  const trivia = node.data?.lossless;
  // A node whose trivia the transform dropped keeps its source; a dropped field is an emptied one.
  if (trivia === undefined) {
    return;
  }
  for (const [field, range] of fields) {
    const value = trivia[field] ?? '';
    if (value !== text.slice(range.start, range.end)) {
      editor.replaceRange(range.start, range.end, value);
    }
  }
}

function isBlock(original: OriginalNode): boolean {
  return original.parent !== null && BLOCK_PARENTS.has(original.parent.type) && !titleOf(original.parent).includes(original.node);
}

function isPhrasing(node: Nodes): boolean {
  return PHRASING.has(node.type) || FLOW_OR_PHRASING.has(node.type);
}

function isRowOrItem(original: OriginalNode): boolean {
  return original.snapshot.type === 'listItem' || original.snapshot.type === 'tableRow';
}

function isSpreadList(parent: null | Parents): boolean {
  return parent?.type === 'list' && (parent.spread === true || parent.children.some((item) => item.spread === true));
}

function nodesOf(content: Nodes | readonly Nodes[]): readonly Nodes[] {
  return Array.isArray(content) ? content as readonly Nodes[] : [content as Nodes];
}

function parentOf(original: OriginalNode): Parents {
  return ensureNonNullable(original.parent, 'the parent of a node');
}

function sortEdits(edits: readonly TextEdit[]): TextEdit[] {
  const sorted = [...edits].toSorted((left, right) => left.start - right.start || left.end - right.end);
  for (const [index, edit] of sorted.entries()) {
    const previous = sorted[index - 1];
    if (previous !== undefined && edit.start < previous.end) {
      throw new Error(`The edit of ${String(edit.start)}-${String(edit.end)} overlaps the edit of ${String(previous.start)}-${String(previous.end)}.`);
    }
  }
  return sorted;
}

// A callout's title is inline content beside its children.
function titleOf(node: Nodes): readonly Nodes[] {
  return node.type === 'callout' ? node.title : [];
}
