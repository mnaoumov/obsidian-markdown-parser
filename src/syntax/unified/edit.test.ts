import type {
  Heading,
  Nodes,
  Paragraph,
  PhrasingContent,
  Root
} from 'mdast';

import {
  describe,
  expect,
  it
} from 'vitest';

import type { SpecOracleFile } from '../../oracle/spec/spec-oracle-file.ts';
import type { WorkerMetadataOracleFile } from '../../oracle/spec/worker-metadata.ts';
import type { MarkdownTransform } from './edit.ts';
import type { InternalLink } from './mdast.ts';

import {
  CORPUS_TEST_TIMEOUT_MS,
  readOracleFile,
  specOracleFileName,
  workerMetadataOracleFileName
} from '../../oracle/oracle-location.ts';
import { CONFORMANCE_CASES } from '../conformance.ts';
import {
  applyTextEdits,
  collectMarkdownEdits,
  editMarkdown
} from './edit.ts';
import { parseMdast } from './mdast.ts';

interface NodeLike<Type> {
  readonly type: Type;
}

type NodeOfType<Type extends Nodes['type']> = Extract<Nodes, NodeLike<Type>>;

// A note whose every spelling the writer would change.
const ODD_NOTE = [
  'Title',
  '=====',
  '',
  '',
  '* __a__  ',
  '  [[old]] and #draft',
  '* b &amp; c',
  '',
  '>quote *x*',
  'lazy',
  '',
  '1) one',
  '1) two',
  '***',
  ''
].join('\n');

function allOf<Type extends Nodes['type']>(tree: Nodes, type: Type): NodeOfType<Type>[] {
  return nodesOf(tree).filter((node): node is NodeOfType<Type> => node.type === type);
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

function firstOf<Type extends Nodes['type']>(tree: Nodes, type: Type, index = 0): NodeOfType<Type> {
  const node = allOf(tree, type)[index];
  if (node === undefined) {
    throw new Error(`No ${type} node.`);
  }
  return node;
}

function nodesOf(node: Nodes): Nodes[] {
  const title = node.type === 'callout' ? node.title : [];
  const children = 'children' in node ? node.children : [];
  return [node, ...[...title, ...children].flatMap((child) => nodesOf(child))];
}

function paragraph(...children: PhrasingContent[]): Paragraph {
  return { children, type: 'paragraph' };
}

function shapeOf(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => shapeOf(item));
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'position').map(([key, field]) => [key, shapeOf(field)]));
}

function text(value: string): PhrasingContent {
  return { type: 'text', value };
}

