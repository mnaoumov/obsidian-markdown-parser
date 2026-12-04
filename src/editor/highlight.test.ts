import {
  describe,
  expect,
  it
} from 'vitest';

import type { OracleFile } from '../oracle/oracle-file.ts';
import type { LineState } from './highlight.ts';

import {
  compareCodeUnits,
  compareDocument
} from '../oracle/classes/score.ts';
import {
  CLASS_ORACLE_SEEDS,
  classOracleFileName,
  CORPUS_TEST_TIMEOUT_MS,
  MAIN_CLASS_ORACLE_SEED,
  oracleObsidianVersion,
  readOracleFile
} from '../oracle/oracle-location.ts';
import {
  highlight,
  highlightLines,
  isLineStateResumable
} from './highlight.ts';

/*
 * The documents each oracle still disagrees on. A change that fixes one must remove it here, and a change that
 * breaks another fails the suite.
 */
const KNOWN_DIFFERENCES = new Map<string, readonly string[]>(CLASS_ORACLE_SEEDS.map((seed) => [classOracleFileName(seed), []]));

// The distinct class sets of a document's math spans, without the classes every math token wears.
function mathClasses(text: string): string[] {
  const sets = highlight(text).flatMap((line) => line.spans).filter((s) => s.classes.includes('math')).map((s) => s.classes.filter((c) => !/^(?:formatting|keyword$|variable-2$|math-)/u.test(c)).toSorted(compareCodeUnits).join(' '));
  return [...new Set(sets)];
}

// Whether each line of a document carries the math block's line class.
function mathLines(text: string): boolean[] {
  return highlight(text).map((line) => line.classes.includes('HyperMD-math'));
}

function readOracle(name: string): OracleFile {
  return readOracleFile(name) as OracleFile;
}

// The distinct classes of the span at a position, sorted.
function spanClassesAt(text: string, position: number): string {
  const classes = highlight(text).flatMap((line) => line.spans).find((s) => s.from <= position && position < s.to)?.classes ?? [];
  return [...new Set(classes)].toSorted(compareCodeUnits).join(' ');
}

