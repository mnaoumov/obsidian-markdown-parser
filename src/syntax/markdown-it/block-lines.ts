/**
 * @file
 *
 * The per-line arrays of markdown-it's block state, read for a line they hold. markdown-it fills them for every line of
 * the document and one past its last, so a missing entry is a broken invariant, not a line to default.
 */

import type { StateBlock } from 'markdown-it';

import { ensureNonNullable } from '../../shared/ensure-non-nullable.ts';

/**
 * The content of a line, after its container prefixes and indentation.
 *
 * @param state - The block state.
 * @param line - The line.
 * @returns The content.
 */
export function lineContentOf(state: StateBlock, line: number): string {
  return state.src.slice(lineContentStart(state, line), lineEndOf(state, line));
}

/**
 * Where a line's content starts: after its container prefixes and indentation.
 *
 * @param state - The block state.
 * @param line - The line.
 * @returns The offset in the source.
 */
export function lineContentStart(state: StateBlock, line: number): number {
  return lineStartOf(state, line) + lineShiftOf(state, line);
}

/**
 * Where a line ends, before its line ending.
 *
 * @param state - The block state.
 * @param line - The line.
 * @returns The offset in the source.
 */
export function lineEndOf(state: StateBlock, line: number): number {
  return ensureNonNullable(state.eMarks[line], 'the end of a line');
}

/**
 * The columns a line is indented by.
 *
 * @param state - The block state.
 * @param line - The line.
 * @returns The columns.
 */
export function lineIndentOf(state: StateBlock, line: number): number {
  return ensureNonNullable(state.sCount[line], 'the indentation of a line');
}

/**
 * The characters of whitespace a line is indented by.
 *
 * @param state - The block state.
 * @param line - The line.
 * @returns The characters.
 */
export function lineShiftOf(state: StateBlock, line: number): number {
  return ensureNonNullable(state.tShift[line], 'the indentation of a line');
}

/**
 * Where a line begins, after the container prefixes its parent took off.
 *
 * @param state - The block state.
 * @param line - The line.
 * @returns The offset in the source.
 */
export function lineStartOf(state: StateBlock, line: number): number {
  return ensureNonNullable(state.bMarks[line], 'the start of a line');
}

/**
 * The columns a tab at the start of a line is offset by.
 *
 * @param state - The block state.
 * @param line - The line.
 * @returns The offset.
 */
export function lineTabOffsetOf(state: StateBlock, line: number): number {
  return ensureNonNullable(state.bsCount[line], 'the tab offset of a line');
}
