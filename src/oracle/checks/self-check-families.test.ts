import {
  describe,
  expect,
  it
} from 'vitest';

import { selfCheckFamilyOf } from './self-check-families.ts';

describe('the self-check families', () => {
  it('sort a finding by its key and reduced note', () => {
    expect(selfCheckFamilyOf('rename:links', 'a [[[b]]')?.id).toBe('bracket-run-link');
    expect(selfCheckFamilyOf('render:links-only-in-render', '[a](b%zz)')?.id).toBe('undecodable-destination');
    expect(selfCheckFamilyOf('independence:referenceLinks', '[a\n\n[a]: b')?.id).toBe('open-bracket-hides-definition');
    expect(selfCheckFamilyOf('independence:sections', 'a\n\n b')?.id).toBe('indented-block-start');
  });

  it('leave a finding no family matches unsorted', () => {
    expect(selfCheckFamilyOf('nothing:here', '')).toBeNull();
  });
});
