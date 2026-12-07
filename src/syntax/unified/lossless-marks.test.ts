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
  LosslessBullet,
  LosslessMarks
} from './lossless-marks.ts';
import type { LosslessTrivia } from './lossless.ts';

import {
  CORPUS_TEST_TIMEOUT_MS,
  readOracleFile,
  specOracleFileName,
  workerMetadataOracleFileName
} from '../../oracle/oracle-location.ts';
import { ensureNonNullable } from '../../shared/ensure-non-nullable.ts';
import { CONFORMANCE_CASES } from '../conformance.ts';
import { editMarkdown } from './edit.ts';
import {
  readLosslessMarks,
  writeLosslessMarks
} from './lossless-marks.ts';
import {
  parseLossless,
  stringifyLossless
} from './lossless.ts';
import { parseMdast } from './mdast.ts';

const NEXT_BULLET: Readonly<Record<LosslessBullet, LosslessBullet>> = { '-': '*', '*': '+', '+': '-' };

interface CorpusChange {
  readonly change: (tree: Root) => void;
  readonly name: string;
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

function edit(source: string, change: (tree: Root) => void): string {
  return editMarkdown(source, change, { lossless: true });
}

function marksOf(tree: Root): (LosslessMarks | null)[] {
  return nodesOf(tree).map((node) => readLosslessMarks(node));
}

function nodesOf(node: Nodes): Nodes[] {
  if (node.data?.lossless?.raw !== undefined) {
    return [node];
  }
  const title = node.type === 'callout' ? node.title : [];
  const children = 'children' in node ? node.children : [];
  return [node, ...[...title, ...children].flatMap((child) => nodesOf(child))];
}

function shapeOf(node: Nodes): unknown {
  const title = node.type === 'callout' ? node.title : [];
  const children = 'children' in node ? node.children : [];
  return [node.type, [...title, ...children].map((child) => shapeOf(child))];
}

function triviaOf(node: Nodes | undefined): LosslessTrivia {
  return ensureNonNullable(node?.data?.lossless, 'the trivia');
}

// Writes the marks, or leaves the node as it is when the write is refused as one that would change its meaning.
function tryWrite(node: Nodes, marks: LosslessMarks): void {
  try {
    writeLosslessMarks(node, marks);
  } catch {
    // Refused.
  }
}

// Each change writes marks the way a Linter rule would, to every node it applies to, and skips a node whose write is refused.
const CORPUS_CHANGES: readonly CorpusChange[] = [
  {
    change: (tree): void => {
      // A list's items share one bullet, so a list changes as a whole or not at all.
      for (const list of nodesOf(tree)) {
        if (list.type !== 'list') {
          continue;
        }
        const saved = list.children.map((item) => ({ ...item.data?.lossless }));
        try {
          for (const item of list.children) {
            const marks = readLosslessMarks(item);
            if (marks?.type === 'bullet') {
              writeLosslessMarks(item, { bullet: NEXT_BULLET[marks.bullet], type: 'bullet' });
            }
          }
        } catch {
          for (const [index, item] of list.children.entries()) {
            Object.assign(ensureNonNullable(item.data?.lossless, 'the item trivia'), saved[index]);
          }
        }
      }
    },
    name: 'every bullet list moved on to the next bullet character'
  },
  {
    change: (tree): void => {
      for (const node of nodesOf(tree)) {
        const marks = readLosslessMarks(node);
        if (marks?.type === 'ordered') {
          tryWrite(node, { ...marks, delimiter: marks.delimiter === '.' ? ')' : '.' });
        }
      }
    },
    name: 'every ordered delimiter swapped'
  },
  {
    change: (tree): void => {
      for (const node of nodesOf(tree)) {
        const marks = readLosslessMarks(node);
        if (marks?.type === 'atxHeading' && node.type === 'heading') {
          tryWrite(node, { closingHashes: marks.closingHashes === '' ? '#'.repeat(node.depth) : '', type: 'atxHeading' });
        }
      }
    },
    name: 'closing hashes added where missing and removed where present'
  },
  {
    change: (tree): void => {
      for (const node of nodesOf(tree)) {
        const marks = readLosslessMarks(node);
        if (marks?.type === 'setextHeading') {
          tryWrite(node, { type: 'setextHeading', underline: marks.underline.charAt(0).repeat(3) });
        }
      }
    },
    name: 'every setext underline three characters long'
  },
  {
    change: (tree): void => {
      for (const node of nodesOf(tree)) {
        const marks = readLosslessMarks(node);
        if (marks?.type === 'fence') {
          tryWrite(node, { ...marks, length: marks.length + 1 });
        }
      }
    },
    name: 'every fence one character longer'
  }
];

describe('readLosslessMarks', () => {
  it('reads list markers', () => {
    const tree = parseLossless('- a\n\n* b\n\n+ c\n\n01. d\n\n2) e\n');
    expect(tree.children.map((list) => readLosslessMarks(ensureNonNullable('children' in list ? list.children.at(0) : undefined, 'the item')))).toEqual([
      { bullet: '-', type: 'bullet' },
      { bullet: '*', type: 'bullet' },
      { bullet: '+', type: 'bullet' },
      { delimiter: '.', number: '01', type: 'ordered' },
      { delimiter: ')', number: '2', type: 'ordered' }
    ]);
  });

  it('reads headings, emphasis and fences', () => {
    const tree = parseLossless('# A ##\n\n## B\n\nC\n===\n\n*d* __e__\n\n~~~~js\nf\n~~~~\n\n    g\n');
    expect(marksOf(tree).filter((marks) => marks !== null)).toEqual([
      { closingHashes: '##', type: 'atxHeading' },
      { closingHashes: '', type: 'atxHeading' },
      { type: 'setextHeading', underline: '===' },
      { marker: '*', type: 'emphasis' },
      { marker: '_', type: 'emphasis' },
      { character: '~', length: 4, type: 'fence' }
    ]);
  });

  it('gives nothing for a node with no named marks or no trivia', () => {
    expect(readLosslessMarks({ children: [], type: 'paragraph' })).toBeNull();
    const [paragraph, heading] = parseLossless('a\n\n# #\n').children;
    expect(readLosslessMarks(ensureNonNullable(paragraph, 'the paragraph'))).toBeNull();
    // An empty heading keeps its closing hashes in its open, where they cannot be told from the opening ones.
    expect(readLosslessMarks(ensureNonNullable(heading, 'the empty heading'))).toBeNull();
  });
});

describe('writeLosslessMarks', () => {
  it('writes list markers and keeps the space after them', () => {
    expect(edit('-  a\n-\n  b\n-\n\n1. c\n2. d\n', (tree) => {
      for (const node of nodesOf(tree)) {
        const marks = readLosslessMarks(node);
        if (marks?.type === 'bullet') {
          writeLosslessMarks(node, { bullet: '*', type: 'bullet' });
        } else if (marks?.type === 'ordered') {
          writeLosslessMarks(node, { delimiter: ')', number: '7', type: 'ordered' });
        }
      }
    })).toBe('*  a\n*\n  b\n*\n\n7) c\n7) d\n');
  });

  it('writes closing hashes and keeps the spaces before them', () => {
    expect(edit('# A   ##\n\n## B\n\n### C ###\n', (tree) => {
      const [first, second, third] = tree.children.map((node) => ensureNonNullable(node, 'the heading'));
      writeLosslessMarks(ensureNonNullable(first, 'A'), { closingHashes: '#', type: 'atxHeading' });
      writeLosslessMarks(ensureNonNullable(second, 'B'), { closingHashes: '##', type: 'atxHeading' });
      writeLosslessMarks(ensureNonNullable(third, 'C'), { closingHashes: '', type: 'atxHeading' });
    })).toBe('# A   #\n\n## B ##\n\n### C\n');
  });

  it('writes a setext underline in a quote and refuses another character', () => {
    expect(edit('> T\n> =\n', (tree) => {
      for (const node of nodesOf(tree)) {
        if (readLosslessMarks(node)?.type !== 'setextHeading') {
          continue;
        }

        writeLosslessMarks(node, { type: 'setextHeading', underline: '=====' });
        expect(() => {
          writeLosslessMarks(node, { type: 'setextHeading', underline: '---' });
        }).toThrow('its character sets the depth');
      }
    })).toBe('> T\n> =====\n');
  });

  it('writes emphasis and strong markers', () => {
    expect(edit('*a* and **b**\n', (tree) => {
      for (const node of nodesOf(tree)) {
        if (readLosslessMarks(node)?.type === 'emphasis') {
          writeLosslessMarks(node, { marker: '_', type: 'emphasis' });
        }
      }
    })).toBe('_a_ and __b__\n');
  });

  it('writes both fences and keeps the info string, the prefixes, a longer closing fence and an unclosed block', () => {
    const source = '> ```js\n> x\n> ```  \n\n- ~~~\n  y\n  ~~~~~\n\n```\nunclosed\n';
    expect(edit(source, (tree) => {
      for (const node of nodesOf(tree)) {
        const marks = readLosslessMarks(node);
        if (marks?.type === 'fence') {
          writeLosslessMarks(node, { character: marks.character === '`' ? '~' : '`', length: 5, type: 'fence' });
        }
      }
    })).toBe('> ~~~~~js\n> x\n> ~~~~~  \n\n- `````\n  y\n  ```````\n\n~~~~~\nunclosed\n');
  });

  it('refuses a fence a code line would close, or a backtick fence before a backtick', () => {
    const [code] = parseLossless('~~~~\n~~~\n~~~~\n').children;
    expect(() => {
      writeLosslessMarks(ensureNonNullable(code, 'the code'), { character: '~', length: 3, type: 'fence' });
    }).toThrow('would close');
    expect(() => {
      writeLosslessMarks(ensureNonNullable(code, 'the code'), { character: '~', length: 2, type: 'fence' });
    }).toThrow('shorter than 3');
    const [info] = parseLossless('~~~ a`b\nx\n~~~\n').children;
    expect(() => {
      writeLosslessMarks(ensureNonNullable(info, 'the code'), { character: '`', length: 3, type: 'fence' });
    }).toThrow('info string');
  });

  it('writes the opening fence of a block that has no other line or no closing fence', () => {
    for (const [source, expected] of [['```', '~~~~'], ['````\na\n```', '~~~~\na\n```'], ['```\na\n~~~', '~~~~\na\n~~~']]) {
      expect(edit(ensureNonNullable(source, 'the source'), (tree) => {
        writeLosslessMarks(ensureNonNullable(tree.children.at(0), 'the code'), { character: '~', length: 4, type: 'fence' });
      })).toBe(expected);
    }
  });

  it('reads nothing from text that no longer holds the marks', () => {
    const tree = parseLossless('- a\n\n# B\n\nC\n=\n\n*d*\n\n```\ne\n```\n');
    const [list, atx, setext, paragraph, code] = tree.children;
    const item = ensureNonNullable(list?.type === 'list' ? list.children.at(0) : undefined, 'the item');
    const emphasis = ensureNonNullable(paragraph?.type === 'paragraph' ? paragraph.children.at(0) : undefined, 'the emphasis');
    triviaOf(item).open = 'x ';
    triviaOf(atx).close = 'x';
    triviaOf(setext).close = '';
    triviaOf(emphasis).close = '_';
    delete triviaOf(code).raw;
    for (const node of [item, atx, setext, emphasis, code]) {
      expect(readLosslessMarks(ensureNonNullable(node, 'the node'))).toBeNull();
    }
    delete triviaOf(atx).open;
    delete triviaOf(item).open;
    expect(readLosslessMarks(item)).toBeNull();
    expect(readLosslessMarks(ensureNonNullable(atx, 'the heading'))).toBeNull();
  });

  it('refuses marks of another kind and marks that are not valid', () => {
    const tree = parseLossless('- a\n\n# B\n\n1. c\n');
    const [bulletList, heading, orderedList] = tree.children;
    const bulletItem = ensureNonNullable(bulletList?.type === 'list' ? bulletList.children.at(0) : undefined, 'the bullet item');
    const orderedItem = ensureNonNullable(orderedList?.type === 'list' ? orderedList.children.at(0) : undefined, 'the ordered item');
    expect(() => {
      writeLosslessMarks(bulletItem, { delimiter: '.', number: '1', type: 'ordered' });
    }).toThrow('A listItem node has no ordered marks.');
    expect(() => {
      writeLosslessMarks(bulletItem, { bullet: '#' as LosslessBullet, type: 'bullet' });
    }).toThrow('is not a bullet');
    expect(() => {
      writeLosslessMarks(orderedItem, { delimiter: '.', number: '1234567890', type: 'ordered' });
    }).toThrow('is not 1 to 9 digits');
    expect(() => {
      writeLosslessMarks(orderedItem, { delimiter: ':' as ')', number: '1', type: 'ordered' });
    }).toThrow('is not an ordered list delimiter');
    expect(() => {
      writeLosslessMarks(ensureNonNullable(heading, 'the heading'), { closingHashes: '#x', type: 'atxHeading' });
    }).toThrow('are not a run of #');
  });
});

describe('lossless marks on the corpora', { timeout: CORPUS_TEST_TIMEOUT_MS }, () => {
  const documents = corpus();

  it('reads marks that, written back unchanged, change no byte', () => {
    let count = 0;
    const failing = documents.filter((document) => {
      const tree = parseLossless(document);
      for (const node of nodesOf(tree)) {
        const marks = readLosslessMarks(node);
        if (marks === null) {
          continue;
        }

        count++;
        writeLosslessMarks(node, marks);
      }
      return stringifyLossless(tree) !== document;
    });
    expect(failing).toEqual([]);
    expect(count).toBeGreaterThan(1000);
  });

  for (const { change, name } of CORPUS_CHANGES) {
    it(`keeps the tree shape and reads back the written marks: ${name}`, () => {
      const failing = documents.filter((document) => {
        let expected: (LosslessMarks | null)[] = [];
        const edited = editMarkdown(document, (tree) => {
          change(tree);
          expected = marksOf(tree);
        }, { lossless: true });
        return JSON.stringify(shapeOf(parseMdast(edited))) !== JSON.stringify(shapeOf(parseMdast(document)))
          || JSON.stringify(marksOf(parseLossless(edited))) !== JSON.stringify(expected);
      });
      expect(failing).toEqual([]);
    });
  }
});
