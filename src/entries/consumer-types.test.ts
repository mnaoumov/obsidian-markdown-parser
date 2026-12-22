import type {
  CompilerHost,
  CompilerOptions,
  Diagnostic
} from 'typescript';

// eslint-disable-next-line import-x/no-nodejs-modules -- The compiler host answers for the folders of its files.
import { dirname } from 'node:path/posix';
import {
  createCompilerHost,
  createProgram,
  flattenDiagnosticMessageText,
  getPreEmitDiagnostics,
  ModuleKind,
  parseJsonConfigFileContent,
  readConfigFile,
  ScriptTarget,
  sys
} from 'typescript';
import {
  describe,
  expect,
  it
} from 'vitest';

const PACKAGE_NAME = '@mnaoumov/obsidian-markdown-parser';
const TIMEOUT_IN_MILLISECONDS = 300_000;

// The packages come first, so their declarations are the ones the parser's have to agree with.
const CONSUMER_SOURCE = `
import type { Nodes, RootContent } from 'mdast';
import type { InlineMath, Math } from 'mdast-util-math';
import type { ConstructName } from 'mdast-util-to-markdown';

import { frontmatterFromMarkdown } from 'mdast-util-frontmatter';
import { gfmFootnoteFromMarkdown } from 'mdast-util-gfm-footnote';
import { mathFromMarkdown } from 'mdast-util-math';
import { parseMdast, stringifyMdast } from '${PACKAGE_NAME}/mdast';
import type { InlineMath as ParserInlineMath, MathBlock } from '${PACKAGE_NAME}/mdast';

export const extensions = [frontmatterFromMarkdown(), gfmFootnoteFromMarkdown(), mathFromMarkdown()];
export const markdown: string = stringifyMdast(parseMdast('$$\\na\\n$$'));
export const constructs: ConstructName[] = ['footnoteDefinition', 'footnoteReference', 'highlight', 'mathFlow'];

export function toParserMath(math: Math, inlineMath: InlineMath): [MathBlock, ParserInlineMath] {
  return [math, inlineMath];
}

export function toUtilMath(math: MathBlock, inlineMath: ParserInlineMath): [Math, InlineMath] {
  return [math, inlineMath];
}

export function mathOf(node: Nodes | RootContent): Math | InlineMath | undefined {
  return node.type === 'math' || node.type === 'inlineMath' ? node : undefined;
}
`;

describe('the published declarations', () => {
  it('type-check in a consumer beside the mdast packages that declare the same nodes, without skipLibCheck', () => {
    // The declarations go to a folder that exists only in memory, inside the repository so its packages resolve.
    const root = sys.getCurrentDirectory().replaceAll('\\', '/');
    const consumerFolder = `${root}/dist/consumer-types`;
    const libraryFolder = `${consumerFolder}/lib`;
    const consumerFile = `${consumerFolder}/index.ts`;
    const files = new Map([[consumerFile, CONSUMER_SOURCE]]);

    const buildConfig = parseJsonConfigFileContent(readConfigFile(`${root}/tsconfig.build.json`, (path) => sys.readFile(path)).config, sys, root);
    createProgram(buildConfig.fileNames, {
      ...buildConfig.options,
      emitDeclarationOnly: true,
      incremental: false,
      // eslint-disable-next-line unicorn/name-replacements -- The compiler option's name.
      outDir: libraryFolder
    }).emit(undefined, (fileName, text) => {
      files.set(fileName, text);
    });
    expect(files.has(`${libraryFolder}/entries/mdast.d.ts`)).toBe(true);

    const options: CompilerOptions = {
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.NodeNext,
      noEmit: true,
      paths: { [`${PACKAGE_NAME}/*`]: [`${libraryFolder}/entries/*.d.ts`] },
      skipLibCheck: false,
      strict: true,
      target: ScriptTarget.ES2024,
      types: []
    };
    const program = createProgram([consumerFile], options, createHostWithFiles(options, files));
    expect(getPreEmitDiagnostics(program).map((diagnostic) => formatDiagnostic(diagnostic))).toEqual([]);
  }, TIMEOUT_IN_MILLISECONDS);
});

function createHostWithFiles(options: CompilerOptions, files: ReadonlyMap<string, string>): CompilerHost {
  const diskHost = createCompilerHost(options);
  // The `getSourceFile` of a host reads through its own `readFile`, so the overrides are set on the host itself.
  const host = createCompilerHost(options);
  const folders = new Set(Array.from(files.keys(), (file) => dirname(file)));
  host.directoryExists = (folder): boolean => folders.has(folder) || (diskHost.directoryExists?.(folder) ?? true);
  host.fileExists = (file): boolean => files.has(file) || diskHost.fileExists(file);
  host.readFile = (file): string | undefined => files.get(file) ?? diskHost.readFile(file);
  return host;
}

function formatDiagnostic({ code, file, messageText }: Diagnostic): string {
  return `${file?.fileName ?? ''}: TS${String(code)}: ${flattenDiagnosticMessageText(messageText, '\n')}`;
}