describe('editMarkdown', () => {
  it('gives the source back when nothing is changed', () => {
    expect(editMarkdown(ODD_NOTE, () => undefined)).toBe(ODD_NOTE);
  });

  it('leaves a node that did not change alone', () => {
    const edits = collectMarkdownEdits(ODD_NOTE, (tree, editor) => {
      for (const child of tree.children) {
        editor.rewrite(child);
      }
    });
    expect(edits).toEqual([]);
  });

  it('keeps every byte outside a rewritten node', () => {
    const edited = editMarkdown(ODD_NOTE, (tree, editor) => {
      const link = firstOf(tree, 'internalLink');
      link.path = 'new';
      link.alias = 'New';
      editor.rewrite(link);
      const tag = firstOf(tree, 'tag');
      tag.name = 'done';
      editor.rewrite(tag);
    });
    expect(edited).toBe(ODD_NOTE.replace('[[old]]', '[[new|New]]').replace('#draft', '#done'));
  });

  it('keeps the source of the parts of a rewritten node that did not change', () => {
    const edited = editMarkdown('x\n\n## __a__ &amp; `` b `` [[c]]\n\n* y', (tree, editor) => {
      const heading = firstOf(tree, 'heading');
      heading.depth = 3;
      editor.rewrite(heading);
    });
    expect(edited).toBe('x\n\n### __a__ &amp; `` b `` [[c]]\n\n* y');
  });

  it('keeps the source of the children of a rewritten callout', () => {
    const edited = editMarkdown('> [!note] __T__\n> * a\n>   b\n', (tree, editor) => {
      const callout = firstOf(tree, 'callout');
      callout.calloutType = 'tip';
      editor.rewrite(callout);
    });
    expect(edited).toBe('> [!tip] __T__\n> * a\n>   b\n');
  });

  it('keeps the children of a rewritten task item, and its marker', () => {
    const edited = editMarkdown('* [ ] __a__\n* [ ] b\n', (tree, editor) => {
      const item = firstOf(tree, 'listItem', 1);
      item.task = 'x';
      editor.rewrite(item);
      const [first] = firstOf(tree, 'listItem').children;
      if (first?.type === 'paragraph') {
        editor.replace(first, paragraph(text('c')));
      }
    });
    expect(edited).toBe('* [ ] c\n* [x] b\n');
  });

  it('writes an ordered item with its own number', () => {
    const edited = editMarkdown('3) a\n4) b', (tree, editor) => {
      const item = firstOf(tree, 'listItem', 1);
      item.task = '?';
      editor.rewrite(item);
      editor.insertAfter(item, { children: [paragraph(text('c'))], type: 'listItem' });
    });
    expect(edited).toBe('3) a\n4) [?] b\n5) c');
  });

  it('keeps the line endings and the byte order mark', () => {
    const edited = editMarkdown('\u{FEFF}# a\r\n\r\nb\r\n', (tree, editor) => {
      editor.insertAfter(firstOf(tree, 'heading'), paragraph(text('c')));
    });
    expect(edited).toBe('\u{FEFF}# a\r\n\r\nc\r\n\r\nb\r\n');
  });

  it.each<[string, string, MarkdownTransform, string]>([
    [
      'replaces a block by several in a quote',
      '> - a\n>   b',
      (tree, editor): void => {
        editor.replace(firstOf(tree, 'paragraph'), [paragraph(text('c')), { type: 'code', value: 'd\n\ne' }]);
      },
      '> - c\n>\n>   ```\n>   d\n>\n>   e\n>   ```'
    ],
    [
      'puts a blank line around a paragraph that replaces a heading',
      'a\n# b\nc',
      (tree, editor): void => {
        editor.replace(firstOf(tree, 'heading'), paragraph(text('d')));
      },
      'a\n\nd\n\nc'
    ],
    [
      'inserts a block after a tight one',
      '# a\nb',
      (tree, editor): void => {
        editor.insertAfter(firstOf(tree, 'heading'), paragraph(text('c')));
      },
      '# a\n\nc\n\nb'
    ],
    [
      'inserts a block before a tight one',
      '# a\nb',
      (tree, editor): void => {
        editor.insertBefore(firstOf(tree, 'paragraph'), paragraph(text('c')));
      },
      '# a\n\nc\n\nb'
    ],
    [
      'inserts a block before the first and after the last',
      'a',
      (tree, editor): void => {
        editor.insertBefore(firstOf(tree, 'paragraph'), { type: 'thematicBreak' });
        editor.insertAfter(firstOf(tree, 'paragraph'), { type: 'thematicBreak' });
      },
      '***\n\na\n\n---'
    ],
    [
      'inserts items into a tight list',
      '+ a\n+ b',
      (tree, editor): void => {
        editor.insertBefore(firstOf(tree, 'listItem'), { children: [paragraph(text('c'))], type: 'listItem' });
        editor.insertAfter(firstOf(tree, 'listItem'), [
          { children: [paragraph(text('d'))], type: 'listItem' },
          { children: [paragraph(text('e'))], type: 'listItem' }
        ]);
      },
      '+ c\n+ a\n+ d\n+ e\n+ b'
    ],
    [
      'inserts an item into a loose list',
      '- a\n\n- b',
      (tree, editor): void => {
        editor.insertAfter(firstOf(tree, 'listItem', 1), { children: [paragraph(text('c'))], type: 'listItem' });
      },
      '- a\n\n- b\n\n- c'
    ],
    [
      'inserts a table row',
      '|a|b|\n|-|-|\n|c|d|',
      (tree, editor): void => {
        editor.insertAfter(firstOf(tree, 'tableRow', 1), {
          children: [{ children: [text('e|f')], type: 'tableCell' }, { children: [], type: 'tableCell' }],
          type: 'tableRow'
        });
      },
      '|a|b|\n|-|-|\n|c|d|\n| e\\|f |   |'
    ],
    [
      'escapes an alias in a table cell',
      '|a|\n|-|\n|[[b]]|',
      (tree, editor): void => {
        const link = firstOf(tree, 'internalLink');
        link.alias = 'c';
        editor.rewrite(link);
      },
      '|a|\n|-|\n|[[b\\|c]]|'
    ],
    [
      'writes text in the middle of a line without escapes that only a line start needs',
      'a [[b]] c',
      (tree, editor): void => {
        editor.replace(firstOf(tree, 'internalLink'), text('1. d'));
      },
      'a 1. d c'
    ],
    [
      'escapes text at a line start',
      '[[b]] c',
      (tree, editor): void => {
        editor.replace(firstOf(tree, 'internalLink'), text('1. d'));
      },
      '1\\. d c'
    ],
    [
      'escapes text at the start of a later line of a quote',
      '> a\n> [[b]] c',
      (tree, editor): void => {
        editor.replace(firstOf(tree, 'internalLink'), text('1. d'));
      },
      '> a\n> 1\\. d c'
    ],
    [
      'escapes text in a link',
      '[x ==b==](c)',
      (tree, editor): void => {
        editor.replace(firstOf(tree, 'highlight'), text('y]'));
      },
      '[x y\\]](c)'
    ],
    [
      'inserts inline nodes',
      'a [[b]] c',
      (tree, editor): void => {
        editor.insertBefore(firstOf(tree, 'internalLink'), [{ type: 'inlineCode', value: 'd' }, text(' ')]);
        editor.insertAfter(firstOf(tree, 'internalLink'), { name: 'e', type: 'tag' });
        editor.insertAfter(firstOf(tree, 'internalLink'), []);
        editor.insertBefore(firstOf(tree, 'internalLink'), []);
      },
      'a `d` [[b]]#e c'
    ],
    [
      'inserts markdown verbatim',
      'a [[b]] c',
      (tree, editor): void => {
        const link = firstOf(tree, 'internalLink');
        editor.insertBefore(link, '1');
        editor.insertBefore(link, '2');
        editor.insertAfter(link, '4');
        editor.replace(link, editor.sourceOf(link).toUpperCase());
      },
      'a 12[[B]]4 c'
    ],
    [
      'removes an inline node',
      'a [[b]] c',
      (tree, editor): void => {
        editor.remove(firstOf(tree, 'internalLink'));
      },
      'a  c'
    ],
    [
      'removes a block with its blank lines',
      '> a\n>\n> b\n>\n> c',
      (tree, editor): void => {
        editor.replace(firstOf(tree, 'paragraph', 1), []);
      },
      '> a\n>\n> c'
    ],
    [
      'removes the first block',
      '- a\n\n  b',
      (tree, editor): void => {
        editor.remove(firstOf(tree, 'paragraph'));
      },
      '- b'
    ],
    [
      'removes the last block',
      'a\n\nb\n',
      (tree, editor): void => {
        editor.remove(firstOf(tree, 'paragraph', 1));
      },
      'a\n'
    ],
    [
      'removes a block that is tight to the one before it',
      'a\n# b\n\nc',
      (tree, editor): void => {
        editor.remove(firstOf(tree, 'heading'));
      },
      'a\n\nc'
    ],
    [
      'keeps the blocks around a tight removed one apart',
      'a\n# b\nc',
      (tree, editor): void => {
        editor.remove(firstOf(tree, 'heading'));
      },
      'a\n\nc'
    ],
    [
      'removes an item, and the list with its only item',
      '- a\n- b\n\ntext\n\n1. c\n\n> d',
      (tree, editor): void => {
        editor.remove(firstOf(tree, 'listItem', 1));
        editor.remove(firstOf(tree, 'listItem', 2));
        editor.remove(firstOf(firstOf(tree, 'blockquote'), 'paragraph'));
      },
      '- a\n\ntext\n\n> '
    ],
    [
      'wraps the children of a node in a node of another type',
      'a __b *c*__ d',
      (tree, editor): void => {
        const strong = firstOf(tree, 'strong');
        editor.replace(strong, { children: strong.children, type: 'highlight' });
      },
      'a ==b *c*== d'
    ],
    [
      'writes text again whose neighbor changed',
      'a&amp; [[b]]',
      (tree, editor): void => {
        const [block] = tree.children;
        if (block?.type !== 'paragraph') {
          return;
        }

        block.children.push(text('!'));
        block.children.splice(1, 1);
        editor.rewrite(block);
      },
      'a& !'
    ],
    [
      'writes a moved cell link with the escape its new place needs',
      '|a|\n|-|\n|[[b\\|c]]|\n\nd',
      (tree, editor): void => {
        const last = tree.children.at(-1);
        if (last?.type === 'paragraph') {
          editor.replace(last, paragraph(firstOf(tree, 'internalLink')));
        }
      },
      '|a|\n|-|\n|[[b\\|c]]|\n\n[[b|c]]'
    ],
    [
      'writes a lazy line again',
      '> # a\n> b\nc [[d]]',
      (tree, editor): void => {
        const quote = firstOf(tree, 'blockquote');
        quote.children.push({ type: 'thematicBreak' });
        editor.rewrite(quote);
      },
      '> # a\n>\n> b\n> c [[d]]\n>\n> ---'
    ],
    [
      'indents what goes into a footnote definition and an item with code padding',
      'a[^1]\n\n[^1]: b\n\n-     c\n\n-\n  d',
      (tree, editor): void => {
        editor.insertAfter(firstOf(tree, 'paragraph', 1), paragraph(text('e')));
        editor.insertAfter(firstOf(tree, 'code'), paragraph(text('f')));
        editor.insertAfter(firstOf(tree, 'paragraph', 2), paragraph(text('g')));
      },
      'a[^1]\n\n[^1]: b\n\n    e\n\n-     c\n\n  f\n\n-\n  d\n\n  g'
    ]
  ])('%s', (_name, source, transform, expected) => {
    expect(editMarkdown(source, transform)).toBe(expected);
  });

  it('takes the options of the parser and the writer', () => {
    const edited = editMarkdown('[[a]]', (tree, editor) => {
      editor.insertAfter(firstOf(tree, 'paragraph'), { children: [{ children: [paragraph(text('b'))], type: 'listItem' }], type: 'list' });
    }, { parse: { preset: 'commonmark' }, stringify: { bullet: '+' } });
    expect(edited).toBe('[[a]]\n\n+ b');
  });

  it('keeps a blank line of a block in a quote, which carries only the quote mark', () => {
    const edited = editMarkdown('> ```\n>\n> a\n> ```\n>\n> b\n', (tree, editor) => {
      const quote = firstOf(tree, 'blockquote');
      quote.children.push(paragraph(text('c')));
      editor.rewrite(quote);
    });
    expect(edited).toBe('> ```\n>\n> a\n> ```\n>\n> b\n>\n> c\n');
  });

  it('keeps the title of a callout when its content changes', () => {
    const edited = editMarkdown('> [!note] Title *x*\n> body\n', (tree, editor) => {
      const callout = firstOf(tree, 'callout');
      callout.children.push(paragraph(text('more')));
      editor.rewrite(callout);
    });
    expect(edited).toMatchInlineSnapshot(`
      "> [!note] Title *x*
      > body
      >
      > more
      "
    `);
  });

  it('writes the text of a node moved into a table cell, which escapes its pipes there', () => {
    const edited = editMarkdown('**a|b**\n\n| c |\n| - |\n', (tree, editor) => {
      firstOf(tree, 'tableCell').children = [firstOf(tree, 'strong')];
      editor.rewrite(firstOf(tree, 'table'));
    });
    expect(edited).toMatchInlineSnapshot(`
      "**a|b**

      | **a\\|b** |
      | -------- |
      "
    `);
  });

  it('writes a setext heading moved to a level only # writes on one line', () => {
    const edited = editMarkdown('a\nb\n===\n', (tree, editor) => {
      const heading = firstOf(tree, 'heading');
      heading.depth = 3;
      editor.rewrite(heading);
    });
    expect(edited).toMatchInlineSnapshot(`
      "### a&#xA;b
      "
    `);
  });

  it('writes a block id added to a paragraph', () => {
    const edited = editMarkdown('a\n', (tree, editor) => {
      const target = firstOf(tree, 'paragraph');
      target.children.push(text(' '), { type: 'blockId', value: 'id' });
      editor.rewrite(target);
    });
    expect(edited).toMatchInlineSnapshot(`
      "a ^id
      "
    `);
  });

  it.each<[string, MarkdownTransform]>([
    ['overlaps', (tree, editor): void => {
      editor.replace(firstOf(tree, 'paragraph'), 'x');
      editor.replace(firstOf(tree, 'internalLink'), 'y');
    }],
    ['root cannot be edited', (tree, editor): void => {
      editor.rewrite(tree);
    }],
    ['is not a node of the parsed tree', (_tree, editor): void => {
      editor.remove(text('a'));
    }],
    ['table cell cannot be written', (tree, editor): void => {
      editor.replace(firstOf(tree, 'tableCell'), text('a'));
    }],
    ['A text node cannot stand in the place of a paragraph node', (tree, editor): void => {
      editor.replace(firstOf(tree, 'paragraph'), text('a'));
    }],
    ['A paragraph node cannot stand in the place of a internalLink node', (tree, editor): void => {
      editor.replace(firstOf(tree, 'internalLink'), paragraph());
    }],
    ['A paragraph node cannot stand in the place of a tableRow node', (tree, editor): void => {
      editor.insertAfter(firstOf(tree, 'tableRow'), paragraph());
    }],
    ['is not inside the source', (_tree, editor): void => {
      editor.replaceRange(2, 1, '');
    }]
  ])('throws when an edit %s', (message, transform) => {
    expect(() => editMarkdown('a [[b]]\n\n|c|\n|-|', transform)).toThrow(message);
  });
});

