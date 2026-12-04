import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { highlight } from './highlight.ts';

// Node's require with CodeMirror 5's Python mode file missing, as in a bundle that does not carry the mode files.
vi.mock('node:module', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:module')>();
  return {
    // eslint-disable-next-line @typescript-eslint/no-misused-spread -- The module's other exports are kept as they are, classes included, as `importOriginal` mocks do.
    ...original,
    createRequire: (url: string | URL): NodeJS.Require => {
      const realRequire = original.createRequire(url);
      return Object.assign((id: string): unknown => {
        if (id.startsWith('codemirror/mode/python/')) {
          throw new Error(`Cannot find module '${id}'`);
        }
        return realRequire(id);
      }, realRequire);
    }
  };
});

// The classes of the code line of a fenced block of the given language.
function codeLineClasses(language: string): (readonly string[])[] {
  return highlight(`\`\`\`${language}\ndef f(x): return "a"\n\`\`\``)[1]?.spans.map((span) => span.classes) ?? [];
}

describe('a fenced block whose language mode cannot be loaded', () => {
  it('should read as a block of a language with no mode, styling none of its code', () => {
    expect(codeLineClasses('python')).toEqual(codeLineClasses('no-such-language'));
  });

  it('should still style a language whose mode loads', () => {
    expect(codeLineClasses('js')).not.toEqual(codeLineClasses('no-such-language'));
  });
});
