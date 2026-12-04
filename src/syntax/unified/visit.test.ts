import type {
  Heading,
  Nodes,
  Parents,
  Root
} from 'mdast';

import {
  CONTINUE,
  SKIP,
  visit
} from 'unist-util-visit';
import {
  describe,
  expect,
  expectTypeOf,
  it
} from 'vitest';

import type { MarkdownTransform } from './edit.ts';
import type {
  BlockId,
  Callout,
  Embed,
  Highlight,
  InlineFootnote,
  InlineMath,
  InternalLink,
  MathBlock,
  ObsidianComment,
  ObsidianCommentBlock,
  Tag
} from './mdast.ts';

import { editMarkdown } from './edit.ts';
import { parseMdast } from './mdast.ts';

const EVERY_OBSIDIAN_NODE = [
  '---',
  'a: 1',
  '---',
  '',
  '> [!note] Title',
  '> body ==mark== #tag [[link]] ![[embed]] $x$ ^[inline] %%c%% ^block',
  '',
  '$$',
  'y',
  '$$',
  '',
  '%%',
  'comment block',
  '%%',
  ''
].join('\n');

describe('unist-util-visit over parseMdast trees', () => {
  it('reaches every Obsidian node type', () => {
    const types = new Set<string>();
    visit(parseMdast(EVERY_OBSIDIAN_NODE), (node) => {
      types.add(node.type);
    });
    expect([...types]).toEqual(expect.arrayContaining([
      'blockId',
      'callout',
      'embed',
      'highlight',
      'inlineFootnote',
      'inlineMath',
      'internalLink',
      'math',
      'obsidianComment',
      'obsidianCommentBlock',
      'tag'
    ]));
  });

  it('narrows the node by its type test', () => {
    const tree = parseMdast(EVERY_OBSIDIAN_NODE);
    visit(tree, 'blockId', (node) => expectTypeOf(node).toEqualTypeOf<BlockId>());
    visit(tree, 'callout', (node) => expectTypeOf(node).toEqualTypeOf<Callout>());
    visit(tree, 'embed', (node) => expectTypeOf(node).toEqualTypeOf<Embed>());
    visit(tree, 'highlight', (node) => expectTypeOf(node).toEqualTypeOf<Highlight>());
    visit(tree, 'inlineFootnote', (node) => expectTypeOf(node).toEqualTypeOf<InlineFootnote>());
    visit(tree, 'inlineMath', (node) => expectTypeOf(node).toEqualTypeOf<InlineMath>());
    visit(tree, 'internalLink', (node, _index, parent) => {
      expectTypeOf(node).toEqualTypeOf<InternalLink>();
      expectTypeOf(parent).toExtend<Parents | undefined>();
    });
    visit(tree, 'math', (node) => expectTypeOf(node).toEqualTypeOf<MathBlock>());
    visit(tree, 'obsidianComment', (node) => expectTypeOf(node).toEqualTypeOf<ObsidianComment>());
    visit(tree, 'obsidianCommentBlock', (node) => expectTypeOf(node).toEqualTypeOf<ObsidianCommentBlock>());
    visit(tree, 'tag', (node) => expectTypeOf(node).toEqualTypeOf<Tag>());
    // A list of types does not narrow: the node stays any node of the tree.
    visit(tree, ['linkReference', 'imageReference'], (node) => expectTypeOf(node).toEqualTypeOf<Nodes>());
  });
});

