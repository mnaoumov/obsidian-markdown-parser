/**
 * @file
 *
 * Named marks over the lossless tree. `parseLossless` keeps each mark as text in a node's `open`, `close` or `raw`, and
 * that text stays the only place each byte is kept. {@link readLosslessMarks} reads the marks of a node out of that text
 * by name, such as a list item's bullet or a code block's fence, and {@link writeLosslessMarks} writes changed marks
 * back into the same text, so `editMarkdown` with `lossless: true` writes them as edits of their ranges.
 */

import type {
  ListItem,
  Nodes
} from 'mdast';

import { ensureNonNullable } from '../../shared/ensure-non-nullable.ts';
import { stringifyLossless } from './lossless.ts';

/**
 * The marks of an ATX heading: the closing hashes, as in `## Title ##`.
 */
export interface LosslessAtxHeadingMarks {
  /**
   * The closing hashes without the spaces before them, or `''` when the heading has none.
   */
  readonly closingHashes: string;

  readonly type: 'atxHeading';
}

/**
 * A bullet list marker.
 */
export type LosslessBullet = '-' | '*' | '+';

/**
 * The mark of a bullet list item: `-`, `*` or `+`.
 */
export interface LosslessBulletMarks {
  readonly bullet: LosslessBullet;
  readonly type: 'bullet';
}

/**
 * An emphasis or strong marker.
 */
export type LosslessEmphasisMarker = '_' | '*';

/**
 * The mark of an emphasis or a strong: `*` or `_`, once for an emphasis and twice for a strong.
 */
export interface LosslessEmphasisMarks {
  readonly marker: LosslessEmphasisMarker;
  readonly type: 'emphasis';
}

/**
 * A code fence character.
 */
export type LosslessFenceCharacter = '`' | '~';

/**
 * The fences of a fenced code block: their character and the opening fence's length. The closing fence, when the block
 * has one, is written with the same character and length.
 */
export interface LosslessFenceMarks {
  readonly character: LosslessFenceCharacter;
  readonly length: number;
  readonly type: 'fence';
}

/**
 * The named marks of a node, by the kind of mark.
 */
export type LosslessMarks =
  | LosslessAtxHeadingMarks
  | LosslessBulletMarks
  | LosslessEmphasisMarks
  | LosslessFenceMarks
  | LosslessOrderedMarks
  | LosslessSetextHeadingMarks;

/**
 * An ordered list delimiter.
 */
export type LosslessOrderedDelimiter = '.' | ')';

/**
 * The mark of an ordered list item: its number as written, leading zeros included, and its delimiter.
 */
export interface LosslessOrderedMarks {
  readonly delimiter: LosslessOrderedDelimiter;

  /**
   * The digits as written, such as `1` or `01`.
   */
  readonly number: string;

  readonly type: 'ordered';
}

/**
 * The underline of a setext heading, such as `===`. Its character sets the heading's depth, so a write keeps it and
 * changes only the length.
 */
export interface LosslessSetextHeadingMarks {
  readonly type: 'setextHeading';
  readonly underline: string;
}

