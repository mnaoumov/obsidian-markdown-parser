import {
  describe,
  expect,
  it
} from 'vitest';

import type { Adapter } from './render-html.ts';

import {
  htmlRenderer,
  normalizeHtml
} from './render-html.ts';

describe('the HTML renderer', () => {
  it('refuses an adapter it does not know', () => {
    expect(() => htmlRenderer('pandoc' as Adapter, {})).toThrow('Unknown adapter');
  });
});

describe('the HTML normalization', () => {
  it('compares a target that is not valid percent-encoding as it is', () => {
    expect(normalizeHtml('<a href="%E0%A4%A">x</a>')).toBe('<a href="%E0%A4%A">x</a>');
  });

  it('decodes a valid target', () => {
    expect(normalizeHtml('<img src="a%20b.png" />')).toBe('<img src="a b.png">');
  });

  it('drops a class attribute with no value, and one whose classes the oracle drops', () => {
    expect(normalizeHtml('<p class>x</p> <a class="internal-link" href="b">y</a>')).toBe('<p>x</p><a href="b">y</a>');
  });
});
