# Writing the mdast tree back to markdown

`stringifyMdast` (`src/syntax/unified/to-markdown.ts`, exported from `@mnaoumov/obsidian-markdown-parser/mdast`) writes a tree from `parseMdast` back as markdown. A formatter, linter or migration tool can then parse a note, change its tree and write the note again:

```ts
import {
  parseMdast,
  stringifyMdast
} from '@mnaoumov/obsidian-markdown-parser/mdast';

const tree = parseMdast('See [[old]] and #draft');
// ...change the internalLink and tag nodes...
stringifyMdast(tree); // 'See [[new|New]] and #done\n'
```

To change part of a note and keep the rest byte for byte, use [`editMarkdown`](edit.md).

The same writer comes in two other forms:

1. `mdastObsidianMarkdownToMarkdown` is a list of `mdast-util-to-markdown` extensions: GFM tables, strikethrough and bare URLs, and `mdastObsidianSyntaxToMarkdown` for the Obsidian syntax. It is the counterpart of `mdastObsidianMarkdown`.
2. `remarkObsidianStringify` is a `unified` plugin for `remark-stringify`, used as `unified().use(remarkStringify).use(remarkObsidianStringify)`. It adds those extensions to the processor's `toMarkdownExtensions`, as `remark-gfm` does.

`stringifyMdast` takes the options of `mdast-util-to-markdown`. By default it writes Obsidian's own markers: `-` bullets, `-` rules and one space after a list marker. A rule that opens the document is written `***`, because `---` there would open front matter.

The handlers and escapes are adapted from the to-markdown handlers of [`@quartz-community/remark-obsidian`](https://github.com/quartz-community/remark-obsidian) (MIT, 2.2.3), reshaped for the nodes and fields of `src/syntax/unified/mdast.ts` ([`THIRD-PARTY-NOTICES.md`](../THIRD-PARTY-NOTICES.md)).

## What each node is written as

| Node | Written as |
| --- | --- |
| `internalLink`, `embed` | `[[path#subpath\|alias]]`, with `!` before an embed. In a table cell, the `\|` is escaped. |
| `tag` | `#name` |
| `highlight` | `==` around its content |
| `inlineFootnote` | `^[` and `]` around its content |
| `inlineMath` | `$tex$`. It is written `$$tex$$` when the TeX is empty, opens or ends with whitespace, or holds a `$`, which a single `$` cannot read. |
| `math` | `$$` lines around the TeX |
| `obsidianComment`, `obsidianCommentBlock` | `%%` around the text, on lines of their own for a block |
| `yaml` | `---` lines around the front matter |
| `footnoteReference`, `footnoteDefinition` | `[^label]`, and `[^label]:` and a space before the content, with the definition's later lines indented by four spaces |
| `blockId` | `^id` |
| `callout` | `> [!type]` with its fold sign and title, then its content on quote lines |
| `listItem` with a `task` | The marker, any character, in brackets after the bullet: `- [?] item` |

## What text is escaped

Text that would read as Obsidian syntax is escaped, so it reads as text again:

1. `==` would open a highlight, and `%%` a comment.
2. `$` would open math.
3. `#` before a character that is no whitespace would be a tag where a tag may start: at a line start, after whitespace or after ASCII punctuation. After a letter or a digit, as in `page#section` or `C#`, it is left alone.
4. `^` before a word character would end a paragraph as a block id, and before `[` it would open an inline footnote.
5. `]` inside an inline footnote would close it.
6. `:` right after a footnote reference would make the reference a footnote definition when it starts a line. The parser reads `a\n    [^1]: b` as a paragraph holding a reference, and without the escape it was written back as a definition.

## The round trip

`src/syntax/unified/to-markdown.test.ts` parses each document, writes it, and parses the written document again. The two trees, without positions, must be equal. Measured on 2026-11-28, the equal trees again on 2026-12-02, after the delimiter pairing, and on 2026-12-06, after a dependency update gave one more class oracle document an equal tree:

| Corpus | Documents | Equal trees | Written back byte for byte |
| --- | --- | --- | --- |
| Conformance corpus (`src/syntax/conformance.ts`) | 47 | 47 | 24 |
| Worker oracle | 3,846 | 3,839 | 786 |
| Spec examples | 674 | 666 | 210 |
| Class oracle documents (11 seeds) | 46,508 | 44,884 | 6,493 |

The test requires every conformance case to round trip. It pins the 15 worker and spec documents that do not round trip by text, and requires that `parseMdast` throws on none. For the class oracle it pins the counts.

"Byte for byte" ignores trailing whitespace at the end of the document. Most documents are not written back byte for byte, and that is expected: the tree does not keep the source's spelling. A `*` bullet is written `-`, `__a__` is written `**a**`, a setext heading is written `#`, extra blank lines are dropped, and a hard break written with two spaces is written `\`. The tree is the same, so the note reads and renders the same.

### What does not round trip

1. **A line ending at the end of a block.** A paragraph that a definition or an HTML block cuts off ends in a line ending in the tree, and an unclosed HTML block keeps the line ending after it. The writer ends every block without one.
2. **Whether a list item is spread.** The writer drops blank lines after the last item, and puts a blank line between a list and a block after it, such as a quote that was a lazy continuation. Either changes the `spread` the parser computes.
3. **References.** `mdast-util-to-markdown` writes a link or image reference whose text differs from its label, such as `[foo *bar*]`, as a full reference, `[foo bar][foo *bar*]`. The tree then says `full` where it said `shortcut` or `collapsed`.
4. **Tables.** `mdast-util-gfm-table` fills every row to the widest row. The tree then holds the empty cells that the source left out. A wikilink with an alias in a cell, written `[[Note|Alias]]` with no escape, splits its row in two cells, so the row is filled too.
5. **Lines with unmatched backticks.** In the class oracle, `mdast-util-to-markdown` joins two lines of a paragraph with a space when a line holds a backtick that opens no code span, so the text node's line ending becomes a space. Most of the class oracle's remaining differences are of this kind, or of the four above. They come from the CommonMark writer, not from the Obsidian nodes.

Until 2026-11-29 `parseMdast` threw on a highlight that crossed the end of an emphasis, such as `**a==b**c==`: 2 worker oracle documents and 88 class oracle documents. Now the delimiter that closes first wins, as in the metadata worker: `**a==b**c==` is a strong holding `a==b`, then the text `c==`. All 90 documents now round trip. The writer escapes their unpaired `==` as `\==`, so none of them is written back byte for byte.

## What it does not cover

The writer covers the micromark and mdast tree. It does not cover the tree `parseRemark` gives, and no writer for that tree is planned. That tree is the reading view's, `remark-parse` 8's mdast, and it is lossy by design:

1. A callout's header is taken off its blockquote into `blockquote.callout`, and its type is lowercased.
2. An `internalLink` or `embed` keeps its `target` trimmed and in NFC, not the `path` and `subpath` as written.
3. A block id on a line of its own is removed from the tree and moved into the previous block's `id`.
4. A `highlight`'s `color` names an emoji that is no longer in its content.

A writer would have to make up the spelling these fields dropped, so the note it wrote would differ from the source in ways Obsidian reads: an NFD file name, a callout type's case, a highlight's emoji. `parseRemark` is there to give the reading view's HTML and the worker's `CachedMetadata`, which nobody writes back. A tool that changes a note should use `editMarkdown`, which writes only the changed nodes ([edit.md](edit.md)), or write the whole tree with `stringifyMdast`. A tool that holds the `parseRemark` tree anyway can change the source text at a node's `position` offsets, which keeps everything else as written.
