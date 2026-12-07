import type {
  Nodes,
  Root
} from 'mdast';

import {
  describe,
  expect,
  it
} from 'vitest';

import type { SpecOracleFile } from '../../oracle/spec/spec-oracle-file.ts';
import type { WorkerMetadataOracleFile } from '../../oracle/spec/worker-metadata.ts';
import type {
  LosslessRange,
  LosslessTrivia
} from './lossless.ts';

import {
  CORPUS_TEST_TIMEOUT_MS,
  readOracleFile,
  specOracleFileName,
  workerMetadataOracleFileName
} from '../../oracle/oracle-location.ts';
import { ensureNonNullable } from '../../shared/ensure-non-nullable.ts';
import { CONFORMANCE_CASES } from '../conformance.ts';
import {
  collectMarkdownEdits,
  editMarkdown
} from './edit.ts';
import {
  addLosslessTrivia,
  parseLossless,
  stringifyLossless
} from './lossless.ts';
import { parseMdast } from './mdast.ts';

// Leaves whose text is the note's verbatim content, which a whitespace rule must not touch.
const VERBATIM_LEAVES: ReadonlySet<string> = new Set([
  'break',
  'code',
  'html',
  'inlineCode',
  'inlineMath',
  'math',
  'obsidianComment',
  'obsidianCommentBlock',
  'yaml'
]);

const TRAILING_SPACES_RE = /[\t ]+(?=\r\n|\n|\r|$)/gu;
const SPACES_BEFORE_LINE_END_RE = /[\t ]+(?=\r\n|\n|\r)/gu;
const LINE_RE = /(?<lineEnd>\r\n|\n|\r)/u;
// A blank line, also inside a quote.
const BLANK_LINE_RE = /^[\t >]*$/u;

// The Linter rule consecutive-blank-lines: at most one blank line in a row, outside code, math and front matter.
function consecutiveBlankLines(tree: Root): void {
  for (const node of losslessNodesOf(tree)) {
    const trivia = losslessOf(node);
    trivia.before = keepOneBlankLine(trivia.before);
    if (trivia.close !== undefined) {
      trivia.close = keepOneBlankLine(trivia.close);
    }
  }
}

function corpus(): string[] {
  const worker = readOracleFile(workerMetadataOracleFileName()) as WorkerMetadataOracleFile;
  const spec = readOracleFile(specOracleFileName()) as SpecOracleFile;
  return [
    ...CONFORMANCE_CASES.map((testCase) => testCase.markdown),
    ...worker.docs.map((document) => document.text),
    ...spec.examples.map((example) => example.markdown)
  ];
}

// Each line of the trivia but its last ends with a line ending; a blank line right after another blank line goes.
function keepOneBlankLine(trivia: string): string {
  const parts = trivia.split(LINE_RE);
  let result = '';
  let isPreviousBlank = false;
  for (let index = 0; index < parts.length; index += 2) {
    const line = parts[index] ?? '';
    const ending = parts[index + 1];
    if (ending === undefined) {
      result += line;
      break;
    }
    const isBlank = BLANK_LINE_RE.test(line);
    if (!isBlank || !isPreviousBlank) {
      result += line + ending;
    }
    isPreviousBlank = isBlank;
  }
  return result;
}

// The nodes that carry trivia: a node kept as `raw` is written from it, so its children carry none.
function losslessNodesOf(node: Nodes): Nodes[] {
  if (losslessOf(node).raw !== undefined) {
    return [node];
  }
  const title = node.type === 'callout' ? node.title : [];
  const children = 'children' in node ? node.children : [];
  return [node, ...[...title, ...children].flatMap((child) => losslessNodesOf(child))];
}

function losslessOf(node: Nodes): LosslessTrivia {
  const trivia = node.data?.lossless;
  if (trivia === undefined) {
    throw new Error(`No lossless trivia on ${node.type}.`);
  }
  return trivia;
}

function nodesOf(node: Nodes): Nodes[] {
  const title = node.type === 'callout' ? node.title : [];
  const children = 'children' in node ? node.children : [];
  return [node, ...[...title, ...children].flatMap((child) => nodesOf(child))];
}

function shapeOf(node: Nodes): unknown {
  const title = node.type === 'callout' ? node.title : [];
  const children = 'children' in node ? node.children : [];
  return [node.type, [...title, ...children].map((child) => shapeOf(child))];
}

// Removes `data` from every node, to compare with a tree of parseMdast.
function stripData(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripData(item));
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'data').map(([key, item]) => [key, stripData(item)]));
}

