import {
  describe,
  expect,
  it
} from 'vitest';

import type { CachedMetadata } from '../../metadata/types.ts';
import type {
  LiveSurfaceFile,
  LiveSurfaceRead
} from './live-surfaces.ts';

import { parseMetadata } from '../../metadata/metadata.ts';
import {
  CORPUS_TEST_TIMEOUT_MS,
  liveSurfacesOracleFileName,
  oracleObsidianVersion,
  readOracleFile
} from '../oracle-location.ts';
import { liveSurfaceFamilyCounts } from '../release-differential.ts';
import {
  judgeBacklinkCounts,
  judgeBacklinks,
  judgeOpenFile,
  judgeOutline,
  judgeProcessFrontMatter,
  judgeRenameFile,
  judgeResolvedLinks,
  LIVE_SURFACE_NOTE_COUNT,
  liveSurfaceDocuments,
  liveSurfaceNotePath,
  simulateRename
} from './live-surfaces.ts';

// The families the pinned reading falls into: a family that stops being found, or one that appears, fails the suite.
const FOUND_FAMILIES: readonly string[] = [
  'comment-line-offset',
  'editor-reformats-table',
  'front-matter-restyled',
  'outline-embed-source',
  'outline-escaped-bracket',
  'outline-inline-footnote',
  'outline-undefined-reference'
];

const file = readOracleFile(liveSurfacesOracleFileName()) as LiveSurfaceFile;

// A read of a note on which every live surface does what the cache says.
function cleanRead(markdown: string, overrides: Partial<LiveSurfaceRead> = {}): LiveSurfaceRead {
  return {
    backlinks: {},
    cache: parseMetadata(markdown),
    cacheAfterOpen: null,
    id: 'clean',
    markdown,
    outline: [],
    processedText: `---\nlivecheck: 1\n---\n${markdown}`,
    processError: null,
    renamedText: markdown,
    resolvedLinks: {},
    roundTripText: markdown,
    unresolvedLinks: {},
    ...overrides
  };
}

function processKeysOf(read: LiveSurfaceRead): string[] {
  return judgeProcessFrontMatter(read).map((finding) => finding.key);
}

function resolvedDetailsOf(read: LiveSurfaceRead): string[][] {
  return judgeResolvedLinks(read).map((finding) => [finding.key, finding.detail, finding.excerpt]);
}

describe('the live surface oracle', () => {
  it('reads the notes liveSurfaceDocuments gives', () => {
    expect(file.reads.map((read) => read.markdown)).toEqual(liveSurfaceDocuments().map((document) => document.markdown));
    expect(file.reads).toHaveLength(LIVE_SURFACE_NOTE_COUNT);
  });

  it('holds the cache parseMetadata gives, read before the note is opened', () => {
    const differing = file.reads.filter((read) => JSON.stringify(read.cache) !== JSON.stringify(parseMetadata(read.markdown, { obsidianVersion: oracleObsidianVersion() }))).map((read) => read.id);
    expect(differing).toEqual([]);
  });

  it('sorts every finding into a known family', { timeout: CORPUS_TEST_TIMEOUT_MS }, () => {
    const families = liveSurfaceFamilyCounts(file).map((family) => family.id);
    expect(families.toSorted((left, right) => left.localeCompare(right))).toEqual(FOUND_FAMILIES);
  });
});

