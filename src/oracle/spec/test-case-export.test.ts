import {
  describe,
  expect,
  it
} from 'vitest';

import type { EditingModesFile } from '../modes/editing-modes.ts';
import type {
  ForumIssueFile,
  ForumIssueRead
} from '../modes/forum-issues.ts';
import type { QuirkProbeFile } from './quirk-probes.ts';
import type { GfmReferenceFile } from './reference-html.ts';
import type { SpecOracleFile } from './spec-oracle-file.ts';
import type { WorkerMetadataOracleFile } from './worker-metadata.ts';

import { JUDGED_SAMPLES } from '../modes/mode-judge-samples.ts';
import {
  editingModesOracleFileName,
  forumIssueOracleFileName,
  PINNED_ORACLE_DIRECTORY,
  quirkProbeOracleFileName,
  readOracleFile,
  specOracleFileName,
  workerMetadataOracleFileName
} from '../oracle-location.ts';
import { QUIRK_PROBES } from './quirk-probes.ts';
import {
  GFM_REFERENCE_FILE_NAME,
  gfmReferenceHtml,
  isSameAsReference,
  renderCommonMarkReference
} from './reference-html.ts';
import {
  exampleKey,
  readingViewDifferences,
  SPEC_DIFFERENCES,
  specDifferenceKeys,
  strictLineBreakDifferences
} from './spec-quirks.ts';
import { buildTestCaseSuites } from './test-case-export.ts';

const SPEC = readOracleFile(specOracleFileName()) as SpecOracleFile;
const PROBES = readOracleFile(quirkProbeOracleFileName()) as QuirkProbeFile;
const WORKER = readOracleFile(workerMetadataOracleFileName()) as WorkerMetadataOracleFile;
const FORUM = readOracleFile(forumIssueOracleFileName()) as ForumIssueFile;
const GFM_REFERENCE = readOracleFile(GFM_REFERENCE_FILE_NAME, PINNED_ORACLE_DIRECTORY) as GfmReferenceFile;
const EDITING_MODES = readOracleFile(editingModesOracleFileName()) as EditingModesFile;
const SUITES = buildTestCaseSuites(SPEC, PROBES, WORKER, FORUM, GFM_REFERENCE, EDITING_MODES);
const SPEC_CASES = [...SUITES.commonmark.cases, ...SUITES.gfm.cases];
const ALL_SUITES = [
  SUITES.commonmark,
  SUITES.commonmarkFailing,
  SUITES.gfm,
  SUITES.gfmFailing,
  SUITES.commonmarkNoSpecFailing,
  SUITES.gfmNoSpecFailing,
  SUITES.metadata,
  SUITES.editorVsReadingView,
  SUITES.editorVsReadingViewAll,
  SUITES.metadataFailing
];
const FORUM_EDITING_MODE_CASES = 14;
const METADATA_ISSUE_CASES = 11;
const EXPECTED_METADATA_CASES = 7;
const WORKER_THROWS_ON_BLANK_LINK_DESTINATION = 19;
const QUIRK_PROBE_COUNT = 169;
const COMMONMARK_NO_SPEC_FAILING_CASES = 70;
const GFM_NO_SPEC_FAILING_CASES = 27;
const SOFT_LINE_BREAKS = 'soft line breaks are hard';
const MISPLACED_LINK_CASES = 3;
const LINK_SOURCE = '[[target]]';

interface IdentifiedCase {
  readonly id: string;
}

interface Link {
  readonly original: string;
  readonly position: LinkPosition;
}

interface LinkPoint {
  readonly offset: number;
}

interface LinkPosition {
  readonly end: LinkPoint;
  readonly start: LinkPoint;
}

// The oracles a test swaps in for the pinned ones.
interface OracleOverrides {
  readonly editingModes?: EditingModesFile;
  readonly forum?: ForumIssueFile;
  readonly probes?: QuirkProbeFile;
  readonly spec?: SpecOracleFile;
  readonly worker?: WorkerMetadataOracleFile;
}

interface WithLinks {
  readonly links: readonly Link[];
}

