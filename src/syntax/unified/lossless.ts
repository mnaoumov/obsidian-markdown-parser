/**
 * @file
 *
 * A lossless view of the mdast tree. {@link parseLossless} gives the tree of `parseMdast` with every byte of the source
 * kept in `node.data.lossless`: the whitespace and container prefixes between blocks as trivia, the syntax a node opens
 * and closes with, and the source of every leaf. {@link stringifyLossless} writes such a tree back, and gives the
 * source byte for byte when nothing was changed. The tree stays plain mdast: no node is added and no field outside
 * `data` changes, so every unist tool still walks it.
 */

import type {
  Nodes,
  Root
} from 'mdast';

import type { ParseMdastOptions } from './mdast.ts';

import { ensureNonNullable } from '../../shared/ensure-non-nullable.ts';
import { parseMdast } from './mdast.ts';

/**
 * Where each byte of a node's share of the source is kept. Each byte of the source belongs to exactly one field of one
 * node.
 *
 * Trivia between two blocks is split as Roslyn splits it: the spaces and the line ending that end a node's last line
 * are that node's `after`, and what follows (blank lines, indentation, the container prefixes of the next line) is the
 * next node's `before`.
 */
export interface LosslessTrivia {
  /**
   * The trivia after the node, up to and including the line ending that ends its last line: trailing spaces and the
   * line ending. Empty when other text follows on the same line.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- A rule edits trivia in place; editMarkdown writes the change back.
  after: string;

  /**
   * The trivia before the node, after the previous sibling's `after`: blank lines, indentation and the container
   * prefixes of its first line.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- A rule edits trivia in place; editMarkdown writes the change back.
  before: string;

  /**
   * The source after the last child's `after` up to the node's end, such as the `**` that closes a strong, the `](url)`
   * that closes a link, or the blank lines at the end of the note. Only on a node with children.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- A rule edits trivia in place; editMarkdown writes the change back.
  close?: string;

  /**
   * The source from the node's start to its first child, such as `## `, `> `, `- ` or `[`. Only on a node with children.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- A rule edits trivia in place; editMarkdown writes the change back.
  open?: string;

  /**
   * The whole source of the node, container prefixes of its later lines included: on a leaf such as text, code, math,
   * front matter or a comment, and on a node whose children carry no positions. A node with `raw` is written from it,
   * not from its children.
   */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- A rule edits trivia in place; editMarkdown writes the change back.
  raw?: string;
}

/**
 * The name of a field of {@link LosslessTrivia}.
 */
export type LosslessTriviaField = keyof LosslessTrivia;

/**
 * Where each field of each node's {@link LosslessTrivia} sits in the source, by node.
 */
export type LosslessTriviaRanges = ReadonlyMap<Nodes, ReadonlyMap<LosslessTriviaField, LosslessRange>>;

declare module 'mdast' {
  interface Data {
    /**
     * The node's share of the source, set by `parseLossless`.
     */
    // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- A rule edits trivia in place; editMarkdown writes the change back.
    lossless?: LosslessTrivia;
  }
}

/**
 * A range of the source.
 */
export interface LosslessRange {
  /**
   * The offset after the range's last character.
   */
  readonly end: number;

  /**
   * The offset the range starts at.
   */
  readonly start: number;
}

interface Span {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- childSpans cuts overlapping spans in place.
  end: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- childSpans cuts overlapping spans in place.
  start: number;
}

const BYTE_ORDER_MARK = '\u{FEFF}';

// Trailing spaces and one line ending.
const AFTER_RE = /^[\t ]*(?:\r\n|\n|\r)/u;
const HORIZONTAL_SPACE_RE = /^[\t ]*$/u;
const HORIZONTAL_SPACE_CHARACTERS: ReadonlySet<string> = new Set(['\t', ' ']);
const LINE_END_START_RE = /^[\t ]*[\n\r]/u;

