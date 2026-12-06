# CHANGELOG

## 1.1.0

This release has 3 new features, 9 fixes, 2 improvements and 7 documentation changes. 18 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- edit a note through its tree and keep every other byte
- **mdast:** write Obsidian nodes back to markdown, adapted from @quartz-community/remark-obsidian
- **docs:** add the documentation site at mnaoumov.dev/obsidian-markdown-parser

### Fixed

- **editor:** end a footnote label at a [ after its text, as the editor does
- **build:** type MicromarkToken in the markdownlint stub
- **mdast:** let editMarkdown's editor methods be passed on detached, and document unist-util-visit
- **editor:** read email addresses, quote math and a label's [ as the editor does
- **editor:** read a definition after a quote mark or indentation as a plain link definition
- **micromark:** pair the delimiter that closes first, whichever kind the text uses first
- **remark:** render footnotes as the reading view does
- **editor:** match the live editor on the obsidian-markdown spec callout, footnote and math examples
- **mdast:** never pair a highlight across the end of an emphasis or a link

### Improved

- close the CPU gap to the worker on unclosed backtick runs
- **remark:** cut what a long note allocates for its metadata

### Documentation

- **metadata:** idle-machine timings of parseMetadata against the 1.15.1 worker
- write command names as one code span
- add the npm badges to the README
- title the README with the readable project name
- **stringify:** explain why the reading view tree is not written back
- link the documentation site from the README
- explain how to file an issue through the forms

## 1.0.0

The first release. A parser for Obsidian-flavoured markdown that gives the same answers as Obsidian 1.15.1, in two npm packages under the MIT License.

### New

- **Editor classes:** the CSS classes Obsidian's editor puts on every character, from a port of its CodeMirror 5 tokenizer, hosted as a CodeMirror 6 language that re-parses incrementally after an edit.
- **Syntax tree:** wikilinks, embeds, tags, comments, math, highlights, footnotes, block ids and callouts as one syntax, shipped as `@lezer/markdown` extensions, a micromark extension with mdast nodes, and a markdown-it plugin, each with `commonmark`, `gfm` and `obsidian` presets.
- **Reading view:** the mdast tree and HTML of Obsidian's reading view, from a port of `remark-parse` 8 with Obsidian's edits.
- **Metadata:** `parseMetadata` gives the `CachedMetadata` Obsidian's metadata worker posts for a note: headings, links, embeds, tags, footnotes, list items, sections, block ids and front matter.
- **Metadata package:** `@mnaoumov/obsidian-markdown-parser-metadata` carries the metadata projection and its remark engine alone, without the editor or CodeMirror dependencies.

Install with `npm install @mnaoumov/obsidian-markdown-parser`, or `npm install @mnaoumov/obsidian-markdown-parser-metadata` for the metadata alone.
