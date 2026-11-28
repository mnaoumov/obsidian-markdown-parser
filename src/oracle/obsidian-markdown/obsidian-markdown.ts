/**
 * @file
 *
 * Compares the `obsidian-markdown` oracle (`oracle/obsidian-markdown-obsidian-<version>.json`) with that spec's expected
 * HTML and with this repository's parsers. An imported example is measured, never trusted: what Obsidian made of it is
 * the reference, and the spec's HTML is only checked against it.
 *
 * - {@link specDifferences}: the spec examples whose expected HTML is not what Obsidian's reading view renders, a
 *   finding for the spec.
 * - {@link metadataDifferences}, {@link engineDifferences} and {@link editorDifferences}: the reads where
 *   `parseMetadata`, the `remark-parse` 8 engine or the editor class language differ from Obsidian, work here.
 */

import type { Tree } from '@lezer/common';

import type { OracleNode } from '../oracle-file.ts';
import type { SpecOracleRead } from '../spec/spec-oracle-file.ts';
import type {
  ObsidianMarkdownOracleFile,
  ObsidianMarkdownSuite
} from './oracle-file.ts';

import { createEditorClassLanguage } from '../../editor/language.ts';
import { parseMetadata } from '../../metadata/metadata.ts';
import { renderRemarkHtml } from '../../remark/html.ts';
import { parseRemark } from '../../remark/parse.ts';
import { normalizeHtml } from '../render-html.ts';

/**
 * A family of differences: the reads it holds and what they share.
 */
export interface DifferenceFamily {
  /**
   * What the reads share.
   */
  readonly description: string;

  /**
   * Their keys, as {@link keyOf} gives them.
   */
  readonly keys: readonly string[];

  /**
   * What kind of difference it is.
   *
   * For the spec: `reading` when Obsidian reads the markdown otherwise, and `rendering` when only markup the reading
   * view adds or leaves out after the parse differs. For this repository's parsers: `gap` when the parser has work
   * left, `rendering` when the reading view changes the DOM after the parse, and `comparison` when the two sides are
   * equal but serialized differently.
   */
  readonly kind: 'comparison' | 'gap' | 'reading' | 'rendering';
}

type ObsidianMarkdownRead = SpecOracleRead<ObsidianMarkdownSuite>;

/**
 * Where the spec's expected HTML is not what Obsidian 1.15.1's reading view renders, sorted into families.
 */
