import type { DecorationSet } from '@codemirror/view';

import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { EditorClassesViewUpdate } from './view.ts';

import { editorClassLanguage } from './language.ts';
import {
  decorationsOf,
  editorClassDecorations,
  EditorClassesView
} from './view.ts';

const PARSE_TIMEOUT_MS = 1e9;

// The part of a mark or line decoration's spec the tests read.
interface ClassSpec {
  readonly class?: string;
}

function listDecorations(set: DecorationSet): [number, number, string][] {
  const out: [number, number, string][] = [];
  set.between(0, Number.MAX_SAFE_INTEGER, (from, to, value) => {
    out.push([from, to, String((value.spec as ClassSpec).class)]);
  });
  return out;
}

function parsedState(document: string): EditorState {
  // eslint-disable-next-line unicorn/name-replacements -- CodeMirror's option name.
  const state = EditorState.create({ doc: document, extensions: editorClassLanguage });
  ensureSyntaxTree(state, state.doc.length, PARSE_TIMEOUT_MS);
  return state;
}

describe('editorClassDecorations', () => {
  it('should put line classes on the line and token classes on the text', () => {
    const state = parsedState('# Title\nplain *em*');
    expect(listDecorations(editorClassDecorations(state, [{ from: 0, to: state.doc.length }]))).toEqual([
      [0, 0, 'HyperMD-header HyperMD-header-1'],
      [0, 2, 'cm-formatting cm-formatting-header cm-formatting-header-1 cm-header cm-header-1'],
      [2, 7, 'cm-header cm-header-1'],
      [14, 15, 'cm-em cm-formatting cm-formatting-em'],
      [15, 17, 'cm-em'],
      [17, 18, 'cm-em cm-formatting cm-formatting-em']
    ]);
  });

  it('should decorate only the given ranges', () => {
    const state = parsedState('# One\n# Two\n# Three');
    const decorations = listDecorations(editorClassDecorations(state, [{ from: 8, to: 11 }]));
    expect(decorations).toEqual([[8, 11, 'cm-header cm-header-1']]);
  });
});

describe('EditorClassesView', () => {
  const ONE_TO_THREE = '# One\n# Two\n# Three';
  const SECOND_HEADING_TEXT = [{ from: 8, to: 11 }];
  const THIRD_HEADING_TEXT = [{ from: 14, to: 19 }];

  function update(changes: Partial<EditorClassesViewUpdate> & Pick<EditorClassesViewUpdate, 'state'>): EditorClassesViewUpdate {
    // eslint-disable-next-line unicorn/name-replacements -- CodeMirror's property name.
    return { docChanged: false, startState: changes.state, view: { visibleRanges: SECOND_HEADING_TEXT }, viewportChanged: false, ...changes };
  }

  it('should decorate the visible ranges of the view it is made for', () => {
    const view = new EditorClassesView({ state: parsedState(ONE_TO_THREE), visibleRanges: SECOND_HEADING_TEXT });
    expect(listDecorations(view.decorations)).toEqual([[8, 11, 'cm-header cm-header-1']]);
  });

  it('should hand the editor the decorations it holds', () => {
    const view = new EditorClassesView({ state: parsedState(ONE_TO_THREE), visibleRanges: SECOND_HEADING_TEXT });
    expect(decorationsOf(view)).toBe(view.decorations);
  });

  it('should keep its decorations when nothing they are built from changed', () => {
    const state = parsedState(ONE_TO_THREE);
    const view = new EditorClassesView({ state, visibleRanges: SECOND_HEADING_TEXT });
    const before = view.decorations;
    view.update(update({ state }));
    expect(view.decorations).toBe(before);
  });

  it('should decorate the new visible ranges when the viewport moves', () => {
    const state = parsedState(ONE_TO_THREE);
    const view = new EditorClassesView({ state, visibleRanges: SECOND_HEADING_TEXT });
    view.update(update({ state, view: { visibleRanges: THIRD_HEADING_TEXT }, viewportChanged: true }));
    expect(listDecorations(view.decorations)).toEqual([[14, 19, 'cm-header cm-header-1']]);
  });

  it('should decorate the new document when it changes, whatever the update says of the tree', () => {
    const view = new EditorClassesView({ state: parsedState(ONE_TO_THREE), visibleRanges: SECOND_HEADING_TEXT });
    const state = parsedState('# One\n*Two*\n# Three');
    // The update's two states share the new tree, so only the document change says the decorations are stale.
    // eslint-disable-next-line unicorn/name-replacements -- CodeMirror's property name.
    view.update(update({ docChanged: true, startState: state, state }));
    // The visible range 8-11 now holds `wo*`: the end of the emphasis and its closing mark.
    expect(listDecorations(view.decorations)).toEqual([[8, 10, 'cm-em'], [10, 11, 'cm-em cm-formatting cm-formatting-em']]);
  });

  it('should decorate the new tree when the tree changes with the document unchanged, as when the language is switched on', () => {
    // eslint-disable-next-line unicorn/name-replacements -- CodeMirror's option name.
    const startState = EditorState.create({ doc: ONE_TO_THREE });
    const view = new EditorClassesView({ state: startState, visibleRanges: SECOND_HEADING_TEXT });
    expect(listDecorations(view.decorations)).toEqual([]);
    view.update(update({ startState, state: parsedState(ONE_TO_THREE) }));
    expect(listDecorations(view.decorations)).toEqual([[8, 11, 'cm-header cm-header-1']]);
  });
});
