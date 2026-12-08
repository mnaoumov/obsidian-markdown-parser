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

## Marks by name

The marks stay as text in `open`, `close` and `raw`, and that text is the only place each byte is kept. `readLosslessMarks` reads a node's marks out of it by name, and `writeLosslessMarks` writes changed marks back into the same text, so `editMarkdown` with `lossless: true` writes each as an edit of its range.

| Node | Marks | Kept in |
| --- | --- | --- |
| `listItem` | `{ type: 'bullet', bullet }`: `-`, `*` or `+`; or `{ type: 'ordered', number, delimiter }`: the digits as written, `01` included, and `.` or `)` | `open`; the spaces after the marker stay |
| `heading`, ATX | `{ type: 'atxHeading', closingHashes }`, `''` when there are none | `close`; the spaces before the hashes stay, and an added run gets one |
| `heading`, setext | `{ type: 'setextHeading', underline }`; a write may change its length, not its character, which sets the depth | `close`; the container prefixes before it stay |
| `emphasis`, `strong` | `{ type: 'emphasis', marker }`: `*` or `_`, written once or twice | `open` and `close` |
| `code`, fenced | `{ type: 'fence', character, length }`: a backtick or `~`, and the opening fence's length; the closing fence takes the same character and stays as much longer as it was | `raw`; the info string and the closing line's prefixes stay |

```ts
import {
  editMarkdown,
  readLosslessMarks,
  writeLosslessMarks
} from '@mnaoumov/obsidian-markdown-parser/mdast';
import { visit } from 'unist-util-visit';

// The Linter rule emphasis-style, with underscores.
editMarkdown('*a* and **b**\n', (tree) => {
  visit(tree, (node) => {
    if (readLosslessMarks(node)?.type === 'emphasis') {
      writeLosslessMarks(node, { marker: '_', type: 'emphasis' });
    }
  });
}, { lossless: true });
// '_a_ and __b__\n'
```

A node with no such marks reads as `null`: an indented code block, and an empty heading, whose closing hashes sit in its `open` with the opening ones. A write refuses marks of another kind than the node's, marks that are not valid, a fence that a line of the code would close, a backtick fence whose info string holds a backtick, and a bullet that makes the item's line a thematic break, as `- * * *` becomes with `*`. A change that the nodes around the node read differently is the caller's to avoid: a list's items share one marker, so a rule changes a whole list or none of it; a number of another width moves the column the item's content starts at; and an `_` between two letters is no emphasis.

Named fields stored beside `open` and `close`, such as `lossless.marker`, were weighed and left out: they would keep each mark twice, and a rule that changed one copy would leave the tree saying two things.

## Checked by

`src/syntax/unified/lossless.test.ts` runs on the conformance corpus, the worker oracle and the spec examples (4,575 documents):

| Check | Failing documents |
| --- | --- |
| Written back byte for byte, with LF, with CRLF and with no final line ending | 0 |
| Every byte in exactly one field of one node | 0 |
| With `data` left out, the tree of `parseMdast` | 0 |
| The Linter rules trailing-spaces and consecutive-blank-lines change only whitespace, never inside code, math, front matter, comments, HTML or a hard break | 0 |
| The note after both rules parses to a tree of the same shape | 0 |

`src/syntax/unified/lossless-marks.test.ts` runs on the same documents, each change applied to every node it fits and skipped where the write is refused:

| Check | Failing documents |
| --- | --- |
| Every mark read and written back unchanged leaves every byte as it was | 0 |
| Every bullet list moved on to the next bullet character keeps the tree shape and reads back as written | 0 |
| Every ordered delimiter swapped, the same | 0 |
| Closing hashes added where missing and removed where present, the same | 0 |
| Every setext underline three characters long, the same | 0 |
| Every fence one character longer, the same | 0 |

Outside the repository, all 43,223 notes of a real vault (112.8 MB) were written back byte for byte on 2026-12-07.

## Cost

The lossless tree stays opt-in, because it is not cheap enough to be the default. `scripts/demo/lossless-bench.ts` measured it on the same 4,575 documents on 2026-12-08, with 7 runs of 6 passes, each run's arms in turns in one process:

| Lossless overhead | Time, paired median | Time, fastest run | Retained heap | Peak RSS |
| --- | --- | --- | --- | --- |
| `parseLossless` over `parseMdast` | 11.0 % | 29.8 % | 55.9 % | 3.2 % |
| `editMarkdown` with `lossless: true` over without | 10.7 % | 37.1 % | - | -0.2 % |

The trees of the whole corpus keep 18.1 MB of heap with the trivia and 11.6 MB without it, the same in every run. The times come from a machine busy with other work, so their spread is wide: the paired overhead ranged from -12 to 54 percent. Run `jiti scripts/demo/lossless-bench.ts [--runs <n>] [--passes <n>]` to measure again.

## Limits

1. Only the marks [read by name](#marks-by-name) have names. The others are text only: task markers, thematic breaks, escapes, character references, the form of a hard break, table padding and alignment colons, link punctuation and title quotes. A rule that changes one edits that text.
2. Trailing spaces inside a paragraph are in the `raw` of its text, because a paragraph's lines are one text node; a rule edits them there, as the example above does.
