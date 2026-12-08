/**
 * @file
 *
 * Measures what the lossless tree costs: `parseMdast` against `parseLossless`, and `editMarkdown` without and with
 * `lossless: true`, on the documents `src/syntax/unified/lossless.test.ts` checks (the conformance corpus, the worker
 * oracle and the spec examples). `editMarkdown` runs with a transform that changes nothing, which is the cost every
 * caller pays.
 *
 * Time and retained heap are paired: one Node process per run warms both arms of a pair up, then runs them in turns,
 * A B B A, `--passes` times, so the load of a busy machine falls on both arms alike. Each pass's time is the corpus
 * parsed once, and the run's figure for an arm is its fastest pass. The retained heap is what one pass's results keep
 * after a full collection, so it is only measured for the parse arms, whose results are trees. Peak resident set is
 * measured apart, in a process of its own per arm and run, which does one pass.
 *
 * Usage: `jiti scripts/demo/lossless-bench.ts [--runs <n>] [--passes <n>]`.
 */

import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import type { SpecOracleFile } from '../../src/oracle/spec/spec-oracle-file.ts';
import type { WorkerMetadataOracleFile } from '../../src/oracle/spec/worker-metadata.ts';

import {
  readOracleFile,
  specOracleFileName,
  workerMetadataOracleFileName
} from '../../src/oracle/oracle-location.ts';
import { CONFORMANCE_CASES } from '../../src/syntax/conformance.ts';
import { editMarkdown } from '../../src/syntax/unified/edit.ts';
import { parseLossless } from '../../src/syntax/unified/lossless.ts';
import { parseMdast } from '../../src/syntax/unified/mdast.ts';

type Arm = typeof ARMS[number];

interface Held {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Each pass swaps the results it holds.
  results: unknown[];
}

type Pair = typeof PAIRS[number];

interface PairSample {
  readonly baseMs: number;
  readonly baseRetainedMb: number;
  readonly documents: number;
  readonly losslessMs: number;
  readonly losslessRetainedMb: number;
  readonly ratio: number;
}

interface RssSample {
  readonly rssMb: number;
}

interface Timing {
  readonly ms: number;
  readonly retainedMb: number;
}

const ARMS = ['parseMdast', 'parseLossless', 'editMarkdown', 'editMarkdown lossless'] as const;
const PAIRS = [
  { base: 'parseMdast', lossless: 'parseLossless', name: 'parse' },
  { base: 'editMarkdown', lossless: 'editMarkdown lossless', name: 'edit' }
] as const;
const KB = 1024;
const MB = KB * KB;
// Pass by pass, the arms of a pair swap their order, so neither always runs second.
const ORDER_PERIOD = 2;
const PERCENT = 100;
const HALF = 0.5;
const DECIMALS = 1;

const { values } = parseArgs({
  options: {
    pair: { type: 'string' },
    passes: { default: '5', type: 'string' },
    rss: { type: 'string' },
    runs: { default: '7', type: 'string' }
  }
});

// Holds a pass's results, so a collection cannot take them before the heap is read.
const held: Held = { results: [] };

function corpus(): string[] {
  const worker = readOracleFile(workerMetadataOracleFileName()) as WorkerMetadataOracleFile;
  const spec = readOracleFile(specOracleFileName()) as SpecOracleFile;
  return [
    ...CONFORMANCE_CASES.map((testCase) => testCase.markdown),
    ...worker.docs.map((document) => document.text),
    ...spec.examples.map((example) => example.markdown)
  ];
}

function exposeGc(): () => void {
  setFlagsFromString('--expose-gc');
  return runInNewContext('gc') as () => void;
}

function format(value: number): string {
  return value.toFixed(DECIMALS);
}

function median(numbers: readonly number[]): number {
  const sorted = numbers.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length * HALF);
  return sorted.length % ORDER_PERIOD === 1 ? sorted[middle] ?? 0 : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) * HALF;
}

function noChange(): void {
  // Changes nothing: the cost measured is the one every caller pays.
}

function overhead(base: number, lossless: number): string {
  return `${format((lossless / base - 1) * PERCENT)} %`;
}

function pass(arm: Arm, documents: readonly string[]): unknown[] {
  switch (arm) {
    case 'editMarkdown': {
      return documents.map((document) => editMarkdown(document, noChange));
    }
    case 'editMarkdown lossless': {
      return documents.map((document) => editMarkdown(document, noChange, { lossless: true }));
    }
    case 'parseLossless': {
      return documents.map((document) => parseLossless(document));
    }
    case 'parseMdast': {
      return documents.map((document) => parseMdast(document));
    }
    default: {
      throw new Error(`Unknown arm ${String(arm)}.`);
    }
  }
}

function range(numbers: readonly number[]): string {
  return `${format(median(numbers))} (${format(Math.min(...numbers))}-${format(Math.max(...numbers))})`;
}

function runChild(command: string[]): string {
  const result = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1), ...command], { encoding: 'utf-8' });
  if (result.status !== 0) {
    throw new Error(`The run ${command.join(' ')} failed: ${result.stderr}`);
  }
  return result.stdout.trim().split('\n').at(-1) ?? '';
}