describe('applyTextEdits', () => {
  it('applies edits in any order', () => {
    expect(applyTextEdits('abc', [{ end: 3, start: 2, text: 'C' }, { end: 0, start: 0, text: '1' }, { end: 0, start: 0, text: '2' }])).toBe('12abC');
  });

  it('throws on edits that overlap', () => {
    expect(() => applyTextEdits('abc', [{ end: 2, start: 0, text: '' }, { end: 3, start: 1, text: '' }])).toThrow('overlaps');
  });
});

/*
 * The documents in which a changed link or heading, written again, does not read back as the changed tree. See
 * docs/edit.md.
 */
const LINKS_NOT_READ_BACK: readonly string[] = [];
const HEADINGS_NOT_READ_BACK: readonly string[] = [
  // A reference that only its line's indent kept from being a footnote definition.
  '#a#b\n    [^1]: d\n[[a\nb]]\n\\$x$\n===='
];

function headingsChanged(tree: Root): Heading[] {
  const headings = allOf(tree, 'heading');
  for (const heading of headings) {
    heading.depth = heading.depth === 1 ? 2 : 1;
  }
  return headings;
}

function linksChanged(tree: Root): InternalLink[] {
  const links = allOf(tree, 'internalLink');
  for (const link of links) {
    link.path = 'Renamed note';
  }
  return links;
}