// The Linter rule trailing-spaces: no spaces at a line's end, outside code, math, front matter and hard breaks.
function trailingSpaces(tree: Root): void {
  for (const node of losslessNodesOf(tree)) {
    const trivia = losslessOf(node);
    trivia.after = trivia.after.replaceAll(TRAILING_SPACES_RE, '');
    trivia.before = trivia.before.replaceAll(SPACES_BEFORE_LINE_END_RE, '');
    if (trivia.open !== undefined) {
      trivia.open = trivia.open.replaceAll(SPACES_BEFORE_LINE_END_RE, '');
    }
    if (trivia.close !== undefined) {
      trivia.close = trivia.close.replaceAll(SPACES_BEFORE_LINE_END_RE, '');
    }
    if (trivia.raw !== undefined && node.type === 'text') {
      trivia.raw = trivia.raw.replaceAll(SPACES_BEFORE_LINE_END_RE, '');
    }
  }
}

describe('parseLossless', () => {
  it('keeps every byte in one field of one node', () => {
    const tree = parseLossless('\n# Title  \n\n> quote *x*  \n>\n> - a\n\n```js\ncode  \n```\n\n\n');
    expect(tree.data?.lossless).toEqual({ after: '', before: '', close: '\n\n', open: '' });
    const [heading, quote, code] = tree.children;
    expect(heading?.data?.lossless).toEqual({ after: '  \n', before: '\n', close: '', open: '# ' });
    expect(quote?.data?.lossless).toEqual({ after: '\n', before: '\n', close: '', open: '> ' });
    expect(code?.data?.lossless).toEqual({ after: '\n', before: '\n', raw: '```js\ncode  \n```' });
    const headingText = heading?.type === 'heading' ? heading.children.at(0) : undefined;
    expect(headingText?.data?.lossless).toEqual({ after: '', before: '', raw: 'Title' });
  });

  it('keeps a byte order mark in the root', () => {
    const source = '\u{FEFF}# Title\n';
    const tree = parseLossless(source);
    expect(tree.data?.lossless?.before).toBe('\u{FEFF}');
    expect(stringifyLossless(tree)).toBe(source);
  });

  it('keeps a callout title', () => {
    const source = '> [!note] Some *title*\n> body\n';
    const tree = parseLossless(source);
    const [callout] = tree.children;
    expect(callout?.type).toBe('callout');
    const title = callout?.type === 'callout' ? callout.title : [];
    expect(title.every((node) => node.data?.lossless !== undefined)).toBe(true);
    expect(stringifyLossless(tree)).toBe(source);
  });

  it('keeps front matter that is not valid YAML', () => {
    const source = '---\ntitle: [unclosed\n  : : bad\n\tkey: "x\n---\n\nText  \n';
    const tree = parseLossless(source);
    expect(tree.children.at(0)?.data?.lossless?.raw).toBe('---\ntitle: [unclosed\n  : : bad\n\tkey: "x\n---');
    expect(stringifyLossless(tree)).toBe(source);
    expect(editMarkdown(source, trailingSpaces, { lossless: true })).toBe('---\ntitle: [unclosed\n  : : bad\n\tkey: "x\n---\n\nText\n');
  });

  it('cuts overlapping siblings apart', () => {
    for (const source of ['  - ```\n- ```', '[ref]: /url\npara\n===\n[^1]: x\n']) {
      expect(stringifyLossless(parseLossless(source))).toBe(source);
    }
  });

  it('keeps the source of a node whose children have no position', () => {
    const source = '<foo\\+@bar.example.com>';
    const tree = parseLossless(source);
    expect(tree.children.at(0)?.data?.lossless?.raw).toBe(source);
    expect(stringifyLossless(tree)).toBe(source);
  });

  it('writes a changed field', () => {
    const tree = parseLossless('a  \n\n\n\nb\n');
    trailingSpaces(tree);
    consecutiveBlankLines(tree);
    expect(stringifyLossless(tree)).toBe('a\n\nb\n');
  });

  it('throws on a node added after the parse', () => {
    const tree = parseLossless('a\n');
    tree.children.push({ children: [], type: 'paragraph' });
    expect(() => stringifyLossless(tree)).toThrow('A paragraph node has no lossless trivia');
  });
});