describe('highlight', () => {
  for (const [name, known] of KNOWN_DIFFERENCES) {
    it(`should match the live editor on every document of ${name} but the known differences`, { timeout: CORPUS_TEST_TIMEOUT_MS }, () => {
      const oracle = readOracle(name);
      const differing = oracle.docs.filter((document) => compareDocument(document, { obsidianVersion: oracleObsidianVersion() }).differences.length > 0).map((document) => document.id);
      expect(differing).toEqual(known);
    });
  }

  it('should give a line its classes and a span its token classes', () => {
    const [heading, quote] = highlight('# Title\n> quote');
    expect(heading?.classes).toEqual(['HyperMD-header', 'HyperMD-header-1']);
    expect(heading?.spans.map((s) => [s.from, s.to, s.classes.toSorted(compareCodeUnits).join(' ')])).toEqual([
      [0, 2, 'formatting formatting-header formatting-header-1 header header-1'],
      [2, 7, 'header header-1']
    ]);
    expect(quote?.classes).toEqual(['HyperMD-quote', 'HyperMD-quote-1']);
  });

  // The classes the live editor of Obsidian 1.14.4 gave these documents.
  it('should give `$` math the emphasis, strikethrough and highlight open around it, but not `$$` math', () => {
    expect(mathClasses('==🔴\n$==🔴x$')).toEqual(['highlight math', 'error highlight math']);
    expect(mathClasses('***a $x$')).toEqual(['em math strong']);
    expect(mathClasses('~~==a $x$')).toEqual(['highlight math strikethrough']);
    expect(mathClasses('# ==a $x$')).toEqual(['highlight math']);
    expect(mathClasses('**a $$x$$')).toEqual(['math']);
    expect(mathClasses('==a\n\n$x$')).toEqual(['math']);
  });

  // The classes the live editor of Obsidian 1.14.4 gave these documents.
  it('should open no math inside a markdown link\'s text', () => {
    for (const text of ['[a $x$](u)', '[a $x$]', '[a $x$][r]\n\n[r]: u', '[a $$x$$](u)', 'a [b $x$', '> [a $x$](u)', '**[a $x$](u)**']) {
      expect(mathClasses(text)).toEqual([]);
    }
    // Link text ends with its line.
    expect(mathClasses('[a\nb $x$](u)')).toEqual(['math']);
    expect(highlight('$x$\n[a\n$y$](u)')[2]?.spans.filter((s) => s.classes.includes('math'))).toHaveLength(3);
    expect(mathClasses('[a $x$] b $y$')).toEqual(['math']);
    expect(mathClasses('$x [a$ b](u)')).toEqual(['math', 'bracket math']);
    expect(mathClasses('![a $x$](u)')).toEqual(['math']);
  });

  // The line classes the live editor of Obsidian 1.14.5 gave these documents.
  it('should open a math block at a `$$` that starts its line and is followed by no other `$` on it', () => {
    expect(mathLines('$$\na\n$$')).toEqual([true, true, true]);
    expect(mathLines('$$x\n\nb\n$$')).toEqual([true, true, true, true]);
    expect(mathLines('$$x\n# h\n$$')).toEqual([true, true, true]);
    expect(mathLines('$$x\na$$b\nc')).toEqual([true, true, false]);
    expect(mathLines('$$ x')).toEqual([true]);
    expect(mathLines('a\n$$](u)')).toEqual([false, true]);
    expect(mathLines('a\n    $$x')).toEqual([false, true]);
    expect(mathLines('$$x\n$$y\nz')).toEqual([true, true, false]);
    for (const text of ['$$x$$](u)', '$$x $$', '$$x$\n$$', String.raw`$$x\$`, '$$x`$`', '$$$x', 'a $$x\nb\n$$\nc', '**$$x**', '> $$x\n> a\n> $$', '- $$x\n  a\n  $$']) {
      expect(mathLines(text).some(Boolean)).toBe(false);
    }
  });

  // The classes the live editor of Obsidian 1.14.5 gave these documents.
  it('should open math after a line\'s leading whitespace even where the line would be indented code', () => {
    const begin = 'formatting formatting-math formatting-math-begin keyword math';
    expect(spanClassesAt('    $x$ b', 4)).toBe(begin);
    expect(spanClassesAt('    $x$ b', 8)).toBe('hmd-indented-code inline-code');
    expect(spanClassesAt('\t$$x', 1)).toBe(`${begin} math-block`);
    for (const text of ['a\n\n    $x$', '# h\n    $x$', '```\n```\n    $x$', '    a\n\n    $x$', '- a\n\n      $x$', '        $x$']) {
      expect(mathClasses(text)).toEqual(['math']);
    }
    expect(mathLines('    $$\n    a\n    $$')).toEqual([true, true, true]);
    expect(mathLines('    $$x\n\n    a')).toEqual([true, true, true]);
    // A line after the math line is no indented code, since the markdown mode never read that line's block structure.
    expect(highlight('    $x$\n    a')[1]?.spans).toEqual([]);
    expect(spanClassesAt('    $x$\n    $y$', 12)).toBe(begin);
    // A `$` that opens no math, and a line after indented code.
    for (const text of ['    $ x$', '    $x', '    a $x$', '    a\n    $x$', '    $ x$\n    $y$']) {
      expect(mathClasses(text)).toEqual([]);
    }
  });

  // The classes the live editor of Obsidian 1.15.1 gave these documents.
  it('should open `$` math only when the next unescaped `$` follows a non-space and is followed by no digit', () => {
    for (const text of ['$100/$200', '$1$2', '$a$1', 'x $a$1', '**$a$1**', '$a $']) {
      expect(mathClasses(text)).toEqual([]);
    }
    for (const text of ['$a$x', '$a$ 1', String.raw`$a\$1$`]) {
      expect(spanClassesAt(text, 0)).toBe('formatting formatting-math formatting-math-begin keyword math');
    }
    // The first `$` opens nothing, so a later one may.
    for (const [text, position] of [['$a$1 b$', 2], ['$a $b$1 c$', 5], ['$a$1 and $b$', 9], ['$a $b$', 3], ['$a $b$ c$', 3]] as const) {
      expect(spanClassesAt(text, 0)).toBe('');
      expect(spanClassesAt(text, position)).toBe('formatting formatting-math formatting-math-begin keyword math');
    }
  });

  // The line classes the live editor of Obsidian 1.15.1 gave these documents.
  it('should read a callout marker only before whitespace or the end of its line', () => {
    for (const text of ['> [!info]', '> [!info] t', '> [!info]- t', '> [!info]+', '> [!info]-', '> [!info]\tx']) {
      expect(highlight(text)[0]?.classes).toContain('HyperMD-callout');
    }
    for (const text of ['> [!info]nospace', '> [!info]-x', '> [!info]+x', '>[!info]x', '> > [!info]x', '> [!info]x y']) {
      expect(highlight(text)[0]?.classes).not.toContain('HyperMD-callout');
    }
  });

  // The classes the live editor of Obsidian 1.15.1 gave these documents.
  it('should read a line that continues a footnote definition as inline markdown, never as indented code or a block', () => {
    for (const text of ['[^1]: a\n\n    b', '[^1]: a\n\n\n    b', '[^1]: a\n\n        b', '[^1]: a\n\n\tb', '[^1]: a\n    b\n\n    c', '[^1]: a\n\n    - b', '[^1]: a\n    - b', '[^1]: a\n\n    1. b', '[^1]: a\n\n    > q', '[^1]: a\n\n    # h', '[^1]: a\n\n    ---']) {
      const last = highlight(text).at(-1);
      expect(last?.classes).toEqual(['HyperMD-footnote']);
      expect(last?.spans.flatMap((s) => s.classes)).toEqual([]);
    }
    expect(spanClassesAt('[^1]: a\n\n    **b**', 15)).toBe('strong');
    expect(spanClassesAt('[^1]: a\n\n    ```js\n    x\n    ```', 23)).toBe('inline-code');
    // A line indented by no whole number of tab stops ends the definition, and the indented code after it is code.
    expect(highlight('[^1]: a\n\n      b')[2]?.classes).toEqual([]);
    expect(spanClassesAt('x\n\n    b', 7)).toBe('hmd-indented-code inline-code');
  });

  // The classes the live editor of Obsidian 1.14.5 gave these documents.
  it('should split the token that makes its line indented code at a leading backslash, as an escape of the rest of the line', () => {
    const backslash = 'hmd-escape-backslash hmd-indented-code inline-code';
    const escaped = 'hmd-escape-char hmd-indented-code inline-code';
    expect(spanClassesAt(String.raw`    \$x`, 4)).toBe(backslash);
    expect(spanClassesAt(String.raw`    \$x`, 5)).toBe(escaped);
    expect(highlight(String.raw`    \a\b $y`)[0]?.spans.map((s) => [s.from, s.to])).toEqual([[4, 5], [5, 11]]);
    for (const text of ['\t\\$x', '  \t\\$x', String.raw`    \\`, String.raw`    \*a`, '# h\n    \\$x', '```\nx\n```\n    \\$x', '    a\n\n    \\$x', '- a\n\n      \\$x', String.raw`        \$x`]) {
      expect(spanClassesAt(text, text.lastIndexOf('\\', text.length - 2))).toContain('hmd-escape-backslash');
    }
    // A line continuing indented code, a lone backslash, a lazy paragraph line and a backslash later in the line.
    for (const text of ['    a\n    \\$x', '    \\', 'a\n    \\$x', String.raw`    a\$`]) {
      expect(highlight(text).flatMap((line) => line.spans).some((s) => s.classes.includes('hmd-indented-code') && s.classes.includes('hmd-escape-backslash'))).toBe(false);
    }
  });

  // The classes the live editor of Obsidian 1.14.5 gave these documents.
  it('should read an inline footnote\'s body as inline markdown, up to a `]` outside a link or code', () => {
    const start = 'footref formatting-inline-footnote inline-footnote inline-footnote-start';
    const end = 'footref formatting-inline-footnote inline-footnote inline-footnote-end';
    expect(spanClassesAt('^[a **b**]', 0)).toBe(start);
    expect(spanClassesAt('^[a **b**]', 4)).toBe('footref formatting formatting-strong inline-footnote strong');
    expect(spanClassesAt('^[a **b**]', 9)).toBe(end);
    expect(spanClassesAt('^[a ==b== `c`]', 11)).toBe('footref inline-code inline-footnote');
    expect(spanClassesAt('^[a #tag c]', 5)).toBe('footref hashtag hashtag-end inline-footnote meta tag-tag');
    // Math wears neither footnote class.
    expect(spanClassesAt('^[a $x$ b]', 4)).toBe('formatting formatting-math formatting-math-begin keyword math');
    // A `]` closing link text, a code span or a footnote reference.
    expect(spanClassesAt('^[a [b] c]', 6)).toBe('footref formatting formatting-link hmd-barelink inline-footnote link');
    expect(spanClassesAt('^[a [b] c]', 9)).toBe(end);
    expect(spanClassesAt('^[a `]` b]', 5)).toBe('footref inline-code inline-footnote');
    expect(spanClassesAt('^[a [^1] c]', 7)).toBe(`${end} formatting formatting-link formatting-link-end hmd-barelink`.split(' ').toSorted(compareCodeUnits).join(' '));
    expect(spanClassesAt('^[a [^1] c]', 9)).toBe('');
    // No nested inline footnote, and none past the end of the line.
    expect(spanClassesAt('^[a ^[b] c]', 4)).toBe('footref inline-footnote');
    expect(spanClassesAt('^[a ^[b] c]', 10)).toBe(end);
    expect(spanClassesAt('^[a', 2)).toBe('footref inline-footnote');
    expect(highlight('^[a\nb]')[1]?.spans).toEqual([]);
    // Inside link text, `^[` still opens one, and the link text's `]` comes first.
    expect(spanClassesAt('[a ^[b $x$]](u)', 3)).toBe(`${start} hmd-barelink link`.split(' ').toSorted(compareCodeUnits).join(' '));
    expect(spanClassesAt('[a ^[b $x$]](u)', 11)).toBe(end);
    // The closing mark takes the classes of the markdown token after it, and what that token does to the state.
    expect(spanClassesAt('^[a][b]', 3)).toBe(`${end} formatting formatting-link hmd-barelink link`.split(' ').toSorted(compareCodeUnits).join(' '));
    expect(spanClassesAt('^[a][b]', 4)).toBe('hmd-barelink link');
    expect(spanClassesAt('^[a ==b] c==', 9)).toBe('highlight');
    // HTML ends the markdown inline flow, and the footnote classes with it.
    expect(spanClassesAt('^[a <b> c]', 9)).toBe('');
  });

  // The classes the live editor of Obsidian 1.14.5 gave these documents.
  it('should open an internal link inside a markdown link\'s text and end the link text with it', () => {
    const start = 'formatting-link formatting-link-start hmd-barelink link';
    const end = 'formatting-link formatting-link-end';
    expect(spanClassesAt('[a [[b]] c](u)', 3)).toBe(start);
    expect(spanClassesAt('[a [[b]] c](u)', 5)).toBe('hmd-internal-link link');
    expect(spanClassesAt('[a [[b]] c](u)', 6)).toBe(end);
    expect(spanClassesAt('[a [[b]] c](u)', 9)).toBe('');
    expect(spanClassesAt('[a [[b]] c](u)', 11)).toBe('');
    expect(spanClassesAt('[a [[b|c]] d](u)', 5)).toBe('hmd-internal-link link link-has-alias');
    expect(spanClassesAt('[a [[b|c]] d](u)', 6)).toBe('hmd-internal-link link link-alias-pipe');
    expect(spanClassesAt('[a [[b|c]] d](u)', 7)).toBe('hmd-internal-link link link-alias');
    expect(spanClassesAt('[a ![[b]] c](u)', 3)).toBe(`formatting-embed ${start}`);
    expect(spanClassesAt('[a ![[b]] c](u)', 6)).toBe('hmd-embed hmd-internal-link link');
    expect(spanClassesAt('[a **[[b]]** c](u)', 8)).toBe(`${end} strong`);
    // The link text has ended, so a second internal link is an ordinary one.
    expect(spanClassesAt('[a [[b]] [[c]] d](u)', 9)).toBe('formatting-link formatting-link-start');
    expect(spanClassesAt('[a [[b]] [[c]] d](u)', 11)).toBe('hmd-internal-link');
    // After the closing mark of an inline footnote, which opened the link text.
    expect(spanClassesAt('^[a][[b]] c', 4)).toBe(start);
  });

  // The classes the live editor of Obsidian 1.14.5 gave these documents.
  it('should read `[^label]` as a footnote reference when its label holds no `]` and no whitespace', () => {
    const start = 'footref formatting formatting-link formatting-link-start hmd-barelink';
    const end = 'footref formatting formatting-link formatting-link-end hmd-barelink';
    expect(spanClassesAt('[^a]', 0)).toBe(start);
    expect(spanClassesAt('[^a]', 2)).toBe('footref hmd-barelink');
    expect(spanClassesAt('[^a]', 3)).toBe(end);
    // An empty label.
    expect(spanClassesAt('[^]', 1)).toBe(start);
    expect(spanClassesAt('[^]', 2)).toBe(end);
    // Whitespace in the label makes link text.
    expect(spanClassesAt('[^a b]', 0)).toBe('formatting formatting-link hmd-barelink link');
    expect(spanClassesAt('[^a b]', 2)).toBe('hmd-barelink link');
    expect(spanClassesAt('[^ a]', 3)).toBe('hmd-barelink link');
    expect(spanClassesAt('[^a\tb]', 2)).toBe('hmd-barelink link');
    // The markdown token read after `[^` changes the state, so a `[` there opens link text.
    expect(spanClassesAt('[^[a]', 0)).toBe('formatting formatting-link formatting-link-start hmd-barelink link');
    expect(spanClassesAt('[^[a]', 2)).toBe('hmd-barelink link');
    expect(spanClassesAt('[^%%a]', 3)).toBe(`comment comment-start ${start}`);
    expect(spanClassesAt('[^%%a]', 4)).toBe('comment footref hmd-barelink');
    // A token read inside the label changes nothing, and an escape does not hide the closing `]`.
    expect(spanClassesAt('[^a[b]', 3)).toBe('footref formatting formatting-link hmd-barelink link');
    expect(spanClassesAt('[^a[b]', 4)).toBe('footref hmd-barelink');
    expect(spanClassesAt('[^a[b]', 5)).toBe(end);
    expect(spanClassesAt(String.raw`[^a\]b]`, 3)).toBe('footref formatting-escape hmd-barelink');
    expect(spanClassesAt(String.raw`[^a\]b]`, 4)).toBe(end);
    expect(spanClassesAt(String.raw`[^a\]b]`, 5)).toBe('');
    expect(spanClassesAt(String.raw`[^\]`, 1)).toBe('footref formatting formatting-escape formatting-link formatting-link-start hmd-barelink');
    expect(spanClassesAt('[^$x$]', 2)).toBe('footref hmd-barelink');
    // Inside link text, the closing `]` does not close the link text.
    expect(spanClassesAt('[a [^b] c]', 6)).toBe(`${end} link`);
    expect(spanClassesAt('[a [^b] c]', 7)).toBe('link');
    expect(spanClassesAt('[a [^b] c]', 9)).toBe('formatting formatting-link link');
    // An unclosed label, and a block id after it.
    expect(spanClassesAt('[^a', 0)).toBe('formatting formatting-link hmd-barelink link');
    expect(spanClassesAt('[^a', 1)).toBe('blockid');
  });

  // The classes the live editor of Obsidian 1.14.5 gave these documents.
  it('should end an internal link at a footnote reference inside it', () => {
    const start = 'footref formatting formatting-link formatting-link-start hmd-barelink';
    const end = 'footref formatting formatting-link formatting-link-end hmd-barelink';
    expect(spanClassesAt('[[a[^b]]]', 2)).toBe('hmd-internal-link');
    expect(spanClassesAt('[[a[^b]]]', 3)).toBe(start);
    expect(spanClassesAt('[[a[^b]]]', 5)).toBe('footref hmd-barelink');
    expect(spanClassesAt('[[a[^b]]]', 6)).toBe(end);
    expect(spanClassesAt('[[a[^b]]]', 7)).toBe('');
    expect(spanClassesAt('![[a[^b]]]', 4)).toBe(start);
    expect(spanClassesAt('[[[^b]]]', 2)).toBe(start);
    expect(spanClassesAt('[[a[^]]]', 5)).toBe(end);
    // The opening mark keeps the alias class.
    expect(spanClassesAt('[[a|x[^b]]]', 5)).toBe(`${start} link-alias`);
    expect(spanClassesAt('[[a|[^b]]]', 4)).toBe(`${start} link-alias`);
    // The reference's `]` does not stop the link from opening, and the rest of the link is plain text.
    expect(spanClassesAt('[[a[^b] c]]', 0)).toBe('formatting-link formatting-link-start');
    expect(spanClassesAt('[[a[^b] c]]', 3)).toBe(start);
    expect(spanClassesAt('[[a[^b] c]]', 8)).toBe('');
    expect(spanClassesAt('x [[a[^b]]] y [[c]]', 16)).toBe('hmd-internal-link');
  });

  // The classes the live editor of Obsidian 1.14.5 gave these documents.
  it('should open an internal link at a footnote reference label\'s character and end the reference there', () => {
    const start = 'footref formatting formatting-link formatting-link-start hmd-barelink link';
    const linkText = 'formatting formatting-link hmd-internal-link link';
    const end = 'formatting-link formatting-link-end';
    expect(spanClassesAt('[^a[[b]]]', 2)).toBe('footref hmd-barelink');
    expect(spanClassesAt('[^a[[b]]]', 3)).toBe(start);
    expect(spanClassesAt('[^a[[b]]]', 4)).toBe(linkText);
    expect(spanClassesAt('[^a[[b]]]', 5)).toBe('hmd-internal-link');
    expect(spanClassesAt('[^a[[b]]]', 6)).toBe(end);
    expect(spanClassesAt('[^a[[b]]]', 8)).toBe('');
    expect(spanClassesAt('[^a[[b|c]]]', 6)).toBe('hmd-internal-link link-alias-pipe');
    expect(spanClassesAt('[^a[[]]]', 5)).toBe(end);
    expect(spanClassesAt('[^a[[[b]]]', 5)).toBe(linkText);
    // An embed opens at its `!`, and both its brackets are read inside it.
    expect(spanClassesAt('[^a![[b]]]', 3)).toBe('footref formatting-embed formatting-link formatting-link-start hmd-barelink');
    expect(spanClassesAt('[^a![[b]]]', 4)).toBe('formatting formatting-link hmd-embed hmd-internal-link link');
    // Inside link text, an inline footnote, a comment and after a list marker.
    expect(spanClassesAt('[x [^a[[b]]] y](u)', 7)).toBe('hmd-internal-link link');
    expect(spanClassesAt('[x [^a[[b]]] y](u)', 11)).toBe('');
    expect(spanClassesAt('^[x [^a[[b]]] y]', 10)).toBe('footref formatting-link formatting-link-end inline-footnote');
    expect(spanClassesAt('^[x [^a[[b]]] y]', 12)).toBe('footref formatting-inline-footnote inline-footnote inline-footnote-end');
    expect(spanClassesAt('[^a%%[[b]]%%]', 7)).toBe('comment hmd-internal-link');
    expect(spanClassesAt('- [^a[[b]]]', 7)).toBe('hmd-internal-link list-1');
    // An unclosed link opens nothing.
    expect(spanClassesAt('[^a[[b]', 3)).toBe('footref formatting formatting-link hmd-barelink link');
    expect(spanClassesAt('[^a[[b]', 5)).toBe('footref hmd-barelink');
    // The read after `[^` opens no internal link: a `[` there opens link text, which holds the link, and a `!` reads as text.
    expect(spanClassesAt('[^[[b]]]', 0)).toBe('formatting formatting-link formatting-link-start hmd-barelink link');
    expect(spanClassesAt('[^[[b]]]', 2)).toBe('formatting-link formatting-link-start hmd-barelink link');
    expect(spanClassesAt('[^[[b]]]', 4)).toBe('hmd-internal-link link');
    expect(spanClassesAt('[^[[b]]]', 7)).toBe('');
    expect(spanClassesAt('[^![[b]]]', 0)).toBe('footref formatting formatting-link formatting-link-start hmd-barelink');
    expect(spanClassesAt('[^![[b]]]', 2)).toBe('footref formatting-embed formatting-link formatting-link-start hmd-barelink');
    // After a list marker, that read leaves the reference open.
    expect(spanClassesAt('- [^[[b]]]', 4)).toBe(`${start} list-1`);
  });

  // The classes the live editor of Obsidian 1.14.5 gave these documents.
  it('should read each character of an internal link as inline markdown that leaves the state as it was', () => {
    const linkText = 'formatting formatting-link hmd-internal-link link';
    expect(spanClassesAt('[[[b]]]', 2)).toBe(linkText);
    expect(spanClassesAt('[[[b]]]', 3)).toBe('hmd-internal-link');
    expect(spanClassesAt('[[a[[b]]', 4)).toBe(linkText);
    expect(spanClassesAt('![[a[b]]', 4)).toBe('formatting formatting-link hmd-embed hmd-internal-link link');
    expect(spanClassesAt('[[a|b[c]]', 5)).toBe(`${linkText} link-alias`);
    expect(spanClassesAt('[[a[b|c]]', 3)).toBe(`${linkText} link-has-alias`);
    // An escape is its backslash alone, and the character after it is read again.
    expect(spanClassesAt(String.raw`[[b\]]`, 3)).toBe('formatting-escape hmd-internal-link');
    expect(spanClassesAt(String.raw`[[b\]]`, 4)).toBe('formatting-link formatting-link-end');
    expect(spanClassesAt(String.raw`[[a\*b]]`, 4)).toBe('em formatting formatting-em hmd-internal-link');
    expect(spanClassesAt(String.raw`[[a\*b]]`, 5)).toBe('hmd-internal-link');
    expect(spanClassesAt(String.raw`[[a\\]]`, 4)).toBe('formatting-escape hmd-internal-link');
    expect(spanClassesAt(String.raw`[[a\b]]`, 3)).toBe('hmd-internal-link');
    expect(spanClassesAt('[[a[b`c`]]', 6)).toBe('hmd-internal-link');
    // A `]` does not stop the link from opening, and every pipe is a pipe.
    expect(spanClassesAt('[[a]b]]', 3)).toBe('hmd-internal-link');
    expect(spanClassesAt('[[a|b|c]]', 5)).toBe('hmd-internal-link link-alias-pipe');
    // A comment mark changes the state.
    expect(spanClassesAt('[[a%%b]]', 3)).toBe('comment comment-start formatting hmd-internal-link');
    expect(spanClassesAt('[[a%%b]]', 5)).toBe('comment hmd-internal-link');
    // Right after a list marker, the target wears no markdown classes until a pipe.
    expect(spanClassesAt('- [[a[b]]', 5)).toBe('hmd-internal-link list-1');
    expect(spanClassesAt(String.raw`- [[a|b\*c]]`, 7)).toBe('formatting-escape hmd-internal-link link-alias list-1');
    expect(spanClassesAt('- ![[a[b]]', 6)).toBe('formatting formatting-link hmd-embed hmd-internal-link link list-1');
  });

  // The classes the live editor of Obsidian 1.14.5 gave these documents.
  it('should read a definition opening its line as a footnote unless its label is a `^` with whitespace after it', () => {
    const footnoteMark = 'formatting formatting-link hmd-barelink hmd-footnote link';
    // An empty label, with or without its `^`.
    for (const text of ['[^]: x', '[]: x', '[^]:', '[^]:x']) {
      expect(highlight(text)[0]?.classes).toContain('HyperMD-footnote');
      expect(spanClassesAt(text, 0)).toBe(footnoteMark);
    }
    // A `^` with whitespace after it makes a plain link definition, inside a quote too.
    for (const text of ['[^ ]: x', '[^a b]: x']) {
      expect(highlight(text)[0]?.classes).not.toContain('HyperMD-footnote');
      expect(spanClassesAt(text, 0)).toBe('formatting formatting-link link');
      expect(spanClassesAt(text, 1)).toBe('link');
      expect(spanClassesAt(text, text.length - 1)).toBe('string url');
    }
    expect(spanClassesAt('> [^a b]: x', 3)).toBe('link');
    expect(spanClassesAt('> [^a b]: x', 10)).toBe('string url');
  });

  // The classes the live editor of Obsidian 1.15.1 gave these documents.
  it('should read a definition that does not open at its line\'s first character as a plain link definition', () => {
    for (const text of ['> [a]:x', '> [a]: x', '> [!a]: x', '>[a]: x', '> > [a]: x', '> > > [a]: x', '> a\n> [a]: x', '> [!note]\n> [a]: x', '> [!note] [a]: x', '> - x\n>   [a]: x', '- x\n  > [a]: x', '- x\n  [a]: x', '- x\n\n  [a]: x', '> a\n [a]: x', '> **b\n> [a]: x', '> `a\n> [a]: x', '> ```\n> [a]: x', '  [a]: x', '   [a]: x', 'x\n  [a]: x', '[^1]: a\n    [a]: x', '> [[a]: x']) {
      expect(spanClassesAt(text, text.lastIndexOf(']:') - 1)).toBe('link');
      expect(spanClassesAt(text, text.length - 1)).toBe('string url');
    }
    expect(spanClassesAt('> [a]: x', 2)).toBe('formatting formatting-link link quote quote-1');
    expect(spanClassesAt('> [a]: x', 4)).toBe('formatting formatting-link link quote quote-1');
    expect(spanClassesAt('> []: x', 2)).toBe('formatting formatting-link hmd-barelink link quote quote-1');
    expect(spanClassesAt('> [a]: x "t" y', 11)).toBe('string url');
    expect(spanClassesAt('> [a]: x "t" y', 13)).toBe('quote quote-1');
    expect(spanClassesAt('> [a]: x\n> "t"', 11)).toBe('string');
    expect(highlight('  [a]: x')[0]?.classes).toEqual([]);
    // A footnote label, or a `[` after a list marker or other text, makes no definition.
    for (const text of ['> [^1]: z', '> [^]: z', '- [a]: x', '- > [a]: x', '> - [a]: x', '> x [a]: y', '> ![a]: x']) {
      expect(highlight(text).flatMap((line) => line.spans).some((s) => s.classes.includes('string'))).toBe(false);
    }
    // At the first character of its line it is a footnote definition.
    expect(highlight('[a]: x')[0]?.classes).toEqual(['HyperMD-footnote']);
  });

  // The classes the live editor of Obsidian 1.15.1 gave these documents.
  it('should read Obsidian\'s marks at the start of a plain link definition\'s label and destination', () => {
    // A comment mark.
    expect(spanClassesAt('> [%%a]: x', 3)).toBe('comment comment-start formatting link');
    expect(spanClassesAt('> [%%a]: x', 5)).toBe('comment link');
    expect(spanClassesAt('> [%%a]: x', 9)).toBe('comment string url');
    expect(spanClassesAt('> [a%%]: x', 4)).toBe('link');
    expect(spanClassesAt('> [%%%%a]: x', 5)).toBe('comment comment-end formatting link');
    expect(spanClassesAt('> [a]: %%b%%', 7)).toBe('comment comment-start formatting string url');
    expect(spanClassesAt('> [a]: %%b%%', 9)).toBe('comment quote quote-1');
    expect(spanClassesAt('%%\n> [a]: %%x', 10)).toBe('comment comment-end formatting string url');
    expect(spanClassesAt('> [a]: x%%b%%', 9)).toBe('string url');
    // An internal link or embed.
    expect(spanClassesAt('> [a]: [[b]] d', 7)).toBe('formatting-link formatting-link-start string url');
    expect(spanClassesAt('> [a]: [[b]] d', 9)).toBe('hmd-internal-link quote quote-1');
    expect(spanClassesAt('> [a]: [[b]] d', 13)).toBe('quote quote-1');
    expect(spanClassesAt('> [a]: ![[b]]', 7)).toBe('formatting-embed formatting-link formatting-link-start string url');
    expect(spanClassesAt('> [a]: [[b]]\n> "t"', 15)).toBe('quote quote-1');
    expect(spanClassesAt('> [a]: [[b', 7)).toBe('string url');
    // Math, after which the next word is the destination.
    expect(spanClassesAt('  [a]: $x$ y z', 7)).toBe('formatting formatting-math formatting-math-begin keyword math');
    expect(spanClassesAt('  [a]: $x$ y z', 11)).toBe('string url');
    expect(spanClassesAt('  [a]: $x$ y z', 13)).toBe('');
    expect(spanClassesAt('> [a]: $x', 7)).toBe('string url');
    // A URL or email address ends the destination.
    expect(spanClassesAt('> [a]: https://x.y) z', 17)).toBe('string url');
    expect(spanClassesAt('> [a]: https://x.y) z', 18)).toBe('quote quote-1');
    expect(spanClassesAt('> [a]: x@y.zz, w', 12)).toBe('string url');
    expect(spanClassesAt('> [a]: x@y.zz, w', 13)).toBe('quote quote-1');
    expect(spanClassesAt('> [a]: x@y.zz9, w', 14)).toBe('string url');
    // An escape splits its token, and a `$` or `|` inside one does not.
    expect(spanClassesAt(String.raw`> [a]: \#x`, 7)).toBe('hmd-escape-backslash string url');
    expect(spanClassesAt(String.raw`> [a]: \#x`, 8)).toBe('hmd-escape-char string url');
    expect(spanClassesAt(String.raw`> [\a]: x`, 4)).toBe('hmd-escape-char link');
    expect(spanClassesAt('> [a]: x|y$z', 11)).toBe('string url');
    // A quote fence hides the marks.
    expect(spanClassesAt('> ```\n> [a]: [[x]]', 17)).toBe('string url');
  });
  /*
   * The classes the live editor of Obsidian 1.14.5 gave these documents once it had read HTML elsewhere. Before that it
   * reads them differently, which is an Obsidian bug.
   */
  it('should leave HTML half open after a footnote reference mark that opens its line', () => {
    expect(spanClassesAt('[^<b>]', 0)).toBe('bracket footref formatting formatting-link formatting-link-start hmd-barelink tag');
    expect(spanClassesAt('[^<b>]', 2)).toBe('bracket footref hmd-barelink tag');
    expect(spanClassesAt('[^<b>]', 3)).toBe('footref hmd-barelink');
    expect(spanClassesAt('[^<b>] x\ny', 7)).toBe('');
    // The HTML takes the next line, and the one after a blank line.
    expect(spanClassesAt('[^<b>] x\ny', 9)).toBe('hmd-html-begin tag');
    expect(spanClassesAt('[^<b>]\n\nplain [x]', 8)).toBe('hmd-html-begin tag');
    expect(spanClassesAt('[^<b>]\n\nplain [x]', 15)).toBe('attribute');
  });

  // The classes the live editor of Obsidian 1.14.5 gave these documents.
  it('should read the label of a definition that opens its line as inline markdown', () => {
    const label = 'hmd-barelink hmd-footnote link';
    expect(spanClassesAt('[^*a*]: y', 3)).toBe(`em ${label}`);
    expect(spanClassesAt('[x*a*]: y', 3)).toBe(`em ${label}`);
    expect(spanClassesAt('[^`c`]: x', 3)).toBe('hmd-barelink hmd-footnote inline-code link');
    expect(spanClassesAt('[^==a==]: x', 4)).toBe('highlight hmd-barelink hmd-footnote link');
    // HTML opened in the label takes the rest of the line, unless it ends inside the label.
    expect(spanClassesAt('[^<b>]: x', 2)).toBe('bracket hmd-barelink hmd-footnote hmd-html-begin link tag');
    expect(spanClassesAt('[^<b>]: x', 3)).toBe('tag');
    expect(spanClassesAt('[^<b>]: x', 5)).toBe('');
    expect(highlight('[^<b>]: x\n    y')[1]?.classes).not.toContain('HyperMD-footnote');
    expect(spanClassesAt('[^<b></b>]: x', 10)).toBe('formatting formatting-link hmd-barelink hmd-footnote link');
  });

  // The classes the live editors of Obsidian 1.14.4 and 1.15.0 gave this document.
  it('should mark the end of emphasis, strikethrough and code spans from Obsidian 1.15 on', () => {
    const text = '*em* **strong** ***both*** ~~strike~~ `code`\n> ```\n> a ```';
    function classesAt(position: number, obsidianVersion?: string): string {
      const lines = highlight(text, obsidianVersion === undefined ? {} : { obsidianVersion });
      const classes = lines.flatMap((line) => line.spans).find((s) => s.from <= position && position < s.to)?.classes ?? [];
      // The editor renders a class once however often the mode emits it.
      return [...new Set(classes)].toSorted(compareCodeUnits).join(' ');
    }
    const closingPositions = [3, 13, 23, 35, 43, 56];
    expect(closingPositions.map((position) => classesAt(position, '1.15.0'))).toEqual([
      'em formatting formatting-em formatting-em-end',
      'formatting formatting-strong formatting-strong-end strong',
      'em formatting formatting-em formatting-em-end formatting-strong formatting-strong-end strong',
      'formatting formatting-strikethrough formatting-strikethrough-end strikethrough',
      'formatting formatting-code formatting-code-end inline-code',
      'formatting formatting-code formatting-code-end inline-code quote quote-1'
    ]);
    expect(classesAt(16, '1.15.0')).toBe('em formatting formatting-em formatting-strong strong');
    const before = closingPositions.map((position) => classesAt(position));
    expect(before).toEqual([
      'em formatting formatting-em',
      'formatting formatting-strong strong',
      'em formatting formatting-strong strong',
      'formatting formatting-strikethrough strikethrough',
      'formatting formatting-code inline-code',
      'formatting formatting-code inline-code quote quote-1'
    ]);
    expect(classesAt(16)).toBe('em formatting formatting-strong strong');
    expect(closingPositions.map((position) => classesAt(position, '1.14.5'))).toEqual(before);
    expect(classesAt(3, '1.16.0-beta')).toBe('em formatting formatting-em formatting-em-end');
    expect(classesAt(3, '2.0.0')).toBe('em formatting formatting-em formatting-em-end');
  });

  it('should run a markdown block through the fork of the markdown mode with its default options', () => {
    const lines = highlight('```markdown\n# H **b** ==h==\n- [ ] t\n```md\nx\n````');
    function classesAt(lineIndex: number, offset: number): string {
      const line = lines[lineIndex];
      const position = (line?.from ?? 0) + offset;
      return line?.spans.find((s) => s.from <= position && position < s.to)?.classes.toSorted(compareCodeUnits).join(' ') ?? '';
    }
    // No formatting classes, no highlights and no task markers, and the fork's own token types.
    expect(classesAt(1, 0)).toBe('header header-1 hmd-codeblock');
    expect(classesAt(1, 4)).toBe('header header-1 hmd-codeblock strong');
    expect(classesAt(1, 11)).toBe('header header-1 hmd-codeblock');
    expect(classesAt(2, 0)).toBe('hmd-codeblock variable-2');
    expect(classesAt(2, 2)).toBe('hmd-codeblock link variable-2');
    // A language with no mode gets CodeMirror's null mode, which styles nothing.
    expect(classesAt(4, 0)).toBe('hmd-codeblock');
  });

  it('should resume from the state after any line outside a block with the same result', { timeout: CORPUS_TEST_TIMEOUT_MS }, () => {
    const oracle = readOracle(classOracleFileName(MAIN_CLASS_ORACLE_SEED));
    for (const document of oracle.docs) {
      const lines = document.text.split('\n');
      const states: LineState[] = [];
      const full = highlightLines({
        lines,
        onLineEnd: (lineIndex, state) => {
          states[lineIndex] = state;
        }
      });
      for (let k = 0; k < lines.length - 1; k++) {
        const state = states[k];
        if (state && !isLineStateResumable(state)) {
          continue;
        }
        const resumed = highlightLines({ lines, startLine: k + 1, ...(state && { state }) });
        expect(resumed).toEqual(full.slice(k + 1));
      }
    }
  });

  it('should not take a state inside a fenced block or a script or style element as a resume point', () => {
    const lines = ['a', '```css', 'b {', '```', '<style>', 'b {', '</style>', '<script>', 'x', '</script>', '```', 'plain', '```', 'c'];
    const resumable: boolean[] = [];
    highlightLines({
      lines,
      onLineEnd: (lineIndex, state) => {
        resumable[lineIndex] = isLineStateResumable(state);
      }
    });
    // A fence with no language has no mode of its own.
    expect(resumable).toEqual([true, false, false, true, false, false, true, false, false, true, true, true, true, true]);
  });

  // The classes the live editor of Obsidian 1.15.1 gave these documents.
  it('should read an email address anywhere in inline text, up to a word boundary', () => {
    for (const text of ['x@y.zz w', 'x@y.zz, w', 'x@y.zzé', 'a x@y.zz, c', '> a@b.cc $x$ y', 'x@y.zz x@y.zz']) {
      expect(urlTexts(text)).toContain(text.includes('a@b.cc') ? 'a@b.cc' : 'x@y.zz');
    }
    for (const text of ['x@y.zz9', 'x@y.zz_', '"a b"@c.dd e', 'a@b@c.dd e', '`x@y.zz` a', '_a@b.cc_', '[^1]: x@y.zz a', '[a]: x@y.zz b', '[^1]:x@y.zz a']) {
      expect(urlTexts(text)).toEqual([]);
    }
    // A mark that starts the token is read first, even a single `=` or `~`, and the rest is the address.
    for (const text of ['*x@y.zz a', '**x@y.zz a', '_x@y.zz a', '==x@y.zz==', '~~x@y.zz~~ b', '=x@y.zz a', '~x@y.zz a', '[^1]: =x@y.zz a']) {
      expect(urlTexts(text)).toEqual(['x@y.zz']);
    }
    expect(spanClassesAt('*x@y.zz a', 1)).toBe('em url');
    expect(spanClassesAt('==x@y.zz==', 2)).toBe('highlight url');
    // Other characters are part of it, and a `$` or `|` in it breaks no token.
    for (const text of ['#x@y.zz a', 'a !x@y.zz b', 'a=x@y.zz b', '%x@y.zz a', 'x|y@z.ab c', 'a b$c@d.ee f']) {
      expect(urlTexts(text)).toEqual([/\S+@[a-z.]+[a-z]/u.exec(text)?.[0]]);
    }
    expect(urlTexts('https://a.bb/$x c')).toEqual(['https://a.bb/$x']);
    // A backtick is in no address.
    expect(urlTexts('a`b`c@d.ee f')).toEqual(['c@d.ee']);
    // A comment's `%%` takes the address after it into its token, but not right after a definition's `]:`.
    expect(urlTexts('%%x@y.zz a%%')).toEqual(['%%x@y.zz']);
    expect(spanClassesAt('%%x@y.zz a%%', 0)).toBe('comment comment-start formatting url');
    expect(urlTexts('%%a %%y@z.bb c')).toEqual(['%%y@z.bb']);
    expect(urlTexts('[^1]: %%x@y.zz a%%')).toEqual(['x@y.zz']);
    // An address that starts its line is read before math, and nowhere else.
    expect(urlTexts('$x@y.zz$ a')).toEqual(['$x@y.zz']);
    for (const text of ['a $x@y.zz$ b', '  $x@y.zz$ a', '> $x@y.zz$ a']) {
      expect(urlTexts(text)).toEqual([]);
    }
  });

  // The classes the live editor of Obsidian 1.15.1 gave these documents.
  it('should make a quote line with math lazy, and read the line after math that opens its text from its block structure on', () => {
    for (const text of ['> $x$ y', '> a $x$ y', '> > a $x$ y', '> $x$', '>$x$ y', '> $$x$$ y']) {
      expect(highlight(text)[0]?.classes).toContain('HyperMD-quote-lazy');
    }
    expect(spanClassesAt('> $x$ y', 5)).toBe('');
    expect(spanClassesAt('> $x$ y', 6)).toBe('quote quote-1');
    expect(spanClassesAt('> $x$  *y*', 7)).toBe('em formatting formatting-em quote quote-1');
    expect(spanClassesAt('> a $x$ y', 7)).toBe('quote quote-1');
    expect(spanClassesAt('> $x$, y', 5)).toBe('quote quote-1');
    // So is the line after math that opens a lazy definition's destination.
    expect(spanClassesAt('> a\n[^b]: $x$ y', 13)).toBe('');
    expect(spanClassesAt('> a\n[^b]: $x$ y', 14)).toBe('quote quote-1');
  });

  // The classes the live editor of Obsidian 1.15.1 gave these documents.
  it('should read a `[` that opens a footnote definition\'s label as link text that runs to the label\'s `]:`', () => {
    const footnoteClasses = 'hmd-barelink hmd-footnote link';
    expect(spanClassesAt('[^[a]: x', 2)).toBe(`formatting formatting-link ${footnoteClasses}`);
    expect(highlight('[^[a]: x')[0]?.spans.map((s) => s.classes.filter((c) => c === 'link').length)).toEqual([1, 2, 2, 1]);
    expect(highlight('[^[[a]: x')[0]?.spans.map((s) => [s.from, s.to])).toEqual([[0, 2], [2, 3], [3, 5], [5, 7]]);
    expect(spanClassesAt('[^[]: x', 3)).toBe(`formatting formatting-link ${footnoteClasses}`);
  });
});

// The text of each span that wears `url`.
function urlTexts(text: string): string[] {
  return highlight(text).flatMap((line) => line.spans).filter((s) => s.classes.includes('url')).map((s) => text.slice(s.from, s.to));
}