function notReadBack(change: (tree: Root) => readonly Nodes[]): string[] {
  return corpus().filter((source) => {
    const expected = parseMdast(source);
    change(expected);
    const edited = editMarkdown(source, (tree, editor) => {
      for (const node of change(tree)) {
        editor.rewrite(node);
      }
    });
    return JSON.stringify(shapeOf(parseMdast(edited))) !== JSON.stringify(shapeOf(expected));
  });
}

describe('editMarkdown on the corpora', { timeout: CORPUS_TEST_TIMEOUT_MS }, () => {
  it('gives every document back byte for byte when nothing changes', () => {
    expect(
      corpus().filter((source) =>
        editMarkdown(source, (tree, editor) => {
          for (const child of tree.children) {
            editor.rewrite(child);
          }
        }) !== source
      )
    ).toEqual([]);
  });

  it('keeps every byte outside a replaced inline node', () => {
    const failures = corpus().filter((source) => {
      const nodes = nodesOf(parseMdast(source)).filter((node) => node.type === 'internalLink' || node.type === 'tag');
      return nodes.some((node) => {
        const start = node.position?.start.offset ?? 0;
        const end = node.position?.end.offset ?? 0;
        const edited = editMarkdown(source, (tree, editor) => {
          const target = nodesOf(tree).find((candidate) => candidate.type === node.type && candidate.position?.start.offset === start);
          editor.replace(target ?? tree, '[[X]]');
        });
        return edited !== `${source.slice(0, start)}[[X]]${source.slice(end)}`;
      });
    });
    expect(failures).toEqual([]);
  });

  it('reads every changed link back as changed', () => {
    expect(notReadBack(linksChanged)).toEqual(LINKS_NOT_READ_BACK);
  });

  it('reads every changed heading back as changed', () => {
    expect(notReadBack(headingsChanged)).toEqual(HEADINGS_NOT_READ_BACK);
  });
});