describe('the live surface judges', () => {
  it('simulate a rename by the cache positions, keeping subpaths, aliases and extensions as written', () => {
    const note = '[[target#Heading|a]] ![[image.png]] [t](page.md) [[elsewhere]]\n';
    const metadata: CachedMetadata | null = parseMetadata(note);
    if (metadata === null) {
      throw new Error('The note has no metadata');
    }
    expect(simulateRename(note, metadata)).toBe('[[retitled-target#Heading|a]] ![[retitled-image.png]] [t](retitled-page.md) [[elsewhere]]\n');
  });

  it('see a rename that writes outside the link and one that does not round-trip', () => {
    const note = 'a [[target]]\n';
    expect(judgeRenameFile(cleanRead(note, { renamedText: 'a [[retitled-target]]\n' }))).toEqual([]);
    expect(judgeRenameFile(cleanRead(note, { renamedText: 'A [[retitled-target]]\n' })).map((finding) => finding.key)).toEqual(['renameFile:body']);
    expect(judgeRenameFile(cleanRead(note, { renamedText: 'a [[retitled-target]]\n', roundTripText: 'a [[target|target]]\n' })).map((finding) => finding.key)).toEqual(['renameFile:round-trip']);
  });

  it('nest the outline by heading level and compare its text with Reading view', () => {
    const note = '# A\n\n### B **c**\n\n## D\n';
    const outline = [{ depth: 0, text: 'A' }, { depth: 1, text: 'B c' }, { depth: 1, text: 'D' }];
    expect(judgeOutline(cleanRead(note, { outline }))).toEqual([]);
    const wrong = [{ depth: 0, text: 'A' }, { depth: 2, text: 'B **c**' }, { depth: 1, text: 'D' }];
    expect(judgeOutline(cleanRead(note, { outline: wrong })).map((finding) => finding.key)).toEqual(['outline:depth', 'outline:text']);
  });

  it('see processFrontMatter keep the body and restyle the front matter', () => {
    expect(judgeProcessFrontMatter(cleanRead('Body [[target]]\n'))).toEqual([]);
    const note = '---\ntags: [a]\n---\nBody\n';
    const processedText = '---\ntags:\n  - a\nlivecheck: 1\n---\nBody\n';
    expect(judgeProcessFrontMatter(cleanRead(note, { processedText })).map((finding) => finding.key)).toEqual(['processFrontMatter:restyled']);
  });

  it('see processFrontMatter throw, drop the front matter, change the body or a value, or restyle a new block', () => {
    expect(judgeProcessFrontMatter(cleanRead('Body\n', { processedText: null, processError: 'boom' }))).toEqual([
      { detail: 'processFrontMatter threw boom', excerpt: 'Body\n', judge: 'processFrontMatter', key: 'processFrontMatter:throws' }
    ]);
    expect(processKeysOf(cleanRead('Body\n', { processedText: 'Body\n' }))).toEqual(['processFrontMatter:no-front-matter']);
    expect(processKeysOf(cleanRead('Body\n', { processedText: '---\nlivecheck: 1\n---\nBODY\n' }))).toEqual(['processFrontMatter:body']);
    expect(processKeysOf(cleanRead('---\na: 1\n---\nB\n', { processedText: '---\na: 2\nlivecheck: 1\n---\nB\n' }))).toEqual([
      'processFrontMatter:values',
      'processFrontMatter:restyled'
    ]);
    expect(judgeProcessFrontMatter(cleanRead('B\n', { processedText: '---\nlivecheck:  1\n---\nB\n' }))).toEqual([
      { detail: 'the front matter "" was written back as "---\\nlivecheck:  1\\n---"', excerpt: '', judge: 'processFrontMatter', key: 'processFrontMatter:restyled' }
    ]);
  });

  it('name a note\'s vault path', () => {
    expect(liveSurfaceNotePath('note-1')).toBe('live-surfaces/notes/note-1.md');
  });

  it('see the Backlinks view count differ from the matches it lists', () => {
    const read = cleanRead('[[target]]\n', { backlinks: { 'live-surfaces/target.md': { api: [], pane: { content: [[0, 10]], properties: [] } } } });
    const findings = judgeBacklinkCounts({ meta: { appVersion: null, userAgent: 'test' }, paneCounts: {}, reads: [read] });
    expect(findings.map((finding) => finding.detail)).toEqual(['the Backlinks view of live-surfaces/target.md shows 0 but lists 1 matches']);
  });

  it('see a Backlinks surface add a link the cache does not have', () => {
    const position = { end: { col: 10, line: 0, offset: 10 }, start: { col: 0, line: 0, offset: 0 } };
    const read = cleanRead('x\n', {
      backlinks: { 'live-surfaces/target.md': { api: [{ link: 'target', original: '[[target]]', position }], pane: { content: [], properties: [{ key: 'up' }] } } },
      cache: null
    });
    expect(judgeBacklinks(read).map((finding) => [finding.key, finding.detail])).toEqual([
      ['backlinks:api-extra', 'api misses [] and adds ["0-10 [[target]]"]'],
      ['backlinks:pane-extra', 'pane misses [] and adds ["key up"]']
    ]);
  });

  it('see opening a note change its cache', () => {
    const findings = judgeOpenFile(cleanRead('a\n', { cache: { a: 1 }, cacheAfterOpen: { a: 2 } }));
    expect(findings).toEqual([{ detail: 'opening the note changes its cache from {"a":1} to {"a":2}', excerpt: 'a\n', judge: 'openFile', key: 'openFile:cache' }]);
  });

  it('see the Outline view list another number of headings, and fall back on the cache\'s text', () => {
    expect(judgeOutline(cleanRead('# A\n')).map((finding) => finding.detail)).toEqual(['the Outline view lists 0 of 1 headings']);
    const position = { end: { col: 4, line: 0, offset: 4 }, start: { col: 0, line: 0, offset: 0 } };
    const cache = { headings: [{ heading: 'Made  up', level: 1, position }] };
    expect(judgeOutline(cleanRead('text\n', { cache, outline: [{ depth: 0, text: 'Made up' }] }))).toEqual([]);
  });

  it('see a rename on a note with no cache, in the front matter only, and up to an unterminated last line', () => {
    expect(judgeRenameFile(cleanRead('[[target]]\n', { cache: null }))).toEqual([]);
    const note = '---\nup: "[[target]]"\n---\nx\n';
    expect(judgeRenameFile(cleanRead(note, { renamedText: '---\nup: "[[wrong]]"\n---\nx\n' })).map((finding) => finding.key)).toEqual(['renameFile:front-matter']);
    const findings = judgeRenameFile(cleanRead('a\nb [[target]]', { renamedText: 'a\nb [[retitled-target]]!' }));
    expect(findings.map((finding) => [finding.key, finding.excerpt])).toEqual([['renameFile:body', 'b [[retitled-target]]']]);
  });

  it('leave a front matter link alone when the text does not hold it as cached', () => {
    const note = '---\nup: "[[target]]"\n---\n';
    const metadata = parseMetadata(note);
    if (metadata === null) {
      throw new Error('The note has no metadata');
    }
    expect(simulateRename(note, { ...metadata, frontmatterLinks: [{ displayText: 'x', key: 'up', link: 'target', original: '[[target|x]]' }] })).toBe(note);
  });

  it('see resolvedLinks and unresolvedLinks count a link otherwise than the cache', () => {
    expect(resolvedDetailsOf(cleanRead('x\n', { cache: null, resolvedLinks: { 'x.md': 1 } }))).toEqual([
      ['resolvedLinks:resolved', 'resolvedLinks counts "x.md" 1 times, the cache 0', 'x\n']
    ]);
    expect(resolvedDetailsOf(cleanRead('a\n[[nowhere#b]]\n'))).toEqual([
      ['resolvedLinks:unresolved', 'unresolvedLinks counts "nowhere" 0 times, the cache 1', '[[nowhere#b]]']
    ]);
    expect(resolvedDetailsOf(cleanRead('---\nup: "[[nowhere]]"\n---\n'))).toEqual([
      ['resolvedLinks:unresolved', 'unresolvedLinks counts "nowhere" 0 times, the cache 1', '[[nowhere]]']
    ]);
  });
});
