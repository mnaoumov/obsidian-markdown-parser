/**
 * @file
 *
 * The shape of the `obsidian-markdown` oracle file written by `scripts/capture/spec-oracle.ts --examples obsidian-markdown`:
 * a spec oracle file whose examples are that spec's examples and its test suite's inputs.
 */

import type { SpecOracleFile } from '../spec/spec-oracle-file.ts';

/**
 * The oracle file.
 */
export type ObsidianMarkdownOracleFile = SpecOracleFile<ObsidianMarkdownSuite>;

/**
 * Where a read came from: an example of the spec, numbered as the spec numbers them, or an input of its test suite,
 * numbered in the order `src/oracle/obsidian-markdown/cases.ts` holds them, with no expected HTML.
 */
export type ObsidianMarkdownSuite = 'obsidian-markdown-spec' | 'obsidian-markdown-test';