const LIST_ITEM_OPEN_RE = /^(?:(?<bullet>[*+-])|(?<number>\d{1,9})(?<delimiter>[.)]))(?<rest>(?:[\t ]|\r\n|\n|\r)[\s\S]*|)$/u;
const ATX_CLOSE_RE = /^(?<spaces>[\t ]+)(?<hashes>#+)$/u;
const ATX_OPEN_RE = /^#{1,6}(?:[\t ]|$)/u;
const HASHES_RE = /^#+$/u;
const SETEXT_CLOSE_RE = /(?<underline>=+|-+)$/u;
const SETEXT_UNDERLINE_RE = /^(?:=+|-+)$/u;
const EMPHASIS_MARKER_RE = /^(?:\*{1,2}|_{1,2})$/u;
const DIGITS_RE = /^\d{1,9}$/u;
const LINE_SPLIT_RE = /\r\n|\n|\r/u;
const LINE_ENDING_RE = /\r\n|\n|\r/gu;
const OPENING_FENCE_RE = /^(?<fence>`{3,}|~{3,})(?<info>[^\n\r]*)/u;
// A closing fence after the container prefixes of its line.
const CLOSING_FENCE_RE = /^(?<prefix>[\t >]*)(?<fence>`{3,}|~{3,})(?<spaces>[\t ]*)$/u;
const CONTAINER_PREFIX_RE = /^[\t >]*/u;
const THEMATIC_BREAK_RE = /^(?<character>[*_-])(?:[\t ]*\k<character>){2,}[\t ]*$/u;
const BULLETS: ReadonlySet<string> = new Set(['-', '*', '+']);
const ORDERED_DELIMITERS: ReadonlySet<string> = new Set(['.', ')']);
const MIN_FENCE_LENGTH = 3;
const STRONG_MARKER_COUNT = 2;

interface ClosingFence {
  readonly fence: string;
  readonly prefix: string;
  readonly spaces: string;
}

/**
 * Reads the named marks of a node of a `parseLossless` tree from its `open`, `close` or `raw`.
 *
 * @param node - The node.
 * @returns The marks, or `null` when the node has no named marks or its text does not hold them, such as an indented
 * code block or an empty heading.
 */
export function readLosslessMarks(node: Nodes): LosslessMarks | null {
  const trivia = node.data?.lossless;
  if (trivia === undefined) {
    return null;
  }
  switch (node.type) {
    case 'code': {
      return readFence(trivia.raw);
    }
    case 'emphasis':
    case 'strong': {
      return readEmphasis(trivia.open, trivia.close, markerCountOf(node));
    }
    case 'heading': {
      // An empty heading keeps its closing hashes in its `open`, where they cannot be told from the opening ones.
      return node.children.length === 0 ? null : readHeading(trivia.open, trivia.close);
    }
    case 'listItem': {
      return readListItem(trivia.open);
    }
    default: {
      return null;
    }
  }
}

/**
 * Writes changed named marks of a node of a `parseLossless` tree back into its `open`, `close` or `raw`. Every other
 * byte of that text stays.
 *
 * The write keeps the node's own meaning: it refuses a fence that a line of the code would close, a backtick fence
 * whose info string holds a backtick, and a bullet that makes the item's line a thematic break. A change that the
 * nodes around the node read differently is the caller's to avoid: a list's items share one marker, so a bullet written to
 * one item alone splits the list, and an `_` between two letters is no emphasis.
 *
 * @param node - The node.
 * @param marks - The marks, of the kind {@link readLosslessMarks} gives for the node.
 * @throws Error if the node has no such marks or the marks are not valid.
 */
export function writeLosslessMarks(node: Nodes, marks: LosslessMarks): void {
  const current = readLosslessMarks(node);
  if (current?.type !== marks.type) {
    throw new Error(`A ${node.type} node has no ${marks.type} marks.`);
  }
  const trivia = ensureNonNullable(node.data?.lossless, 'the lossless trivia');
  switch (marks.type) {
    case 'atxHeading': {
      trivia.close = writeAtxClose(ensureNonNullable(trivia.close, 'the heading close'), marks.closingHashes);
      return;
    }
    case 'bullet':
    case 'ordered': {
      trivia.open = writeListItemOpen(node, ensureNonNullable(trivia.open, 'the list item open'), marks);
      return;
    }
    case 'emphasis': {
      trivia.open = marks.marker.repeat(markerCountOf(node));
      trivia.close = trivia.open;
      return;
    }
    case 'fence': {
      trivia.raw = writeFence(ensureNonNullable(trivia.raw, 'the code raw'), marks);
      return;
    }
    default: {
      // The setext heading's underline.
      trivia.close = writeSetextClose(ensureNonNullable(trivia.close, 'the heading close'), (current as LosslessSetextHeadingMarks).underline, marks.underline);
    }
  }
}

function assertFenceContentStaysOpen(lines: readonly string[], oldFence: string, marks: LosslessFenceMarks): void {
  for (const line of lines) {
    const content = line.replace(CONTAINER_PREFIX_RE, '').trimEnd();
    const isFenceRun = content.length >= marks.length && content === marks.character.repeat(content.length);
    // A run that would have closed the old fence but did not is kept off by its indentation.
    const isKeptOffByIndentation = content.startsWith(oldFence.charAt(0)) && content.length >= oldFence.length;
    if (isFenceRun && !isKeptOffByIndentation) {
      throw new Error(`The code line ${JSON.stringify(line)} would close a ${marks.character.repeat(marks.length)} fence.`);
    }
  }
}

function closingFenceOf(lines: readonly string[], oldFence: string): ClosingFence | null {
  const groups = lines.length > 1 ? CLOSING_FENCE_RE.exec(String(lines.at(-1)))?.groups : undefined;
  if (groups === undefined) {
    return null;
  }
  const fence = String(groups['fence']);
  return fence.startsWith(oldFence.charAt(0)) && fence.length >= oldFence.length ? { fence, prefix: String(groups['prefix']), spaces: String(groups['spaces']) } : null;
}

function markerCountOf(node: Nodes): number {
  return node.type === 'strong' ? STRONG_MARKER_COUNT : 1;
}

function readEmphasis(open: string | undefined, close: string | undefined, count: number): LosslessEmphasisMarks | null {
  return open === undefined || open !== close || open.length !== count || !EMPHASIS_MARKER_RE.test(open) ? null : { marker: open.charAt(0) as LosslessEmphasisMarker, type: 'emphasis' };
}

function readFence(raw: string | undefined): LosslessFenceMarks | null {
  const fence = raw === undefined ? undefined : OPENING_FENCE_RE.exec(raw)?.groups?.['fence'];
  return fence === undefined ? null : { character: fence.charAt(0) as LosslessFenceCharacter, length: fence.length, type: 'fence' };
}

function readHeading(open: string | undefined, close: string | undefined): LosslessAtxHeadingMarks | LosslessSetextHeadingMarks | null {
  if (open === undefined || close === undefined) {
    return null;
  }
  if (ATX_OPEN_RE.test(open)) {
    const hashes = close === '' ? '' : ATX_CLOSE_RE.exec(close)?.groups?.['hashes'];
    return hashes === undefined ? null : { closingHashes: hashes, type: 'atxHeading' };
  }
  const underline = open === '' ? SETEXT_CLOSE_RE.exec(close)?.groups?.['underline'] : undefined;
  return underline === undefined ? null : { type: 'setextHeading', underline };
}

function readListItem(open: string | undefined): LosslessBulletMarks | LosslessOrderedMarks | null {
  const groups = open === undefined ? undefined : LIST_ITEM_OPEN_RE.exec(open)?.groups;
  if (groups === undefined) {
    return null;
  }
  const bullet = groups['bullet'];
  if (bullet !== undefined) {
    return { bullet: bullet as LosslessBullet, type: 'bullet' };
  }
  return {
    delimiter: ensureNonNullable(groups['delimiter'], 'the delimiter') as LosslessOrderedDelimiter,
    number: ensureNonNullable(groups['number'], 'the number'),
    type: 'ordered'
  };
}

function writeAtxClose(close: string, closingHashes: string): string {
  if (closingHashes === '') {
    return '';
  }
  if (!HASHES_RE.test(closingHashes)) {
    throw new Error(`Closing hashes ${JSON.stringify(closingHashes)} are not a run of #.`);
  }
  const spaces = ATX_CLOSE_RE.exec(close)?.groups?.['spaces'] ?? ' ';
  return spaces + closingHashes;
}

function writeFence(raw: string, marks: LosslessFenceMarks): string {
  if (!Number.isSafeInteger(marks.length) || marks.length < MIN_FENCE_LENGTH) {
    throw new Error(`A fence of length ${String(marks.length)} is shorter than ${String(MIN_FENCE_LENGTH)}.`);
  }
  const opening = ensureNonNullable(OPENING_FENCE_RE.exec(raw)?.groups, 'the opening fence');
  const oldFence = ensureNonNullable(opening['fence'], 'the opening fence');
  if (marks.character === '`' && String(opening['info']).includes('`')) {
    throw new Error('A backtick fence cannot open a code block whose info string holds a backtick.');
  }
  const lines = raw.split(LINE_SPLIT_RE);
  const endings = raw.match(LINE_ENDING_RE) ?? [];
  const closing = closingFenceOf(lines, oldFence);
  assertFenceContentStaysOpen(lines.slice(1, closing === null ? lines.length : -1), oldFence, marks);
  lines[0] = marks.character.repeat(marks.length) + ensureNonNullable(lines[0], 'the first line').slice(oldFence.length);
  if (closing !== null) {
    // A closing fence longer than the opening one stays as much longer.
    lines[lines.length - 1] = closing.prefix + marks.character.repeat(marks.length + closing.fence.length - oldFence.length) + closing.spaces;
  }
  return lines.map((line, index) => line + (endings[index] ?? '')).join('');
}

function writeListItemOpen(node: Nodes, open: string, marks: LosslessBulletMarks | LosslessOrderedMarks): string {
  const rest = ensureNonNullable(LIST_ITEM_OPEN_RE.exec(open)?.groups?.['rest'], 'the list item open');
  let newOpen: string;
  if (marks.type === 'bullet') {
    if (!BULLETS.has(marks.bullet)) {
      throw new Error(`${JSON.stringify(marks.bullet)} is not a bullet.`);
    }
    newOpen = marks.bullet + rest;
  } else {
    if (!DIGITS_RE.test(marks.number)) {
      throw new Error(`${JSON.stringify(marks.number)} is not 1 to 9 digits.`);
    }
    if (!ORDERED_DELIMITERS.has(marks.delimiter)) {
      throw new Error(`${JSON.stringify(marks.delimiter)} is not an ordered list delimiter.`);
    }
    newOpen = marks.number + marks.delimiter + rest;
  }
  const firstChild = (node as ListItem).children.at(0);
  const firstLine = String((newOpen + (firstChild === undefined ? '' : stringifyLossless(firstChild))).split(LINE_SPLIT_RE).at(0));
  if (THEMATIC_BREAK_RE.test(firstLine)) {
    throw new Error(`The list item line ${JSON.stringify(firstLine)} would be a thematic break.`);
  }
  return newOpen;
}

function writeSetextClose(close: string, oldUnderline: string, underline: string): string {
  if (!SETEXT_UNDERLINE_RE.test(underline) || !underline.startsWith(oldUnderline.charAt(0))) {
    throw new Error(`The underline ${JSON.stringify(underline)} is not a run of ${oldUnderline.charAt(0)}: its character sets the depth.`);
  }
  return close.slice(0, close.length - oldUnderline.length) + underline;
}