describe('editMarkdown with lossless trivia', () => {
  it('removes trailing spaces and keeps hard breaks and code', () => {
    const source = '# Title  \n\nLine one \nhard  \nbreak\t\n\n> quote  \n> \n\n```\ncode  \n```\n\n- item  \n';
    expect(editMarkdown(source, trailingSpaces, { lossless: true }))
      .toBe('# Title\n\nLine one\nhard  \nbreak\n\n> quote\n>\n\n```\ncode  \n```\n\n- item\n');
  });

  it('keeps one blank line and keeps blank lines in code and math', () => {
    const source = '\n\n# Title\n\n\n\nText\n\n\n```\na\n\n\n\nb\n```\n\n\n$$\nx\n\n\ny\n$$\n\n> a\n>\n>\n> b\n\n\n';
    expect(editMarkdown(source, consecutiveBlankLines, { lossless: true }))
      .toBe('\n# Title\n\nText\n\n```\na\n\n\n\nb\n```\n\n$$\nx\n\n\ny\n$$\n\n> a\n>\n> b\n\n');
  });

  it('edits only the fields that changed', () => {
    const edits = collectMarkdownEdits('a  \nb\n\n\nc\n', (tree) => {
      const [, second] = tree.children;
      if (second !== undefined) {
        losslessOf(second).before = '\n';
      }
    }, { lossless: true });
    expect(edits).toEqual([{ end: 8, start: 6, text: '\n' }]);
  });

  it('keeps a node whose trivia was dropped and empties a dropped field', () => {
    expect(editMarkdown('# Title\n', (tree) => {
      const [heading] = tree.children;
      delete ensureNonNullable(heading?.data, 'the heading data').lossless;
    }, { lossless: true })).toBe('# Title\n');
    expect(editMarkdown('# Title\n', (tree) => {
      const [heading] = tree.children;
      const text = heading?.type === 'heading' ? heading.children.at(0) : undefined;
      delete ensureNonNullable(text?.data?.lossless, 'the text trivia').raw;
    }, { lossless: true })).toBe('# \n');
  });
});

describe('stringifyLossless', () => {
  it('writes a node with no open, close or raw from its parts alone', () => {
    const tree = parseLossless('# Title\n');
    const [heading] = tree.children;
    const headingTrivia = ensureNonNullable(heading?.data?.lossless, 'the heading trivia');
    delete headingTrivia.open;
    delete headingTrivia.close;
    const text = heading?.type === 'heading' ? heading.children.at(0) : undefined;
    delete ensureNonNullable(text?.data?.lossless, 'the text trivia').raw;
    expect(stringifyLossless(tree)).toBe('\n');
  });
});

describe('parseLossless on the corpora', { timeout: CORPUS_TEST_TIMEOUT_MS }, () => {
  const documents = corpus();
  const variants = [
    ...documents,
    ...documents.map((document) => document.replaceAll('\n', '\r\n')),
    ...documents.map((document) => document.trimEnd())
  ];

  it('gives every document back byte for byte, with LF, CRLF and no final line ending', () => {
    const failing = variants.filter((document) => stringifyLossless(parseLossless(document)) !== document);
    expect(failing).toEqual([]);
  });

  it('owns every byte exactly once', () => {
    const failing = documents.filter((document) => {
      const ranges: LosslessRange[] = [];
      const fieldsByNode = addLosslessTrivia(parseMdast(document), document);
      for (const fields of fieldsByNode.values()) {
        ranges.push(...fields.values());
      }
      ranges.sort((left, right) => left.start - right.start || left.end - right.end);
      let offset = 0;
      for (const range of ranges) {
        if (range.start !== offset) {
          return true;
        }
        offset = range.end;
      }
      return offset !== document.length;
    });
    expect(failing).toEqual([]);
  });

  it('leaves the tree plain mdast: only data is added', () => {
    const failing = documents.filter((document) => JSON.stringify(stripData(parseLossless(document))) !== JSON.stringify(stripData(parseMdast(document))));
    expect(failing).toEqual([]);
  });

  it('changes only whitespace outside code, math and front matter when both Linter rules run', () => {
    const failing = documents.filter((document) => {
      const edits = collectMarkdownEdits(document, (tree) => {
        trailingSpaces(tree);
        consecutiveBlankLines(tree);
      }, { lossless: true });
      const tree = parseMdast(document);
      const verbatim = nodesOf(tree).filter((node) => VERBATIM_LEAVES.has(node.type));
      return edits.some((edit) => {
        const original = document.slice(edit.start, edit.end);
        // A blank line in a quote is its `>` mark and whitespace.
        const isWhitespaceOnly = original.replaceAll(/[\s>]/gu, '') === edit.text.replaceAll(/[\s>]/gu, '');
        const isInsideVerbatim = verbatim.some((node) => (node.position?.start.offset ?? 0) < edit.end && edit.start < (node.position?.end.offset ?? 0));
        return !isWhitespaceOnly || isInsideVerbatim;
      });
    });
    expect(failing).toEqual([]);
  });

  it('keeps the tree shape when both Linter rules run', () => {
    const failing = documents.filter((document) => {
      const edited = editMarkdown(document, (tree) => {
        trailingSpaces(tree);
        consecutiveBlankLines(tree);
      }, { lossless: true });
      return JSON.stringify(shapeOf(parseMdast(edited))) !== JSON.stringify(shapeOf(parseMdast(document)));
    });
    expect(failing).toEqual([]);
  });
});
