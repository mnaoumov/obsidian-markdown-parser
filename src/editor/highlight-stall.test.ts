import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { highlight } from './highlight.ts';

const STALLING_CHARACTER = '§';

// A mode with a defect: at one character it returns a token without reading anything.
vi.mock('./obsidian-mode.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./obsidian-mode.ts')>();
  return {
    ...original,
    createObsidianMode: (): ReturnType<typeof original.createObsidianMode> => {
      const mode = original.createObsidianMode();
      return { ...mode, token: (stream, state) => stream.peek() === STALLING_CHARACTER ? null : mode.token(stream, state) };
    }
  };
});

describe('highlight with a mode that stops advancing', () => {
  it('should fail, naming where, rather than loop for ever on the line', () => {
    expect(() => highlight(`a\n${STALLING_CHARACTER}c`)).toThrow('The mode failed to advance on line 1 at column 0');
  });
});
