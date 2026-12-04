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

The one failure is a setext heading with an indented line `[^1]: d`. Its indent is all that keeps the line from being a footnote definition, and the writer does not keep that indent.

## Limits

1. A list put right beside another list of the same kind joins it.
2. Removing the last child of a quote leaves its mark.
3. A line break in a callout's title ends the title.
4. The tree is that of `parseMdast`, whose blocks follow CommonMark. Where Obsidian's reading view reads a note differently ([spec-suites.md](spec-suites.md#obsidians-quirks)), so may the edit. The quirks of `options.parse` narrow that gap.
