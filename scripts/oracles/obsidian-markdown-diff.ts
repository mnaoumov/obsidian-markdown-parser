/**
 * @file
 *
 * Prints where the `obsidian-markdown` spec's expected HTML differs from Obsidian, and where this repository's parsers
 * differ from Obsidian, on the examples and test inputs of `oracle/obsidian-markdown-obsidian-<version>.json`
 * (`src/oracle/obsidian-markdown/obsidian-markdown.ts`), with the markdown and both sides of each difference.
 *
 * Usage: `jiti scripts/oracles/obsidian-markdown-diff.ts [--quiet]`.
 */

import { parseArgs } from 'node:util';

import type { ObsidianMarkdownOracleFile } from '../../src/oracle/obsidian-markdown/oracle-file.ts';
import type { OracleNode } from '../../src/oracle/oracle-file.ts';

import { createEditorClassLanguage } from '../../src/editor/language.ts';
import { OBSIDIAN_MARKDOWN_SPEC_EXAMPLES } from '../../src/oracle/obsidian-markdown/cases.ts';
import {
  editorDifferences,
  engineDifferences,
  keyOf,
  metadataDifferences,
  specDifferences,
  treeNodes
} from '../../src/oracle/obsidian-markdown/obsidian-markdown.ts';
import {
  obsidianMarkdownOracleFileName,
  readOracleFile
} from '../../src/oracle/oracle-location.ts';
import { normalizeHtml } from '../../src/oracle/render-html.ts';
import { renderRemarkHtml } from '../../src/remark/html.ts';
import { parseRemark } from '../../src/remark/parse.ts';

// How many nodes from the first difference on are shown.
const NODES_SHOWN = 3;

const { values } = parseArgs({ options: { quiet: { type: 'boolean' } } });
const file = readOracleFile(obsidianMarkdownOracleFileName()) as ObsidianMarkdownOracleFile;
const byKey = new Map(file.examples.map((read) => [keyOf(read), read]));
const minimal = new Set(OBSIDIAN_MARKDOWN_SPEC_EXAMPLES.filter((example) => example.isMinimal).map((example) => example.example));

const spec = specDifferences(file, minimal);
const metadata = metadataDifferences(file);
const engine = engineDifferences(file);
const editor = editorDifferences(file);

console.log(`${String(file.examples.length)} reads. Spec HTML differs from the reading view: ${String(spec.length)}. parseMetadata differs: ${String(metadata.length)}. Engine HTML differs: ${String(engine.length)}. Editor tree differs: ${String(editor.length)}.`);
console.log(`spec: ${spec.join(' ')}`);
console.log(`metadata: ${metadata.join(' ')}`);
console.log(`engine: ${engine.join(' ')}`);
console.log(`editor: ${editor.join(' ')}`);

if (values.quiet !== true) {
  for (const key of spec) {
    const read = byKey.get(key);
    if (read !== undefined) {
      console.log(`\n=== ${key} (${read.section})\n--- markdown\n${read.markdown}--- spec\n${normalizeHtml(read.specDom)}\n--- obsidian\n${normalizeHtml(read.html)}`);
    }
  }
  const language = createEditorClassLanguage({ obsidianVersion: file.meta.appVersion ?? 'unknown' });
  for (const key of editor) {
    const read = byKey.get(key);
    if (read === undefined) {
      continue;
    }
    const text = read.editorText ?? read.markdown;
    const mine = treeNodes(language.parser.parse(text)).map((node) => describeNode(text, node));
    const live = read.editorNodes.map((node) => describeNode(text, node));
    const first = mine.findIndex((line, index) => line !== live[index]);
    console.log(
      `\n=== editor ${key}\n--- markdown\n${text}--- first difference at node ${String(first)}\n  parser: ${around(mine, first)}\n  editor: ${around(live, first)}`
    );
  }
  for (const key of engine) {
    const read = byKey.get(key);
    if (read === undefined) {
      continue;
    }
    const engineHtml = normalizeHtml(renderRemarkHtml(parseRemark(read.markdown)));
    console.log(`\n=== engine ${key}\n--- markdown\n${read.markdown}--- engine\n${engineHtml}\n--- obsidian strict\n${normalizeHtml(read.htmlStrict)}`);
  }
}

// The nodes from the first difference on.
function around(lines: readonly string[], first: number): string {
  return lines.slice(first, first + NODES_SHOWN).join('\n          ');
}

// A node as its text, its depth and its name.
function describeNode(text: string, node: OracleNode): string {
  const [from, to, depth, name] = node;
  return `${JSON.stringify(text.slice(from, to))} ${String(depth)} ${name}`;
}
