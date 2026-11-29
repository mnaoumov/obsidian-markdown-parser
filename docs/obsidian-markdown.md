# Prior art: the `obsidian-markdown` spec

[`obsidian-markdown`](https://github.com/gordonbrander/obsidian-markdown) (MIT, npm 0.5.0) is a markdown-it renderer for Obsidian Flavored Markdown with web components for notes and their properties. It ships `SPEC.md`, an independent and unofficial Obsidian Flavored Markdown specification written as changes to CommonMark 0.31.2 and GFM, in the CommonMark spec's form: prose and numbered examples, each a markdown input, a `.` line and the expected HTML. Its section 1.4 says that apart from colored highlights no example has been run against Obsidian, and its Appendix C lists what most needs testing. So its examples are inputs written by someone else to probe Obsidian's syntax, and this repository measures them, as it measures the inputs of `@quartz-community/remark-obsidian` ([remark-obsidian.md](remark-obsidian.md)). An example's expected HTML is checked against Obsidian, never trusted.

## The imported examples

`src/oracle/obsidian-markdown/cases.ts` holds the 74 examples of `SPEC.md` (draft 0.2, 2026-11-16) and the 29 distinct markdown inputs of its test suite, `src/spec.test.ts`, at commit `1e5657a` (2026-11-19, package version 0.5.0), with the package's MIT notice. `scripts/oracles/import-obsidian-markdown.ts --source <checkout>` makes it again from a checkout of that repository.

1. An example is a fence of 32 backticks whose info string starts with `example`, split at its `.` line, with `→` turned into a tab on both sides. It keeps its number, counted over all examples as the upstream test counts them, and the heading it is under. 3 of the 74 are `example minimal`: their HTML is a minimal rendering rather than Obsidian's DOM (the spec's section 1.5), so they are not compared with the reading view.
2. A test input is a constant first argument of `render` in the test file, read with the TypeScript compiler API and never run: a string, or a `for ... of` variable over an array of strings. 30 were found, one repeats another and none repeats an example, and 2 arguments were not constants and were skipped. The rest of the suite tests front matter splitting and the web components, which take no markdown.

## Measured against Obsidian

1. `scripts/capture/worker-oracle.ts` runs Obsidian 1.15.1's metadata worker on all 103 inputs, as the set `obsidian-markdown` of `oracle/worker-metadata-obsidian-1.15.1.json`.
2. `scripts/capture/spec-oracle.ts --examples obsidian-markdown` reads each one in a live Obsidian 1.15.1 over CDP, as it reads the CommonMark and GFM examples: the editor's tree, the metadata cache, and the reading view's HTML with `strictLineBreaks` off and on, into `oracle/obsidian-markdown-obsidian-1.15.1.json`. The examples' HTML goes through the same DOM. Before the first read the capture puts every example's text in the editor once and waits, because a fenced language such as `js` loads lazily and a fresh instance otherwise reads the first `js` block before it arrives.

`src/oracle/obsidian-markdown/obsidian-markdown.ts` compares them, `src/oracle/obsidian-markdown/obsidian-markdown.test.ts` pins every difference to a family, and `jiti scripts/oracles/obsidian-markdown-diff.ts` prints each difference with both sides.

## Where the spec differs from Obsidian

37 of the 71 non-minimal examples render otherwise in Obsidian 1.15.1's reading view. 13 families are readings, where Obsidian reads the markdown otherwise. They are findings for the spec:

| Examples | Obsidian 1.15.1 |
| --- | --- |
| 3 | An emphasis delimiter inside a wikilink pairs first: `*[[a*b]]*` is `<em>[[a</em>b]]*`. |
| 4 | `***a***` is `<strong><em>a</em></strong>`, the `remark-parse` 8 order, not CommonMark's `<em><strong>`. |
| 5 | Front matter is rendered as a hidden `<pre><code class="language-yaml">` before the body. |
| 18, 20, 21, 22, 23, 24, 25, 27 | A block id is taken out of the text and marks no element. The space before it stays, an id on its own line leaves a `<br>`, a heading loses its `^id` too, and a paragraph holding only `^abc` renders nothing. |
| 45, 48 | A heading keeps the space before a trailing comment, and a paragraph holding only a comment is an empty `<p>`. |
| 42 | `===three===` is `<mark>=three</mark>=`. |
| 51 | `$100/$200` is no math. |
| 59, 66 | A heading or block link shows its target as `Note > Heading > Subheading`, and a same-note heading link shows the heading without `#`. An embed's alt text is written the same way. |
| 61 | `[[ ]]` is a link with an empty target. |
| 63 | `[a [[b]] c](d)` is a markdown link holding the wikilink, which the browser then splits. |
| 69 | `![250](url)` keeps `250` as its alt text as well as its width. |
| 71 | A footnote reference with no definition, `[^missing]`, renders as `missing`. |
| 37, 39, 72 | Footnotes render with `[1]` and `data-footref`, the `id` on the `<sup>`, `↩︎` with no space before it, and an inline note's text not in a `<p>`. A paragraph after a definition keeps its indentation. |

The other 5 families are rendering only: markup the reading view adds after the parse, which section 1.5 of the spec leaves out or writes in another form. They cover a diagram's `node-insert-event` class (8), MathJax (9, 49, 52), the callout DOM, which is a `<div>` with its icon and `data-callout-metadata` and never a `<details>` (26, 28 to 32), lists with no `has-list-bullet` or `list-bullet` and task checkboxes that are not disabled (34, 36), and `<mark data-highlight="">` (41).

## Where this repository differs from Obsidian

1. **Metadata:** `parseMetadata` gives the worker's whole `CachedMetadata` on all 103 worker documents and the live app's on all 103 reads.
2. **The `remark-parse` 8 engine:** `renderRemarkHtml` differs from the reading view (`strictLineBreaks: true`) on 33 reads, none of them work left. Footnotes match since the links back went into a definition's last paragraph, an inline note's text straight into its item, and the `id` onto the reference and the item (37, 38, 39, 72 and test input 8). The 33 are the reading view's work after the parse: callouts, math, diagrams, task item and highlight attributes, and image sizes from the alt text (22 reads); its sanitizer (9 test inputs); the browser splitting a link nested in a link (63); and `>` written `&gt;` in an attribute (66), which is only how the two sides are serialized.
3. **The editor:** `editorClassLanguage` gives the live editor's tree node for node on every read. The three reads that differed when the suites were imported are matched: a callout marker is one only before whitespace or the end of its line, so `> [!info]nospace` is no callout (33); a line that continues a footnote definition is never indented code, even after a blank line (39); and `$` math opens only when the next unescaped `$` follows a non-space and is followed by no digit, so `$100/$200` is no math (51).
