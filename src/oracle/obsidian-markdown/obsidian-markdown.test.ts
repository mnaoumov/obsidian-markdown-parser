import {
  describe,
  expect,
  it
} from 'vitest';

import type { DifferenceFamily } from './obsidian-markdown.ts';
import type { ObsidianMarkdownOracleFile } from './oracle-file.ts';

import {
  CORPUS_TEST_TIMEOUT_MS,
  obsidianMarkdownOracleFileName,
  readOracleFile
} from '../oracle-location.ts';
import {
  OBSIDIAN_MARKDOWN_SPEC_EXAMPLES,
  OBSIDIAN_MARKDOWN_TEST_INPUTS
} from './cases.ts';
import {
  EDITOR_DIFFERENCE_FAMILIES,
  editorDifferences,
  ENGINE_DIFFERENCE_FAMILIES,
  engineDifferences,
  keyOf,
  metadataDifferences,
  SPEC_DIFFERENCE_FAMILIES,
  specDifferences
} from './obsidian-markdown.ts';

const ORACLE = readOracleFile(obsidianMarkdownOracleFileName()) as ObsidianMarkdownOracleFile;
const MINIMAL = new Set(OBSIDIAN_MARKDOWN_SPEC_EXAMPLES.filter((example) => example.isMinimal).map((example) => example.example));

function familyKeys(families: readonly DifferenceFamily[]): string[] {
  return families.flatMap((family) => family.keys);
}

function sorted(keys: readonly string[]): string[] {
  return keys.toSorted((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

describe('the obsidian-markdown oracle', () => {
  it('holds a read of every imported example and test input, in order', () => {
    const imported = [
      ...OBSIDIAN_MARKDOWN_SPEC_EXAMPLES.map((example) => example.markdown),
      ...OBSIDIAN_MARKDOWN_TEST_INPUTS.map((input) => input.markdown)
    ];
    expect(ORACLE.examples.map((read) => read.markdown)).toEqual(imported);
  });

  it('sorts every difference into exactly one family', () => {
    for (const families of [SPEC_DIFFERENCE_FAMILIES, ENGINE_DIFFERENCE_FAMILIES, EDITOR_DIFFERENCE_FAMILIES]) {
      const keys = familyKeys(families);
      expect(keys.length).toBe(new Set(keys).size);
    }
  });

  it('finds the spec\'s HTML differing from the reading view only where a family names it', () => {
    expect(sorted(specDifferences(ORACLE, MINIMAL))).toEqual(sorted(familyKeys(SPEC_DIFFERENCE_FAMILIES)));
  });

  it('gives the live app\'s whole metadata on every read', { timeout: CORPUS_TEST_TIMEOUT_MS }, () => {
    expect(metadataDifferences(ORACLE)).toEqual([]);
  });

  it('gives the reading view\'s HTML from the remark-parse 8 engine but where a family names it', { timeout: CORPUS_TEST_TIMEOUT_MS }, () => {
    expect(sorted(engineDifferences(ORACLE))).toEqual(sorted(familyKeys(ENGINE_DIFFERENCE_FAMILIES)));
  });

  it('gives the live editor\'s tree node for node but where a family names it', { timeout: CORPUS_TEST_TIMEOUT_MS }, () => {
    expect(sorted(editorDifferences(ORACLE))).toEqual(sorted(familyKeys(EDITOR_DIFFERENCE_FAMILIES)));
  });

  it('reads a file whose app reported no version', () => {
    const file: ObsidianMarkdownOracleFile = { examples: [], meta: { appVersion: null, userAgent: '' } };
    expect(metadataDifferences(file)).toEqual([]);
    expect(editorDifferences(file)).toEqual([]);
  });

  it('keys a read by its suite and number', () => {
    expect(keyOf({ example: 3, suite: 'obsidian-markdown-spec' })).toBe('spec:3');
    expect(keyOf({ example: 3, suite: 'obsidian-markdown-test' })).toBe('test:3');
  });
});
