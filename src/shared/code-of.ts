/**
 * @file
 *
 * The code point of a character, for the character constants the parsers compare their input against.
 */

import { ensureNonNullable } from './ensure-non-nullable.ts';

/**
 * Returns the code point of a character.
 *
 * @param ch - The character.
 * @returns Its code point.
 */
export function codeOf(ch: string): number {
  return ensureNonNullable(ch.codePointAt(0), 'a character');
}