function runPair(pair: Pair, passes: number): void {
  const gc = exposeGc();
  const documents = corpus();
  pass(pair.base, documents);
  pass(pair.lossless, documents);
  const baseMs: number[] = [];
  const losslessMs: number[] = [];
  const ratios: number[] = [];
  let baseRetainedMb = 0;
  let losslessRetainedMb = 0;
  for (let index = 0; index < passes; index++) {
    const order = index % ORDER_PERIOD === 0 ? [pair.base, pair.lossless] : [pair.lossless, pair.base];
    const results = new Map(order.map((arm) => [arm, timed(arm, documents, gc)]));
    const base = results.get(pair.base) ?? { ms: 0, retainedMb: 0 };
    const lossless = results.get(pair.lossless) ?? { ms: 0, retainedMb: 0 };
    baseMs.push(base.ms);
    losslessMs.push(lossless.ms);
    ratios.push(lossless.ms / base.ms);
    baseRetainedMb = base.retainedMb;
    losslessRetainedMb = lossless.retainedMb;
  }
  const sample: PairSample = {
    baseMs: Math.min(...baseMs),
    baseRetainedMb,
    documents: documents.length,
    losslessMs: Math.min(...losslessMs),
    losslessRetainedMb,
    ratio: median(ratios)
  };
  process.stdout.write(`${JSON.stringify(sample)}\n`);
}

function runParent(runs: number, passes: number): void {
  const pairSamples = new Map<string, PairSample[]>(PAIRS.map((pair) => [pair.name, []]));
  const rssSamples = new Map<Arm, number[]>(ARMS.map((arm) => [arm, []]));
  for (let run = 0; run < runs; run++) {
    for (const pair of PAIRS) {
      const line = runChild(['--pair', pair.name, '--passes', String(passes)]);
      pairSamples.get(pair.name)?.push(JSON.parse(line) as PairSample);
    }
    for (const arm of ARMS) {
      rssSamples.get(arm)?.push((JSON.parse(runChild(['--rss', arm])) as RssSample).rssMb);
    }
  }
  const documents = pairSamples.get('parse')?.[0]?.documents ?? 0;
  console.log(`${String(documents)} documents, ${String(runs)} runs; time is the fastest of ${String(passes)} paired passes per run. Median (min-max) over the runs.`);
  console.log('');
  console.log('| Arm | Time, ms | Retained heap, MB | Peak RSS, MB |');
  console.log('| --- | --- | --- | --- |');
  for (const pair of PAIRS) {
    const samples = pairSamples.get(pair.name) ?? [];
    const isParse = pair.name === 'parse';
    for (
      const [arm, pick, pickRetained] of [
        [pair.base, (sample: PairSample): number => sample.baseMs, (sample: PairSample): number => sample.baseRetainedMb],
        [pair.lossless, (sample: PairSample): number => sample.losslessMs, (sample: PairSample): number => sample.losslessRetainedMb]
      ] as const
    ) {
      const retained = isParse ? range(samples.map((sample) => pickRetained(sample))) : '-';
      console.log(`| ${arm} | ${range(samples.map((sample) => pick(sample)))} | ${retained} | ${range(rssSamples.get(arm) ?? [])} |`);
    }
  }
  console.log('');
  console.log('| Lossless overhead | Time, paired | Time, fastest | Retained heap | Peak RSS |');
  console.log('| --- | --- | --- | --- | --- |');
  for (const pair of PAIRS) {
    const samples = pairSamples.get(pair.name) ?? [];
    const pairedRatios = samples.map((sample) => (sample.ratio - 1) * PERCENT);
    const fastest = overhead(Math.min(...samples.map((sample) => sample.baseMs)), Math.min(...samples.map((sample) => sample.losslessMs)));
    const retained = pair.name === 'parse'
      ? overhead(median(samples.map((sample) => sample.baseRetainedMb)), median(samples.map((sample) => sample.losslessRetainedMb)))
      : '-';
    const rss = overhead(median(rssSamples.get(pair.base) ?? []), median(rssSamples.get(pair.lossless) ?? []));
    console.log(`| ${pair.lossless} over ${pair.base} | ${range(pairedRatios)} % | ${fastest} | ${retained} | ${rss} |`);
  }
}

function runRss(arm: Arm): void {
  pass(arm, corpus());
  const sample: RssSample = { rssMb: process.resourceUsage().maxRSS / KB };
  process.stdout.write(`${JSON.stringify(sample)}\n`);
}

function timed(arm: Arm, documents: readonly string[], gc: () => void): Timing {
  held.results = [];
  gc();
  const before = process.memoryUsage().heapUsed;
  const start = performance.now();
  held.results = pass(arm, documents);
  const ms = performance.now() - start;
  gc();
  const retainedMb = (process.memoryUsage().heapUsed - before) / MB;
  held.results = [];
  return { ms, retainedMb };
}

const passes = Number(values.passes);
const pairName = values.pair;
const rssArm = values.rss;
if (pairName !== undefined) {
  const pair = PAIRS.find((candidate) => candidate.name === pairName);
  if (pair === undefined) {
    throw new Error(`Unknown pair ${pairName}.`);
  }
  runPair(pair, passes);
} else if (rssArm === undefined) {
  runParent(Number(values.runs), passes);
} else {
  runRss(rssArm as Arm);
}