function ids(cases: readonly IdentifiedCase[]): Set<string> {
  return new Set(cases.map((testCase) => testCase.id));
}

describe('the exported test cases', () => {
  it('hold every document of each oracle once, under an id unique in its suite', () => {
    expect(SPEC_CASES.map((testCase) => exampleKey(testCase))).toEqual(SPEC.examples.map((read) => exampleKey(read)));
    expect(SUITES.commonmark.cases.every((testCase) => testCase.suite === 'commonmark')).toBe(true);
    expect(SUITES.gfm.cases.every((testCase) => testCase.suite === 'gfm')).toBe(true);
    expect(SUITES.metadata.cases).toHaveLength(WORKER.docs.length);
    for (const suite of ALL_SUITES) {
      expect(ids(suite.cases).size).toBe(suite.cases.length);
    }
  });

  it('give every spec example the reading view departs on, and only those, its departures', () => {
    const departing = SPEC_CASES.filter((testCase) => testCase.departures?.some((departure) => departure.name !== SOFT_LINE_BREAKS) === true).map((testCase) => exampleKey(testCase));
    expect(new Set(departing)).toEqual(new Set(readingViewDifferences(SPEC)));
    const withDepartures = SPEC_CASES.filter((testCase) => testCase.departures !== undefined).length;
    const listed = new Set(SPEC_DIFFERENCES.flatMap((difference) => specDifferenceKeys(difference)));
    expect(withDepartures).toBe(listed.size);
  });

  it('keep in the failing files the full files\' cases the reading view departs on, unchanged, and nothing else', () => {
    const departing = new Set(readingViewDifferences(SPEC));
    for (const [full, subset] of [[SUITES.commonmark, SUITES.commonmarkFailing], [SUITES.gfm, SUITES.gfmFailing]] as const) {
      expect(subset.cases).toEqual(full.cases.filter((testCase) => departing.has(exampleKey(testCase))));
      expect(subset.cases.every((testCase) => testCase.departures?.some((departure) => departure.name !== SOFT_LINE_BREAKS) === true)).toBe(true);
    }
    expect(SUITES.commonmarkFailing.cases.length + SUITES.gfmFailing.cases.length).toBe(departing.size);
  });

  it('keep in the no-spec files the quirk probes the reading view departs from the reference implementation on, with its HTML', () => {
    const files = [
      { preset: 'commonmark', render: renderCommonMarkReference, suite: SUITES.commonmarkNoSpecFailing },
      { preset: 'gfm', render: (markdown: string): string => gfmReferenceHtml(GFM_REFERENCE, markdown), suite: SUITES.gfmNoSpecFailing }
    ] as const;
    for (const { preset, render, suite } of files) {
      const departing = PROBES.probes.filter((probe) => probe.preset === preset && !isSameAsReference(probe.html, render(probe.markdown)));
      expect(suite.cases.map((testCase) => testCase.markdown)).toEqual(departing.map((probe) => probe.markdown));
      expect(suite.cases.every((testCase) => testCase.referenceHtml === render(testCase.markdown))).toBe(true);
    }
    expect(SUITES.commonmarkNoSpecFailing.referenceImplementation).toBe('commonmark.js@0.31.2');
    expect(SUITES.gfmNoSpecFailing.referenceImplementation).toBe('cmark-gfm@0.29.0.gfm.13');
    expect(SUITES.commonmarkNoSpecFailing.cases).toHaveLength(COMMONMARK_NO_SPEC_FAILING_CASES);
    expect(SUITES.gfmNoSpecFailing.cases).toHaveLength(GFM_NO_SPEC_FAILING_CASES);
    expect(QUIRK_PROBES).toHaveLength(QUIRK_PROBE_COUNT);
  });

  it('carry the default line breaks\' HTML on exactly the examples it changes', () => {
    const changed = SPEC_CASES.filter((testCase) => testCase.obsidianReadingViewHtmlSoftBreaksAsHard !== undefined).map((testCase) => exampleKey(testCase));
    expect(new Set(changed)).toEqual(new Set(strictLineBreakDifferences(SPEC)));
  });

  it('hold the forum issues: the editing modes\' disagreements with Reading view, and the metadata cache faults', () => {
    expect(SUITES.editorVsReadingView.cases).toHaveLength(FORUM_EDITING_MODE_CASES + JUDGED_SAMPLES.length);
    expect(new Set(SUITES.editorVsReadingView.cases.map((testCase) => testCase.issue))).toEqual(new Set([...Array.from({ length: 8 }, (_, index) => `issue-${String(index + 5)}`), 'issue-existing-50661', 'judged']));
    const samples = SUITES.metadataFailing.cases.filter((testCase) => testCase.id.startsWith('issue-'));
    expect(samples).toHaveLength(METADATA_ISSUE_CASES);
    expect(new Set(samples.map((testCase) => testCase.issue))).toEqual(new Set(['issue-1', 'issue-3', 'issue-4', 'issue-topic-119821']));
    expect(SUITES.metadataFailing.cases.filter((testCase) => testCase.expectedMetadata !== undefined)).toHaveLength(EXPECTED_METADATA_CASES);
  });

  it('keep in the failing metadata file every worker document the worker threw on, unchanged, each under the issue of its trigger', () => {
    const throws = SUITES.metadata.cases.filter((testCase) => testCase.metadata === null);
    const failing = SUITES.metadataFailing.cases.slice(0, throws.length);
    expect(failing.map(({ id, markdown, metadata, obsidianVersion }) => ({ id, markdown, metadata, obsidianVersion }))).toEqual(throws);
    expect(SUITES.metadataFailing.cases).toHaveLength(throws.length + METADATA_ISSUE_CASES);
    expect(failing.filter((testCase) => testCase.issue === 'issue-1')).toHaveLength(WORKER_THROWS_ON_BLANK_LINK_DESTINATION);
    // Obsidian 1.15.1 reads a key `hasOwnProperty`, so no document throws on issue 2.
    expect(failing.filter((testCase) => testCase.issue === 'issue-2')).toEqual([]);
  });

  it('give each editing mode case Source mode, Live Preview and Reading view, with one Source mode line per markdown line', () => {
    for (const testCase of SUITES.editorVsReadingView.cases) {
      const read = testCase.issue === 'judged' ? EDITING_MODES.reads.find((candidate) => candidate.id === testCase.id) : FORUM.reads.find((candidate) => candidate.markdown === testCase.markdown);
      expect(testCase.obsidianSourceModeHtml).toBe(read?.sourceModeHtml);
      expect(testCase.obsidianLivePreviewHtml).toBe(read?.livePreviewHtml);
      expect(testCase.obsidianReadingViewHtml).toBe(read?.html);
      expect(testCase.obsidianSourceModeHtml.match(/<div class="cm-line[ "]/gu)).toHaveLength(testCase.markdown.split('\n').length);
      expect(testCase.differsIn.length).toBeGreaterThan(0);
    }
  });

  it('hold in the all file every editing mode read and forum sample, and every failing case unchanged under its id', () => {
    const all = SUITES.editorVsReadingViewAll.cases;
    expect(all).toHaveLength(EDITING_MODES.reads.length + FORUM_EDITING_MODE_CASES);
    const byId = new Map(all.map((testCase) => [testCase.id, testCase]));
    for (const testCase of SUITES.editorVsReadingView.cases) {
      const full = byId.get(testCase.id);
      expect([full?.markdown, full?.obsidianSourceModeHtml, full?.obsidianLivePreviewHtml, full?.obsidianReadingViewHtml]).toEqual([testCase.markdown, testCase.obsidianSourceModeHtml, testCase.obsidianLivePreviewHtml, testCase.obsidianReadingViewHtml]);
    }
  });

  it('expect of the metadata issues what the worker gives once the fault is out', () => {
    const byId = new Map(SUITES.metadataFailing.cases.map((testCase) => [testCase.id, testCase]));
    for (const id of ['issue-1-1', 'issue-1-2']) {
      expect(byId.get(id)?.metadata).toBeNull();
      expect(byId.get(id)?.expectedMetadata).toMatchObject({ headings: [{ heading: 'Heading' }], links: [{ link: 'Target' }], tags: [{ tag: '#tag' }] });
    }
    expect(byId.get('issue-1-1')?.expectedMetadata).toMatchObject({ frontmatter: { k: '[text]()' } });
    // Obsidian 1.15.1 gives issue 2's samples the metadata they should have, so they are left out.
    expect([byId.has('issue-2-1'), byId.has('issue-2-2')]).toEqual([false, false]);
    for (const id of ['issue-3-1', 'issue-3-2']) {
      expect(byId.get(id)?.expectedMetadata).toMatchObject({ sections: [{ type: 'paragraph' }, ...(id === 'issue-3-1' ? [{ id: 'abc', type: 'footnoteDefinition' }] : [])] });
    }
  });

  it('expect of the misplaced links the link where its source text is', () => {
    const samples = SUITES.metadataFailing.cases.filter((testCase) => testCase.issue === 'issue-topic-119821');
    expect(samples).toHaveLength(MISPLACED_LINK_CASES);
    for (const testCase of samples) {
      const [actual] = (testCase.metadata as WithLinks).links;
      const [expected] = (testCase.expectedMetadata as WithLinks).links;
      expect(actual?.original).not.toBe(LINK_SOURCE);
      expect(testCase.markdown.slice(expected?.position.start.offset, expected?.position.end.offset)).toBe(LINK_SOURCE);
      expect(expected?.original).toBe(LINK_SOURCE);
    }
  });

  it('state one Obsidian version, the oracles\'', () => {
    for (const suite of ALL_SUITES) {
      expect(suite.obsidianVersion).toBe(WORKER.meta.appVersion);
      expect(new Set(suite.cases.map((testCase) => testCase.obsidianVersion))).toEqual(new Set([suite.obsidianVersion]));
    }
  });
});

