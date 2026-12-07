# Editing a note through its tree

`editMarkdown` (`src/syntax/unified/edit.ts`, exported from `@mnaoumov/obsidian-markdown-parser/mdast`) changes a note through its mdast tree and rewrites only what changed. Every other byte stays as written: bullets, emphasis marks, blank lines, line endings. A linter or a link updater can then fix one thing without reformatting the note, which writing the whole tree with [`stringifyMdast`](stringify.md) would do.

```ts
import { editMarkdown } from '@mnaoumov/obsidian-markdown-parser/mdast';

const edited = editMarkdown('Title\n=====\n\n* __see__ [[old]]\n', (tree, editor) => {
  const list = tree.children[1];
  if (list?.type !== 'list') {
    return;
  }
  for (const paragraph of list.children.flatMap((item) => item.children)) {
    if (paragraph.type !== 'paragraph') {
      continue;
    }
    for (const node of paragraph.children) {
      if (node.type === 'internalLink') {
        node.path = 'new';
        editor.rewrite(node);
      }
    }
  }
});
// 'Title\n=====\n\n* __see__ [[new]]\n'
```

The callback gets the tree of `parseMdast` and an editor. It names each change, and changing the tree alone changes nothing.

| Method | What it does |
| --- | --- |
| `rewrite(node)` | Writes a node again after its fields or children were changed. A node that did not change is left alone. |
| `replace(node, content)` | Puts other content in a node's place. |
| `remove(node)` | Removes a node. A block goes with its blank lines, and the only item of a list takes the list with it. |
| `insertBefore(node, content)`, `insertAfter(node, content)` | Inserts content beside a node. |
| `replaceRange(start, end, text)` | Replaces a range of the source. |
| `sourceOf(node)` | Gives the text a node was parsed from. |

The content is a node, a list of nodes, or a string. A string goes in exactly as given.

Two more functions give the steps on their own:

1. `collectMarkdownEdits` gives the changes as `{ start, end, text }` edits, sorted and without overlaps. An editor plugin can send them to CodeMirror as one transaction, so the cursor and the undo history stay right.
2. `applyTextEdits` applies such edits to a text.

Whitespace has no node in mdast, so a rule that edits blank lines or trailing spaces passes `{ lossless: true }`. The tree then carries every byte of the note in `node.data.lossless`, as [lossless.md](lossless.md) describes, and a changed trivia field is written back as an edit of exactly its range.

## Finding nodes with `unist-util-visit`

The tree is standard mdast, so [`unist-util-visit`](https://github.com/syntax-tree/unist-util-visit) walks it, Obsidian nodes included. A type test narrows the node: `visit(tree, 'internalLink', (node) => ...)` gives an `InternalLink`. A list of types, such as `['linkReference', 'imageReference']`, does not narrow it, so for several types check `node.type` in the visitor, as below. Install it beside this package (`npm install unist-util-visit`).

```ts
import { editMarkdown } from '@mnaoumov/obsidian-markdown-parser/mdast';
import { visit } from 'unist-util-visit';

// Rename footnote 1 to 3. The [^1] in code, math and comments is no footnote node, so it stays.
const edited = editMarkdown('Text[^1] and `[^1]`\n\n[^1]: The note.\n', (tree, editor) => {
  visit(tree, (node) => {
    if ((node.type === 'footnoteReference' || node.type === 'footnoteDefinition') && node.identifier === '1') {
      node.identifier = '3';
      node.label = '3';
      editor.rewrite(node);
    }
  });
});
// 'Text[^3] and `[^1]`\n\n[^3]: The note.\n'
```

1. **Order.** The walk goes in document order, a parent before its children. It has no leave handler. Where a rule needs the nodes around one, the third argument is the parent, and `unist-util-visit-parents` gives every ancestor.
2. **Skipping.** Return `SKIP` to leave a node's children out, for example after replacing the node, since an edit inside a replaced node overlaps it and throws.
3. **Code and comments.** Code, math and `%%` comments are literal nodes whose text has no children, so a visitor of links, tags, emphasis or text never reaches inside them.
4. **Several rules in one walk.** Visit every node and `switch` on `node.type`: each `case` narrows the node.
5. **Rules that may edit the same node.** Edits may not overlap, so independent rules that may both change one node run one `editMarkdown` each, each on the one before's result, as ESLint runs its fixes again until none is left.

A visitor map built into `editMarkdown`, as ESLint rules have, was measured and not built. On a 618,000-character note of 19,901 nodes, the parse took 512 ms, one walk 11 ms and ten walks 142 ms, so ten rules sharing one walk save about a fifth of one pass, which the `switch` above gets as well. And the cases above are no shorter with a map than with `visit`.

## How nodes are written

1. **What did not change keeps its source.** In a rewritten node, every child that is the same as before is copied from the source. Changing a heading's level keeps `__bold__` and `&amp;` in it as they are. Text is copied only when the nodes beside it did not change either. List items, table rows and table cells are always written again, but what is inside them is copied.
2. **The place decides the escapes.** In a table cell, the `|` of a link is escaped. `1.` is escaped at the start of a line and left alone in the middle of one.
3. **Containers are kept.** Later lines get the quote marks and indents of the containers around them, and the note's own line ending.
4. **An item keeps its marker.** It gets the bullet or the number of the item it stands for. An item inserted after `4)` gets `5)`; the items after it are not renumbered.
5. **Blocks get the blank lines they need.** A paragraph that replaces a heading right above another paragraph gets a blank line after it, because the two would join.

## Rules for edits

1. **Edits may not overlap.** Replacing a paragraph and a link inside it throws, because one of the two would be lost. Change the link's node and `rewrite` the paragraph instead.
2. Several insertions at one place go in the order they were made.
3. A target must be a node of the tree the callback got. The root cannot be a target.
4. A block cannot stand in the place of text, nor text in the place of a block. Only a row can stand for a row, and an item for an item.
5. A table cell cannot be written as a node, because its range holds a `|`. Edit its children, or give markdown.

## Checked by

`src/syntax/unified/edit.test.ts` runs on the conformance corpus, the worker oracle and the spec examples (4,567 documents):

| Check | Failing documents |
| --- | --- |
| Nothing changed: the document comes back byte for byte | 0 |
| One link or tag replaced: every byte outside it stays | 0 |
| Every internal link renamed: the result parses as the changed tree | 0 |
| Every heading's level changed: the result parses as the changed tree | 1 |

`src/syntax/unified/visit.test.ts` pins the `unist-util-visit` section: the walk reaches and narrows every Obsidian node type, and it runs the footnote rename, a link reference removal in a note with comments, and the Linter rules `emphasis-style` and `header-increment`.

The one failure is a setext heading with an indented line `[^1]: d`. Its indent is all that keeps the line from being a footnote definition, and the writer does not keep that indent.

## Limits

1. A list put right beside another list of the same kind joins it.
2. Removing the last child of a quote leaves its mark.
3. A line break in a callout's title ends the title.
4. The tree is that of `parseMdast`, whose blocks follow CommonMark. Where Obsidian's reading view reads a note differently ([spec-suites.md](spec-suites.md#obsidians-quirks)), so may the edit. The quirks of `options.parse` narrow that gap.
