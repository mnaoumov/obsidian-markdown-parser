// CSpell:ignore ampx nosuchname -- character references HTML does not define, on purpose.
import {
  describe,
  expect,
  it
} from 'vitest';

import {
  decodeObsidianCharacterReferences,
  isObsidianHtmlComment,
  isObsidianTableRow,
  matchObsidianAutolink,
  matchObsidianCharacterReference,
  obsidianHtmlBlockKind,
  obsidianTableAlignments,
  obsidianTableCells,
  parseObsidianDefinition
} from './quirk-rules.ts';

describe('matchObsidianAutolink', () => {
  it.each([
    ['<mailto:a@b.c>', { length: 14, text: 'a@b.c', url: 'mailto:a@b.c' }],
    ['<a@b.c>', { length: 7, text: 'a@b.c', url: 'mailto:a@b.c' }],
    ['<https://x.y>', { length: 13, text: 'https://x.y', url: 'https://x.y' }]
  ])('reads %j', (text, autolink) => {
    expect(matchObsidianAutolink(text)).toEqual(autolink);
  });

  it.each(['<a b>', '<ab>', 'ab'])('reads no autolink in %j', (text) => {
    expect(matchObsidianAutolink(text)).toBeNull();
  });
});

describe('matchObsidianCharacterReference', () => {
  it.each(
    [
      ['&', false, null],
      ['& ', false, null],
      ['&amp;', false, { length: 5, value: '&' }],
      ['&ampx', false, { length: 4, value: '&' }],
      ['&ampx', true, null],
      ['&amp', false, { length: 4, value: '&' }],
      ['&#x41', false, { length: 5, value: 'A' }],
      ['&nosuchname;', false, null],
      ['&#65;', false, { length: 5, value: 'A' }],
      ['&#65', false, { length: 4, value: 'A' }],
      ['&#65', true, null],
      ['&#X41;', false, { length: 6, value: 'A' }],
      ['&#;', false, null],
      ['&#xD800;', false, { length: 8, value: '�' }],
      ['&#1114112;', false, { length: 10, value: '�' }],
      ['&#128;', false, { length: 6, value: '€' }]
    ] as const
  )('reads %j (semicolon required: %j)', (text, requiresSemicolon, reference) => {
    expect(matchObsidianCharacterReference(text, requiresSemicolon)).toEqual(reference);
  });
});

describe('decodeObsidianCharacterReferences', () => {
  it('decodes the references it finds and keeps a lone ampersand', () => {
    expect(decodeObsidianCharacterReferences('a &amp b & c &#65;')).toBe('a & b & c A');
    expect(decodeObsidianCharacterReferences('a &amp b', true)).toBe('a &amp b');
  });
});

describe('isObsidianHtmlComment', () => {
  it.each([
    ['<!-- a -->', true],
    ['<!---->', true],
    ['<!--> a -->', false],
    ['<!-- a -- b -->', false]
  ])('reads %j', (text, isComment) => {
    expect(isObsidianHtmlComment(text)).toBe(isComment);
  });
});

describe('isObsidianTableRow', () => {
  it.each([
    ['a | b', true],
    ['| a', false]
  ])('reads %j', (line, isRow) => {
    expect(isObsidianTableRow(line)).toBe(isRow);
  });
});

describe('obsidianHtmlBlockKind', () => {
  it.each([
    ['<pre>', { canInterrupt: true, type: 'html' }],
    ['<!-- a', { canInterrupt: true, type: 'comment' }],
    ['<?php', { canInterrupt: true, type: 'processingInstruction' }],
    ['<div class="a">', { canInterrupt: true, type: 'html' }],
    ['<span>', { canInterrupt: false, type: 'html' }]
  ])('reads %j', (line, kind) => {
    expect(obsidianHtmlBlockKind(line)).toMatchObject(kind);
  });

  it.each(['<textarea x', 'text'])('reads no HTML block in %j', (line) => {
    expect(obsidianHtmlBlockKind(line)).toBeNull();
  });
});

describe('obsidianTableAlignments', () => {
  it.each([
    ['| :-- | --: | :-: | --- |', ['left', 'right', 'center', null]],
    ['--|--', [null, null]],
    [':', ['left']],
    ['|', null],
    ['| -- || -- |', null],
    ['| -x |', null]
  ])('reads %j', (line, alignments) => {
    expect(obsidianTableAlignments(line)).toEqual(alignments);
  });
});

describe('obsidianTableCells', () => {
  it.each([
    ['| a | b |', [{ from: 2, to: 3 }, { from: 6, to: 7 }]],
    ['a | b', [{ from: 0, to: 1 }, { from: 4, to: 5 }]],
    ['  | a', [{ from: 2, to: 2 }, { from: 4, to: 5 }]],
    ['|a\\|b|c\\', [{ from: 1, to: 5 }, { from: 6, to: 8 }]]
  ])('reads %j', (line, cells) => {
    expect(obsidianTableCells(line)).toEqual(cells);
  });
});

describe('parseObsidianDefinition', () => {
  it.each(
    [
      ['x', true, null],
      ['[a', true, null],
      ['[a', false, 'pending'],
      ['[\\]]: b', true, { destination: { from: 6, to: 7 }, label: { from: 0, to: 4 }, length: 7, title: null }],
      ['[]: b', true, null],
      ['[a] b', true, null],
      ['[a]:', false, 'pending'],
      ['[a]: <b', false, 'pending'],
      ['[a]: <b]>', true, null],
      ['[a]: <b>', true, { destination: { from: 5, to: 8 }, label: { from: 0, to: 3 }, length: 8, title: null }],
      ['[a]: <>b', true, { destination: { from: 7, to: 8 }, label: { from: 0, to: 3 }, length: 8, title: null }],
      ['[a]: <>', true, null],
      ['[a]: ]', true, null],
      ['[a]: b', false, 'pending'],
      ['[a]: b \nc', true, { destination: { from: 5, to: 6 }, label: { from: 0, to: 3 }, length: 7, title: null }],
      ['[a]: b c', true, null],
      ['[a]: b"t"', true, { destination: { from: 5, to: 9 }, label: { from: 0, to: 3 }, length: 9, title: null }],
      ['[a]: <b>"t"', true, null],
      ['[a]: b "t', false, 'pending'],
      ['[a]: b "t\n', false, 'pending'],
      ['[a]: b "t\n\n"', true, null],
      ['[a]: b (t\n)', true, null],
      ['[a]: b "t\nu"', true, { destination: { from: 5, to: 6 }, label: { from: 0, to: 3 }, length: 12, title: { from: 7, to: 12 } }],
      ['[a]: b \'t\' ', false, 'pending'],
      ['[a]: b \'t\' ', true, { destination: { from: 5, to: 6 }, label: { from: 0, to: 3 }, length: 11, title: { from: 7, to: 10 } }],
      ['[a]: b (t)\nc', true, { destination: { from: 5, to: 6 }, label: { from: 0, to: 3 }, length: 10, title: { from: 7, to: 10 } }],
      ['[a]: b (t) c', true, null]
    ] as const
  )('reads %j (whole block: %j)', (text, isEnd, definition) => {
    expect(parseObsidianDefinition(text, isEnd)).toEqual(definition);
  });
});
