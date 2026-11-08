import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';

// These are the source-reference and tag limits used by the MCP boundary.
for (const limit of [0, 20, 100]) {
  test(`over-limit MCP-style collections reject before validating elements (limit ${limit})`, () => {
    let visits = 0;
    const element = z.unknown().superRefine((_, context) => {
      visits++;
      context.addIssue({ code: 'custom', message: 'Synthetic invalid element.' });
    });
    const schema = z.array(element).max(limit);
    const result = schema.safeParse(Array.from({ length: limit + 8 }, () => null));
    assert.equal(result.success, false);
    assert.equal(visits, 0, 'The outer bound must prevent element-validation work.');
    assert.equal(result.error.issues.length, 1);
    assert.equal(result.error.issues[0].code, 'too_big');
    assert.equal(result.error.issues[0].maximum, limit);
    if (limit === 0) assert.equal(schema.safeParse([]).success, true);
    else {
      const ordinary = schema.safeParse([null]);
      assert.equal(ordinary.success, false);
      assert.equal(visits, 1, 'In-bounds elements must retain their ordinary validation.');
      assert.equal(ordinary.error.issues[0].code, 'custom');
    }
  });
}