export const SPEC_DIFFERENCE_FAMILIES: readonly DifferenceFamily[] = [
  { description: 'An emphasis delimiter inside a wikilink pairs first: `*[[a*b]]*` is `<em>[[a</em>b]]*`, not an emphasized link.', keys: ['spec:3'], kind: 'reading' },
  { description: '`***a***` is `<strong><em>a</em></strong>`, the remark-parse 8 order, not CommonMark\'s `<em><strong>`.', keys: ['spec:4'], kind: 'reading' },
  { description: 'Front matter is rendered as a hidden `<pre><code class="language-yaml">` before the body.', keys: ['spec:5'], kind: 'reading' },
  {
    description: 'A block id is taken out of the text and marks no element: the space before it stays, an id on its own line leaves a `<br>`, a heading loses its `^id` too, and a paragraph holding only `^abc` renders nothing.',
    keys: ['spec:18', 'spec:20', 'spec:21', 'spec:22', 'spec:23', 'spec:24', 'spec:25', 'spec:27'],
    kind: 'reading'
  },
  { description: 'A heading keeps the space before a trailing `%%comment%%`, and a paragraph holding only a comment renders as an empty `<p>`.', keys: ['spec:45', 'spec:48'], kind: 'reading' },
  { description: '`===three===` is `<mark>=three</mark>=`: the highlight opens at the first `==`.', keys: ['spec:42'], kind: 'reading' },
  { description: '`$100/$200` is no math: a closing `$` followed by a digit does not close.', keys: ['spec:51'], kind: 'reading' },
  {
    description: 'A heading or block link shows its target as `Note > Heading > Subheading`, and one to a heading of the same note shows the heading without `#`; an embed\'s alt text is written the same way.',
    keys: ['spec:59', 'spec:66'],
    kind: 'reading'
  },
  { description: '`[[ ]]`, a wikilink holding only a space, is a link with an empty target.', keys: ['spec:61'], kind: 'reading' },
  { description: '`[a [[b]] c](d)` is a markdown link holding the wikilink, which the browser then splits, not text around a wikilink.', keys: ['spec:63'], kind: 'reading' },
  { description: '`![250](url)` keeps `250` as its alt text while taking it as the width.', keys: ['spec:69'], kind: 'reading' },
  { description: 'A footnote reference with no definition, `[^missing]`, loses its brackets and its caret: `missing`.', keys: ['spec:71'], kind: 'reading' },
  {
    description: 'Footnotes render with `[1]` and `data-footref` on the reference, the `id` on the `<sup>`, `↩︎` with no space before it, an inline note\'s text not in a `<p>`, and a paragraph after the definition keeping its indentation.',
    keys: ['spec:37', 'spec:39', 'spec:72'],
    kind: 'reading'
  },
  { description: 'A diagram block gets the `node-insert-event` class it is drawn from.', keys: ['spec:8'], kind: 'rendering' },
  { description: 'Math is drawn by MathJax inside its `math` element.', keys: ['spec:9', 'spec:49', 'spec:52'], kind: 'rendering' },
  {
    description: 'A callout is a `<div>` with its icon, `data-callout-metadata`, `data-callout-fold` and `node-insert-event`, not a `<details>`, and no element carries a block id.',
    keys: ['spec:26', 'spec:28', 'spec:29', 'spec:30', 'spec:31', 'spec:32'],
    kind: 'rendering'
  },
  {
    description: 'A list has no `has-list-bullet` class or `list-bullet` span, and a task checkbox is neither disabled nor followed by a space.',
    keys: ['spec:34', 'spec:36'],
    kind: 'rendering'
  },
  { description: 'A highlight is a `<mark data-highlight="">`.', keys: ['spec:41'], kind: 'rendering' }
];

/**
 * Where the `remark-parse` 8 engine's HTML is not the reading view's, sorted into families.
 */
export const ENGINE_DIFFERENCE_FAMILIES: readonly DifferenceFamily[] = [
  {
    description: 'A footnote definition\'s paragraphs are wrapped in a second `<p>`, an inline note\'s text in a `<p>`, and no reference or definition gets the `id` the reading view gives it.',
    keys: ['spec:37', 'spec:38', 'spec:39', 'spec:72', 'test:8'],
    kind: 'gap'
  },
  {
    description: 'The reading view builds callouts, draws math and diagrams, decorates task items and highlights, and reads an image size out of the alt text after the parse.',
    keys: [
      'spec:8',
      'spec:9',
      'spec:26',
      'spec:28',
      'spec:29',
      'spec:30',
      'spec:31',
      'spec:32',
      'spec:34',
      'spec:35',
      'spec:41',
      'spec:42',
      'spec:49',
      'spec:52',
      'spec:69',
      'test:6',
      'test:19',
      'test:20',
      'test:24',
      'test:25',
      'test:28',
      'test:29'
    ],
    kind: 'rendering'
  },
  {
    description: 'The reading view\'s sanitizer drops scripts, event handler attributes and `javascript:` targets.',
    keys: ['test:9', 'test:10', 'test:11', 'test:12', 'test:13', 'test:14', 'test:15', 'test:16', 'test:18'],
    kind: 'rendering'
  },
  { description: 'The browser will not nest a link in a link, so it ends the outer one where the inner one starts.', keys: ['spec:63'], kind: 'rendering' },
  { description: 'The DOM writes `>` in an attribute as `&gt;`, which the engine leaves as it is.', keys: ['spec:66'], kind: 'comparison' }
];