describe('editMarkdown with unist-util-visit', () => {
  it('renames a footnote id only where it is a footnote', () => {
    const note = [
      'Text[^1] and `[^1]` and $[^1]$ and %% [^1] %%',
      '',
      '```',
      '[^1]',
      '```',
      '',
      '[^1]: The note.',
      ''
    ].join('\n');
    const edited = editMarkdown(note, (tree, editor) => {
      visit(tree, (node) => {
        if ((node.type !== 'footnoteReference' && node.type !== 'footnoteDefinition') || node.identifier !== '1') {
          return;
        }

        node.identifier = '3';
        node.label = '3';
        editor.rewrite(node);
      });
    });
    expect(edited).toBe(note.replace('Text[^1]', 'Text[^3]').replace('[^1]: The', '[^3]: The'));
  });

  it('unwraps the uses of a link reference definition in a note with comments, and removes it', () => {
    const note = [
      'See [the *docs*][ref] and ![logo][ref] and [ref].',
      '',
      '%% [ref] stays in the comment %%',
      '',
      '[ref]: https://example.com',
      '',
      'End.',
      ''
    ].join('\n');
    const edited = editMarkdown(note, (tree, editor) => {
      // Detached, as a callback is often passed on.
      const { sourceOf } = editor;
      visit(tree, (node) => {
        if ((node.type === 'linkReference' || node.type === 'imageReference') && node.identifier === 'ref') {
          editor.replace(node, node.type === 'imageReference' ? node.alt ?? '' : node.children.map((child) => sourceOf(child)).join(''));
          return SKIP;
        }
        if (node.type === 'definition' && node.identifier === 'ref') {
          editor.remove(node);
        }
        return CONTINUE;
      });
    });
    expect(edited).toBe([
      'See the *docs* and logo and ref.',
      '',
      '%% [ref] stays in the comment %%',
      '',
      'End.',
      ''
    ].join('\n'));
  });

  it('runs the Linter rule emphasis-style: underscores become asterisks, code and comments stay', () => {
    const note = 'An _a_ and *b* and `_c_` and %% _d_ %% and __e__.\n';
    const edited = editMarkdown(note, (tree, editor) => {
      visit(tree, 'emphasis', (node) => {
        if (!editor.sourceOf(node).startsWith('_')) {
          return;
        }

        const start = node.position?.start.offset ?? 0;
        const end = node.position?.end.offset ?? 0;
        editor.replaceRange(start, start + 1, '*');
        editor.replaceRange(end - 1, end, '*');
      });
    });
    expect(edited).toBe('An *a* and *b* and `_c_` and %% _d_ %% and __e__.\n');
  });

  it('runs the Linter rule header-increment: a heading goes at most one level below the one before', () => {
    const note = '# One\n\n### __Three__\n\n#### Four\n\n## Two\n';
    const edited = editMarkdown(note, (tree, editor) => {
      let last = 0;
      visit(tree, 'heading', (node: Heading) => {
        const depth = Math.min(node.depth, last + 1) as Heading['depth'];
        if (depth !== node.depth) {
          node.depth = depth;
          editor.rewrite(node);
        }
        last = depth;
      });
    });
    expect(edited).toBe('# One\n\n## __Three__\n\n### Four\n\n## Two\n');
  });

  it('runs several rules in one walk, each case narrowed by a switch on the type', () => {
    const edited = editMarkdown('# A #draft [[old]]\n', (tree, editor) => {
      visit(tree, (node) => {
        switch (node.type) {
          case 'internalLink': {
            node.path = 'new';
            editor.rewrite(node);
            break;
          }
          case 'tag': {
            editor.replace(node, '#done');
            break;
          }
          default: {
            break;
          }
        }
      });
    });
    expect(edited).toBe('# A #done [[new]]\n');
  });

  it('throws when two independent rules edit the same node in one pass', () => {
    expect(() =>
      editMarkdown('# A\n', (tree, editor) => {
        visit(tree, 'heading', (node) => {
          editor.replace(node, '## A');
          editor.replace(node, '### A');
        });
      })
    ).toThrow();
  });

  it('runs independent rules one pass each, the later on the earlier one\'s result', () => {
    const rules: MarkdownTransform[] = [
      (tree: Root, editor): void => {
        visit(tree, 'heading', (node) => {
          node.depth = 2;
          editor.rewrite(node);
        });
      },
      (tree, editor): void => {
        visit(tree, 'heading', (node) => {
          editor.insertAfter(node, { children: [{ type: 'text', value: 'after' }], type: 'paragraph' });
        });
      }
    ];
    let note = '# A\n';
    for (const rule of rules) {
      note = editMarkdown(note, rule);
    }
    expect(note).toBe('## A\n\nafter\n');
  });
});
