import type { Root } from 'mdast';

import {
  describe,
  expect,
  it
} from 'vitest';

import type { SpecOracleFile } from '../../oracle/spec/spec-oracle-file.ts';
import type { WorkerMetadataOracleFile } from '../../oracle/spec/worker-metadata.ts';
import type { RemarkStringifyProcessor } from './to-markdown.ts';

import {
  CLASS_ORACLE_SEEDS,
  classOracleFileName,
  CORPUS_TEST_TIMEOUT_MS,
  readOracleFile,
  specOracleFileName,
  workerMetadataOracleFileName
} from '../../oracle/oracle-location.ts';
import { CONFORMANCE_CASES } from '../conformance.ts';
import { parseMdast } from './mdast.ts';
import {
  mdastObsidianMarkdownToMarkdown,
  remarkObsidianStringify,
  stringifyMdast
} from './to-markdown.ts';

interface ClassOracleDocument {
  readonly text: string;
}

interface ClassOracleFile {
  readonly docs: readonly ClassOracleDocument[];
}

type RoundTrip = 'differs' | 'equal' | 'parse-throws';

function isRoundTripped(markdown: string): boolean {
  return roundTripOf(markdown) === 'equal';
}

// Whether the document, parsed, written and parsed again, gives an equal tree, or `parseMdast` throws on it itself.
function roundTripOf(markdown: string): RoundTrip {
  let tree: Root;
  try {
    tree = parseMdast(markdown);
  } catch {
    return 'parse-throws';
  }
  return shapeOf(parseMdast(stringifyMdast(tree))) === shapeOf(tree) ? 'equal' : 'differs';
}

// The tree without positions, which a written document cannot keep.
function shapeOf(tree: Root): string {
  return JSON.stringify(withoutPositions(tree)) ?? '';
}

function withoutPositions(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => withoutPositions(item));
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const fields = Object.entries(value).filter(([key]) => key !== 'position');
  return Object.fromEntries(fields.map(([key, field]) => [key, withoutPositions(field)]));
}

function write(markdown: string): string {
  return stringifyMdast(parseMdast(markdown));
}

describe('stringifyMdast', () => {
  it.each([
    ['an internal link with a subpath and an alias', '[[note#Heading|shown]]'],
    ['an internal link into the same note', '[[#^block]]'],
    ['an embed', '![[image.png|100]]'],
    ['a tag', 'a #tag/nested b'],
    ['a highlight holding emphasis', '==a *b* c=='],
    ['an inline footnote', 'text^[a *note*]'],
    ['inline math', 'a $x^2$ b'],
    ['inline math that opens with a space, as `$$` only reads it', 'a $$ x $$ b'],
    ['a math block', '$$\n\\sum\n$$'],
    ['an inline comment', 'a %%hidden%% b'],
    ['a comment block', '%%\nhidden\n%%'],
    ['front matter', '---\na: 1\n---\n\ntext'],
    ['a footnote reference and its definition', 'a[^1]\n\n[^1]: The note.'],
    ['a block id', 'text ^block-id'],
    ['a callout with a fold sign, a title and content', '> [!tip]- Read *this*\n> Body\n>\n> - item'],
    ['a callout with no title', '> [!note]\n> Body'],
    ['task items with any marker', '- [ ] open\n- [x] done\n- [?] custom'],
    ['an ordered task list', '1. [ ] one\n2. [x] two'],
    ['a rule that opens the document, which `---` would make front matter', '***\n\ntext'],
    ['a rule after text', 'text\n\n---\n\nmore']
  ])('writes back %s as written', (_name, markdown) => {
    expect(write(markdown)).toBe(`${markdown}\n`);
  });

  it('escapes the `|` of an internal link in a table cell', () => {
    expect(write('| a | b |\n| - | - |\n| [[x\\|y]] | c |')).toContain(String.raw`[[x\|y]]`);
  });

  it.each([
    ['a `==` that is text', '==a=='],
    ['a `%%` that is text', '%%a%%'],
    ['a `#` before a word', '#a'],
    ['a `#` after punctuation', '(#a)'],
    ['a `$` that is text', '$a$'],
    ['a `^` before a word at the end', 'a ^b'],
    ['a `^[` that is text', 'a^[b]']
  ])('keeps %s as text', (_name, value) => {
    const tree: Root = { children: [{ children: [{ type: 'text', value }], type: 'paragraph' }], type: 'root' };
    const written = stringifyMdast(tree);
    const shape = shapeOf(parseMdast(written));
    expect(JSON.parse(shape)).toEqual(tree);
  });

  it('keeps a footnote reference followed by `:` at a line start a reference', () => {
    expect(isRoundTripped('a\n    [^1]: b')).toBe(true);
  });

  it('leaves a `#` after a letter alone', () => {
    expect(write('page#section and C#')).toBe('page#section and C#\n');
  });

  it('writes a changed tree', () => {
    const tree = parseMdast('See [[old]] and #draft');
    const [paragraph] = tree.children;
    if (paragraph?.type !== 'paragraph') {
      throw new Error('Expected a paragraph.');
    }
    for (const child of paragraph.children) {
      if (child.type === 'internalLink') {
        child.path = 'new';
        child.alias = 'New';
      } else if (child.type === 'tag') {
        child.name = 'done';
      }
    }
    expect(stringifyMdast(tree)).toBe('See [[new|New]] and #done\n');
  });

  it('writes the nodes a tree is built with by hand', () => {
    // The types keep a block comment out of a paragraph, but a tree built by hand can put one there.
    const tree: unknown = {
      children: [
        { children: [{ identifier: 'a', type: 'footnoteReference' }, { type: 'obsidianCommentBlock', value: 'b' }], type: 'paragraph' },
        { children: [{ children: [{ type: 'text', value: 'c' }], type: 'paragraph' }], identifier: 'a', type: 'footnoteDefinition' },
        { children: [{ checked: false, children: [], task: ' ', type: 'listItem' }], type: 'list' }
      ],
      type: 'root'
    };
    expect(stringifyMdast(tree as Root)).toMatchInlineSnapshot(`
      "[^a]%%b%%

      [^a]: c

      - [ ]
      "
    `);
  });

  it('takes the options of mdast-util-to-markdown', () => {
    expect(write('- a\n- b')).toBe('- a\n- b\n');
    expect(stringifyMdast(parseMdast('- a\n- b'), { bullet: '*' })).toBe('* a\n* b\n');
  });
});

