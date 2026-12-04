/**
 * @file
 *
 * An assertion for a value the code knows is there though its type allows it to be missing: an index inside its
 * array, a group a regular expression always captures, a key a map is built with. It states the invariant where a
 * fallback such as `?? ''` would hide a broken one behind a wrong result.
 */

/**
 * Returns a value that must be there, and throws when it is not.
 *
 * @param value - The value.
 * @param what - What the value is, for the error.
 * @returns The value.
 */
export function ensureNonNullable<T>(value: null | T | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${what}, but it is missing`);
  }
  return value;
}
