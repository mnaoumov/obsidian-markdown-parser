/**
 * @file
 *
 * The demo plugin's comparisons, free of Obsidian: the node list of an editor tree as the oracle reads it, where two
 * trees first give a character or a line different classes, where two node lists first differ, where two metadata
 * values first differ, the median of timings, and a report shortened for display.
 */

import type { Tree } from '@lezer/common';

import type { OracleNode } from '../oracle/oracle-file.ts';

import {
  classSetsOf,
  compareCodeUnits
} from '../oracle/classes/score.ts';

/**
 * Where two trees first give a character or a line different classes.
 */
export interface ClassDifference {
  /**
   * The character offset, or the line index for a line.
   */
  readonly index: number;

  /**
   * Whether a character's token classes or a line's line classes differ.
   */
  readonly kind: 'character' | 'line';
}

/**
 * Where two node lists first differ.
 */
export interface NodeListDifference {
  /**
   * The actual list's node there, or `null` past its end.
   */
  readonly actual: null | OracleNode;

  /**
   * The expected list's node there, or `null` past its end.
   */
  readonly expected: null | OracleNode;

  /**
   * The index of the first node that differs.
   */
  readonly index: number;
}

const HALF = 0.5;
const PAIR = 2;

/**
 * Finds where two trees' nodes first give a character different token classes or a line different line classes, the
 * measure the oracle scores by.
 *
 * @param text - The document.
 * @param expected - The expected nodes.
 * @param actual - The actual nodes.
 * @returns The first difference, characters first, or `null` when every character and line has the same classes.
 */
export function findClassDifference(text: string, expected: readonly OracleNode[], actual: readonly OracleNode[]): ClassDifference | null {
  const expectedSets = classSetsOf(text, expected);
  const actualSets = classSetsOf(text, actual);
  const character = findFirstDifferentSet(expectedSets.tok, actualSets.tok);
  if (character !== -1) {
    return { index: character, kind: 'character' };
  }
  const line = findFirstDifferentSet(expectedSets.line, actualSets.line);
  return line === -1 ? null : { index: line, kind: 'line' };
}

/**
 * Finds where two node lists first differ.
 *
 * @param expected - The expected nodes.
 * @param actual - The actual nodes.
 * @returns The first difference, or `null` when the lists are equal.
 */
export function findNodeListDifference(expected: readonly OracleNode[], actual: readonly OracleNode[]): NodeListDifference | null {
  const length = Math.max(expected.length, actual.length);
  for (let index = 0; index < length; index++) {
    const expectedNode = expected[index] ?? null;
    const actualNode = actual[index] ?? null;
    if (!expectedNode || !actualNode || expectedNode.some((part, partIndex) => part !== actualNode[partIndex])) {
      return { actual: actualNode, expected: expectedNode, index };
    }
  }
  return null;
}

/**
 * Finds where two metadata values first differ, ignoring key order, as JSON compares them: `undefined` properties are
 * absent.
 *
 * @param expected - The expected value.
 * @param actual - The actual value.
 * @returns The path of the first difference, `$` for the values themselves, or `null` when they are equal.
 */
export function findValueDifference(expected: unknown, actual: unknown): null | string {
  return findDifferenceAt(normalize(expected), normalize(actual), '$');
}

/**
 * The median of a list of numbers.
 *
 * @param values - The numbers.
 * @returns The median, or `NaN` for an empty list.
 */
export function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length * HALF);
  // The middle value of an odd count, the middle two of an even one, and none of an empty list, whose mean is `NaN`.
  const middleValues = sorted.slice(middle - 1 + sorted.length % PAIR, middle + 1);
  return middleValues.reduce((sum, value) => sum + value, 0) / middleValues.length;
}

/**
 * Reads a tree's nodes below its top node in document order, as the oracle reads the live editor's tree.
 *
 * @param tree - The tree.
 * @returns The nodes.
 */
export function readTreeNodes(tree: Tree): OracleNode[] {
  const nodes: OracleNode[] = [];
  const cursor = tree.cursor();
  let depth = 0;
  for (;;) {
    if (depth > 0) {
      nodes.push([cursor.from, cursor.to, depth, cursor.type.name]);
    }
    if (cursor.firstChild()) {
      depth++;
      continue;
    }
    while (!cursor.nextSibling()) {
      if (!cursor.parent()) {
        return nodes;
      }
      depth--;
    }
  }
}

/**
 * Shortens a report for display: every list longer than the limit keeps its first entries and ends with a line saying
 * how many more there are. The report itself is left as it is.
 *
 * @param report - The report.
 * @param maxListed - How many entries of each list to keep.
 * @returns The shortened copy.
 */
export function shortenReport(report: object, maxListed: number): object {
  return Object.fromEntries(
    Object.entries(report).map(([key, value]: [string, unknown]) => [
      key,
      Array.isArray(value) && value.length > maxListed
        ? [...value.slice(0, maxListed), `... ${String(value.length - maxListed)} more`]
        : value
    ])
  );
}

function findDifferenceAt(expected: unknown, actual: unknown, path: string): null | string {
  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (!Array.isArray(expected) || !Array.isArray(actual) || expected.length !== actual.length) {
      return path;
    }
    for (const [index, item] of expected.entries()) {
      const found = findDifferenceAt(item, actual[index], `${path}[${String(index)}]`);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }
  if (isRecord(expected) && isRecord(actual)) {
    const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
    for (const key of [...keys].toSorted(compareCodeUnits)) {
      const found = findDifferenceAt(expected[key], actual[key], `${path}.${key}`);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }
  return Object.is(expected, actual) ? null : path;
}

// The index of the first set that holds other classes than the actual one at its index, or -1. Both lists are as long.
function findFirstDifferentSet(expected: readonly ReadonlySet<string>[], actual: readonly ReadonlySet<string>[]): number {
  const actualKeys = actual.map((set) => setKey(set));
  return expected.map((set) => setKey(set)).findIndex((key, index) => key !== actualKeys[index]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalize(value: unknown): unknown {
  const json = JSON.stringify(value);
  return json === undefined ? undefined : JSON.parse(json);
}

// A set's classes in one string, the same for the same classes in any order. A class name holds no space.
function setKey(set: ReadonlySet<string>): string {
  return [...set].toSorted(compareCodeUnits).join(' ');
}