describe('remarkObsidianStringify', () => {
  it('adds the to-markdown extensions to the processor, as remark-stringify reads them', () => {
    const data: ReturnType<RemarkStringifyProcessor['data']> = {};
    remarkObsidianStringify.call({ data: () => data });
    expect(data.toMarkdownExtensions).toEqual([...mdastObsidianMarkdownToMarkdown]);
  });
});

/*
 * The documents that do not give an equal tree when written and read again, and why. `docs/stringify.md` explains each
 * family.
 */
const NOT_ROUND_TRIPPED: readonly string[] = [
  // A line ending at the end of a block, which the writer does not keep.
  '# a [[l]] ^id\nx $$\n  - ```\n<!-- c',
  // Whether a list item is spread: the writer drops trailing blank lines, or adds one before a following block.
  '> - [ ] [a]: /u\n> > ^q\n> ^[[[L]]]\n> [[a]]]]\n> - [ ] [a]: /u\n> $x$1',
  '> \n> - item ^li\n> == a==\n> \n> \n',
  'text\n> - G\n> > - K\n# x #t\n%%a%%\n> - G',
  'x $$\n      code\n> - G\n> > - K\n# x #t',
  // A line ending at the end of a block, again.
  'x[^1] y[^2]\n\n[^1]: one\n    <!--\nhidden[^2] text\n-->\n\ntail\n',
  // `mdast-util-gfm-table` fills every row to the widest one: here the `|` of the alias splits the row in two cells.
  '| a |\n| -- |\n| [[Note|Alias]] |\n',
  // `mdast-util-to-markdown` writes a reference whose text is not its label as a full reference.
  '[Foo*bar\\]]:my_(url) \'title (with parens)\'\n\n[Foo*bar\\]]\n',
  '[foo*]: /url\n\n*[foo*]\n',
  '![foo *bar*]\n\n[foo *bar*]: train.jpg "train & tracks"\n',
  '![foo *bar*][]\n\n[foo *bar*]: train.jpg "train & tracks"\n',
  '![*foo* bar][]\n\n[*foo* bar]: /url "title"\n',
  '![*foo* bar]\n\n[*foo* bar]: /url "title"\n',
  // `mdast-util-gfm-table` fills every row to the widest one.
  '| abc | def |\n| --- | --- |\n| bar | baz |\nbar\n\nbar\n',
  '| abc | def |\n| --- | --- |\n| bar |\n| bar | baz | boo |\n'
];

// The documents `parseMdast` itself throws on: a highlight that crosses the end of an emphasis.
const PARSE_THROWS: readonly string[] = [];

// The class oracle documents that give an equal tree, of those `parseMdast` reads. `docs/stringify.md` gives the families of the rest.
const CLASS_ORACLE_ROUND_TRIPPED = 44_884;
const CLASS_ORACLE_PARSE_THROWS = 0;

describe('the round trip, parse then stringify then parse', () => {
  it('gives an equal tree on every case of the conformance corpus', () => {
    expect(CONFORMANCE_CASES.filter((testCase) => !isRoundTripped(testCase.markdown)).map((testCase) => testCase.name)).toEqual([]);
  });

  it('gives an equal tree on the worker oracle and the spec examples, but where docs/stringify.md says it cannot', { timeout: CORPUS_TEST_TIMEOUT_MS }, () => {
    const worker = readOracleFile(workerMetadataOracleFileName()) as WorkerMetadataOracleFile;
    const spec = readOracleFile(specOracleFileName()) as SpecOracleFile;
    const documents = [...worker.docs.map((document) => document.text), ...spec.examples.map((example) => example.markdown)];
    const outcomes = documents.map((text) => ({ outcome: roundTripOf(text), text }));
    expect(outcomes.filter(({ outcome }) => outcome === 'parse-throws').map(({ text }) => text)).toEqual(PARSE_THROWS);
    expect(outcomes.filter(({ outcome }) => outcome === 'differs').map(({ text }) => text)).toEqual(NOT_ROUND_TRIPPED);
  });

  it('gives an equal tree on the class oracle documents, as measured', { timeout: CORPUS_TEST_TIMEOUT_MS }, () => {
    const documents = CLASS_ORACLE_SEEDS.flatMap((seed) => (readOracleFile(classOracleFileName(seed)) as ClassOracleFile).docs.map((document) => document.text));
    const outcomes = documents.map((text) => roundTripOf(text));
    expect(outcomes.filter((outcome) => outcome === 'parse-throws').length).toBe(CLASS_ORACLE_PARSE_THROWS);
    expect(outcomes.filter((outcome) => outcome === 'equal').length).toBe(CLASS_ORACLE_ROUND_TRIPPED);
  });
});