describe('the test case export, on oracles that do not fit together', () => {
  const noSpec: SpecOracleFile = { ...SPEC, examples: [] };
  const noProbes: QuirkProbeFile = { ...PROBES, probes: [] };

  function build(overrides: OracleOverrides): void {
    buildTestCaseSuites(overrides.spec ?? noSpec, overrides.probes ?? noProbes, overrides.worker ?? { ...WORKER, docs: [] }, overrides.forum ?? FORUM, GFM_REFERENCE, overrides.editingModes ?? EDITING_MODES);
  }

  it('needs every oracle to name its Obsidian version', () => {
    expect(() => {
      build({ spec: { ...noSpec, meta: { ...noSpec.meta, appVersion: null } } });
    }).toThrow('The oracle names no Obsidian version');
  });

  it('needs a note for every quirk a probe shows', () => {
    const [probe] = PROBES.probes;
    if (probe === undefined) {
      throw new Error('The probe oracle holds no probe');
    }
    expect(() => {
      build({ probes: { ...noProbes, probes: [{ ...probe, preset: 'commonmark', quirk: 'unnamed' as typeof probe.quirk }] } });
    }).toThrow('No note for the quirk unnamed');
  });

  it('needs a read of every judged sample and every forum sample, with both editing modes for an editor sample', () => {
    expect(() => {
      build({ editingModes: { ...EDITING_MODES, reads: [] } });
    }).toThrow(`The editing mode oracle has no read of ${JUDGED_SAMPLES[0]?.id ?? ''}`);
    expect(() => {
      build({ forum: { ...FORUM, reads: [] } });
    }).toThrow('The forum issue oracle has no read of');
    const withoutModes: ForumIssueRead[] = FORUM.reads.map((read) => ({ html: read.html, markdown: read.markdown, metadata: read.metadata, nodes: read.nodes }));
    expect(() => {
      build({ forum: { ...FORUM, reads: withoutModes } });
    }).toThrow('The forum issue oracle has no editing mode read of');
  });

  it('needs a known trigger for every document the worker threw on', () => {
    expect(() => {
      build({ worker: { ...WORKER, docs: [{ metadata: null, set: 'plain', text: 'Plain text.\n' }] } });
    }).toThrow('The worker threw on plain-1, and no known trigger explains it');
  });
});
