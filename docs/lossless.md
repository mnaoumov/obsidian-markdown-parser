# A lossless syntax tree

`parseLossless` (`src/syntax/unified/lossless.ts`, exported from `@mnaoumov/obsidian-markdown-parser/mdast`) gives the tree of `parseMdast` with every byte of the note kept in it. `stringifyLossless` writes that tree back, and a tree nobody changed gives the note back byte for byte: blank lines, trailing spaces, indentation, container prefixes, CRLF or LF line endings, a missing final line ending, a byte order mark, and front matter that is not valid YAML.

```ts
import {
  parseLossless,
  stringifyLossless
} from '@mnaoumov/obsidian-markdown-parser/mdast';

const note = '# Title  \n\n\n> quote\n';
const tree = parseLossless(note);
stringifyLossless(tree) === note; // true

const [heading, quote] = tree.children;
heading?.data?.lossless; // { before: '', open: '# ', close: '', after: '  \n' }
quote?.data?.lossless; // { before: '\n\n', open: '> ', close: '', after: '\n' }
```

Such a tree is often called a concrete or full-fidelity syntax tree. This one is lossless because every byte of the source sits in exactly one field of one node.

## The tree stays plain mdast

The bytes are kept in `node.data.lossless`, where unist puts data that is not part of a node's meaning. No node is added and no other field changes, so `unist-util-visit`, `mdast-util-to-markdown` and every other mdast tool reads the tree as before, children indexes included. With `data` left out, the tree is the tree of `parseMdast`.

## Where each byte goes

| Field | On | Holds |
| --- | --- | --- |
| `before` | every node | Blank lines, indentation and the container prefixes of the node's first line, after the previous sibling's `after`. |
| `after` | every node | The spaces and the line ending that end the node's last line. Empty when more of the line follows. |
| `open` | a node with children | The source from the node's start to its first child: `##`, `>` or `-` with the space after it, `[`, `**`. |
| `close` | a node with children | The source after the last child's `after` up to the node's end: `**`, `](url)`, the blank lines at the end of the note. |
| `raw` | a leaf | The node's whole source: text with its escapes and the container prefixes of its later lines, code, math, front matter, comments, HTML. |

A node is written as `before`, then `raw` or `open`, its children and `close`, then `after`. A callout's title nodes come before its children.

The split between two nodes follows Roslyn's trivia rule: what ends a line belongs to the node that ends it, and what starts the next line belongs to the node that starts it. So a whitespace rule finds every trailing space of a block in an `after`, and every blank line between blocks in a `before` or at the end of a container in its `close`. Spaces that end a container's last line, as in a quote's empty line of `>` and a space, are in its `after` too.

Where the parser gives two siblings overlapping positions, the earlier one is cut where the later one starts, or the later one starts where the earlier one ends. Where a child has no position, as in an autolink with an escape, its parent keeps its whole source in `raw` and its children carry no trivia.

## Editing trivia

`editMarkdown` with `lossless: true` gives the callback a tree that carries the trivia, and writes each field the callback changed as an edit of exactly the range it was parsed from. The other edits of [`editMarkdown`](edit.md) work beside it, and the two may not overlap.

```ts
import { editMarkdown } from '@mnaoumov/obsidian-markdown-parser/mdast';
import { visit } from 'unist-util-visit';

// The Linter rule trailing-spaces: hard breaks, code and math keep theirs.
const SPACES_BEFORE_LINE_END_RE = /[\t ]+(?=\r\n|\n|\r)/gu;
const edited = editMarkdown('# Title  \n\nhard  \nbreak \n\n```\ncode  \n```\n', (tree) => {
  visit(tree, (node) => {
    const trivia = node.data?.lossless;
    if (trivia === undefined) {
      return;
    }
    trivia.after = trivia.after.replace(/[\t ]+(?=\r\n|\n|\r|$)/gu, '');
    trivia.before = trivia.before.replace(SPACES_BEFORE_LINE_END_RE, '');
    if (node.type === 'text' && trivia.raw !== undefined) {
      trivia.raw = trivia.raw.replace(SPACES_BEFORE_LINE_END_RE, '');
    }
  });
}, { lossless: true });
// '# Title\n\nhard  \nbreak\n\n```\ncode  \n```\n'
```

A hard break is a `break` node whose `raw` is its spaces and line ending, and code is a leaf whose `raw` the rule leaves alone, so neither changes.

`stringifyLossless` writes a changed tree too, from the fields alone: a node's `raw` is written, not its `value`. A node added after the parse has no fields and makes it throw; to add or rewrite nodes, use `editMarkdown`.

## Checked by

`src/syntax/unified/lossless.test.ts` runs on the conformance corpus, the worker oracle and the spec examples (4,575 documents):

| Check | Failing documents |
| --- | --- |
| Written back byte for byte, with LF, with CRLF and with no final line ending | 0 |
| Every byte in exactly one field of one node | 0 |
| With `data` left out, the tree of `parseMdast` | 0 |
| The Linter rules trailing-spaces and consecutive-blank-lines change only whitespace, never inside code, math, front matter, comments, HTML or a hard break | 0 |
| The note after both rules parses to a tree of the same shape | 0 |

Outside the repository, all 43,223 notes of a real vault (112.8 MB) were written back byte for byte on 2026-12-07.

## Limits

1. The marks inside `open`, `close` and `raw` are kept as text, not as named fields: a list item's `open` is `-` or `1.` with the space after it, not a marker character and a number, and a heading's closing hashes are in its `close`. A rule that changes a marker edits that text.
2. Trailing spaces inside a paragraph are in the `raw` of its text, because a paragraph's lines are one text node; a rule edits them there, as the example above does.