/**
 * Where the editor class language's tree is not the live editor's, sorted into families.
 */
export const EDITOR_DIFFERENCE_FAMILIES: readonly DifferenceFamily[] = [
  { description: 'A callout marker followed by text with no space, `> [!info]nospace`, is no callout in the editor; the parser makes it one.', keys: ['spec:33'], kind: 'gap' },
  {
    description: 'A paragraph indented four spaces after a blank line in a footnote definition continues the definition in the editor; the parser reads it as indented code.',
    keys: ['spec:39'],
    kind: 'gap'
  },
  { description: '`$100/$200` is no math in the editor, as in the reading view; the parser reads `$100/$` as math.', keys: ['spec:51'], kind: 'gap' }
];

/**
 * The reads where the editor class language's tree is not the live editor's, node for node.
 *
 * @param file - The oracle file.
 * @returns Their keys.
 */
export function editorDifferences(file: ObsidianMarkdownOracleFile): string[] {
  const language = createEditorClassLanguage({ obsidianVersion: versionOf(file) });
  return keysWhere(file, (read) => JSON.stringify(treeNodes(language.parser.parse(read.editorText ?? read.markdown))) !== JSON.stringify(read.editorNodes));
}

/**
 * The reads where the `remark-parse` 8 engine's HTML is not the reading view's with `strictLineBreaks: true`, the
 * setting the engine renders.
 *
 * @param file - The oracle file.
 * @returns Their keys.
 */
export function engineDifferences(file: ObsidianMarkdownOracleFile): string[] {
  return keysWhere(file, (read) => normalizeHtml(renderRemarkHtml(parseRemark(read.markdown))) !== normalizeHtml(read.htmlStrict));
}

/**
 * The key of a read: its suite and number.
 *
 * @param read - The read.
 * @returns `spec:<n>` for a spec example, `test:<n>` for a test input.
 */
export function keyOf(read: Pick<ObsidianMarkdownRead, 'example' | 'suite'>): string {
  return `${read.suite === 'obsidian-markdown-spec' ? 'spec' : 'test'}:${String(read.example)}`;
}

/**
 * The reads where `parseMetadata` is not the live app's whole `CachedMetadata`.
 *
 * @param file - The oracle file.
 * @returns Their keys.
 */
export function metadataDifferences(file: ObsidianMarkdownOracleFile): string[] {
  const obsidianVersion = versionOf(file);
  return keysWhere(file, (read) => JSON.stringify(parseMetadata(read.markdown, { obsidianVersion })) !== JSON.stringify(read.metadata));
}

/**
 * The spec examples whose expected HTML, put through the reading view's DOM, is not what the reading view renders with
 * the app's default settings. A minimal example is left out: the spec does not claim it is Obsidian's DOM.
 *
 * @param file - The oracle file.
 * @param minimal - The numbers of the spec's minimal examples, which are left out.
 * @returns Their keys.
 */
export function specDifferences(file: ObsidianMarkdownOracleFile, minimal: ReadonlySet<number>): string[] {
  return keysWhere(file, (read) => read.suite === 'obsidian-markdown-spec' && !minimal.has(read.example) && normalizeHtml(read.specDom) !== normalizeHtml(read.html));
}

/**
 * A tree in the oracle's encoding: pre-order, without the root, as `scripts/capture/spec-oracle.ts` reads the editor's.
 *
 * @param tree - The tree.
 * @returns Its nodes.
 */
export function treeNodes(tree: Tree): OracleNode[] {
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

function keysWhere(file: ObsidianMarkdownOracleFile, isDifferent: (read: ObsidianMarkdownRead) => boolean): string[] {
  return file.examples.filter((read) => isDifferent(read)).map((read) => keyOf(read));
}

function versionOf(file: ObsidianMarkdownOracleFile): string {
  return file.meta.appVersion ?? 'unknown';
}