/**
 * The options of {@link parseLossless}: those of `parseMdast`.
 */
export type ParseLosslessOptions = ParseMdastOptions;

/**
 * Gives each node of a tree its share of the source in `node.data.lossless`, so that {@link stringifyLossless} writes
 * the source back byte for byte.
 *
 * Where the parser gives two siblings overlapping positions, the earlier one is cut where the later one starts, or the
 * later one starts where the earlier one ends; where a child has no position, its parent keeps its source as `raw`.
 *
 * @param tree - The tree, parsed from `source`.
 * @param source - The text the tree was parsed from.
 * @returns Where each field sits in the source.
 */
export function addLosslessTrivia(tree: Root, source: string): LosslessTriviaRanges {
  const ranges = new Map<Nodes, Map<LosslessTriviaField, LosslessRange>>();
  function set(node: Nodes, field: LosslessTriviaField, start: number, end: number): void {
    const trivia = losslessOf(node);
    trivia[field] = source.slice(start, end);
    let fields = ranges.get(node);
    if (fields === undefined) {
      fields = new Map();
      ranges.set(node, fields);
    }
    fields.set(field, { end, start });
  }

  const rootSpan = { end: source.length, start: 0 };
  tree.data = { ...tree.data, lossless: { after: '', before: '' } };
  ranges.set(tree, new Map([['after', { end: source.length, start: source.length }], ['before', { end: 0, start: 0 }]]));
  fill(tree, rootSpan);
  return ranges;

  function fill(node: Nodes, span: Span): void {
    const children = partsOf(node);
    if (children === null || children.some((child) => child.position?.start.offset === undefined || child.position.end.offset === undefined)) {
      set(node, 'raw', span.start, span.end);
      return;
    }
    const spans = childSpans(children, span, source);
    let cursor = span.start;
    for (const [index, child] of children.entries()) {
      const childSpan = ensureNonNullable(spans[index], 'the child span');
      child.data = { ...child.data, lossless: { after: '', before: '' } };
      const gap = source.slice(cursor, childSpan.start);
      if (index === 0) {
        // Leading blank lines of the note belong to its first block; a container's own marks are its `open`.
        if (node.type === 'root') {
          set(node, 'open', cursor, cursor);
          set(child, 'before', cursor, childSpan.start);
        } else {
          set(node, 'open', cursor, childSpan.start);
          set(child, 'before', childSpan.start, childSpan.start);
        }
      } else {
        const previous = ensureNonNullable(children[index - 1], 'the previous child');
        const afterLength = afterLengthOf(gap, false);
        set(previous, 'after', cursor, cursor + afterLength);
        set(child, 'before', cursor + afterLength, childSpan.start);
      }
      fill(child, childSpan);
      cursor = childSpan.end;
    }
    const last = children.at(-1);
    if (last === undefined) {
      set(node, 'open', span.start, span.end);
      set(node, 'close', span.end, span.end);
      return;
    }
    const afterLength = afterLengthOf(source.slice(cursor, span.end), true);
    set(last, 'after', cursor, cursor + afterLength);
    set(node, 'close', cursor + afterLength, span.end);
  }
}

/**
 * Parses a note into its mdast tree, with every byte of the source kept in `node.data.lossless` (see
 * {@link LosslessTrivia}). {@link stringifyLossless} writes the tree back as the source, byte for byte.
 *
 * @param markdown - The note.
 * @param options - The options of `parseMdast`.
 * @returns The tree.
 */
export function parseLossless(markdown: string, options?: ParseLosslessOptions): Root {
  // The parser's offsets do not count a byte order mark, so the root's `before` keeps it.
  const hasByteOrderMark = markdown.startsWith(BYTE_ORDER_MARK);
  const text = hasByteOrderMark ? markdown.slice(BYTE_ORDER_MARK.length) : markdown;
  const tree = parseMdast(text, options);
  addLosslessTrivia(tree, text);
  if (hasByteOrderMark) {
    losslessOf(tree).before = BYTE_ORDER_MARK;
  }
  return tree;
}

/**
 * Writes a tree of {@link parseLossless} back as markdown, from the source each node keeps. A tree nobody changed gives
 * its source byte for byte; a changed trivia field or `raw` is written as changed.
 *
 * @param node - The tree, or a node of it.
 * @returns The markdown.
 * @throws Error if a node has no `data.lossless`, such as a node added after the parse.
 */
export function stringifyLossless(node: Nodes): string {
  const trivia = node.data?.lossless;
  if (trivia === undefined) {
    throw new Error(`A ${node.type} node has no lossless trivia: it was not parsed by parseLossless.`);
  }
  return trivia.before + bodyOf(node, trivia) + trivia.after;
}

function afterLengthOf(gap: string, isAtParentEnd: boolean): number {
  const match = AFTER_RE.exec(gap);
  if (match !== null) {
    return match[0].length;
  }
  // Spaces that run to the parent's end, as before the end of the note, end the node too; between siblings they indent the next.
  return isAtParentEnd && HORIZONTAL_SPACE_RE.test(gap) ? gap.length : 0;
}

function bodyOf(node: Nodes, trivia: LosslessTrivia): string {
  if (trivia.raw !== undefined) {
    return trivia.raw;
  }
  const children = partsOf(node) ?? [];
  return (trivia.open ?? '') + children.map((child) => stringifyLossless(child)).join('') + (trivia.close ?? '');
}

// The children's ranges inside the parent's, in order and without overlaps.
function childSpans(children: readonly Nodes[], parent: Span, source: string): Span[] {
  const spans = children.map((child) => {
    // `fill` keeps a node whose children lack an offset as `raw`, so every child here has both.
    const start = Math.min(Math.max(ensureNonNullable(child.position?.start.offset, 'the child start offset'), parent.start), parent.end);
    const end = Math.min(Math.max(ensureNonNullable(child.position?.end.offset, 'the child end offset'), start), parent.end);
    return { end, start };
  });
  for (let index = 1; index < spans.length; index++) {
    const previous = ensureNonNullable(spans[index - 1], 'the previous child span');
    const span = ensureNonNullable(spans[index], 'the child span');
    if (span.start >= previous.end) {
      continue;
    }
    if (span.start > previous.start) {
      previous.end = span.start;
    } else {
      span.start = previous.end;
      span.end = Math.max(span.end, span.start);
    }
  }
  for (const [index, child] of children.entries()) {
    trimTrailingSpaces(child, ensureNonNullable(spans[index], 'the child span'), parent, source);
  }
  return spans;
}

function losslessOf(node: Nodes): LosslessTrivia {
  node.data ??= {};
  node.data.lossless ??= { after: '', before: '' };
  return node.data.lossless;
}

// The nodes a node's source is made of: a callout's title, then its children.
function partsOf(node: Nodes): Nodes[] | null {
  if (!('children' in node)) {
    return null;
  }
  const children: Nodes[] = node.children;
  return node.type === 'callout' ? [...node.title, ...children] : children;
}

/*
 * Spaces that end a container's last line, as in a quote's empty `> ` line, go to its `after` with the line ending, so a
 * rule finds every trailing space of a line in one field. A leaf keeps its own.
 */
function trimTrailingSpaces(node: Nodes, span: Span, parent: Span, source: string): void {
  const parts = partsOf(node);
  if (parts === null) {
    return;
  }
  const lastPartEnd = Math.max(span.start, ...parts.map((part) => Math.min(part.position?.end.offset ?? span.start, span.end)));
  let end = span.end;
  while (end > lastPartEnd && HORIZONTAL_SPACE_CHARACTERS.has(source.charAt(end - 1))) {
    end--;
  }
  if (end < span.end && (span.end === parent.end || LINE_END_START_RE.test(source.slice(span.end)))) {
    span.end = end;
  }
}
