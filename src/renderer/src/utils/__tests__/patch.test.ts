import { describe, expect, it } from 'vitest'
import { reconstructFromPatch } from '../patch'

describe('reconstructFromPatch', () => {
  it('keeps changed lines that look like file headers', () => {
    const patch = [
      'diff --git a/q.sql b/q.sql',
      '--- a/q.sql',
      '+++ b/q.sql',
      '@@ -1,3 +1,3 @@',
      ' select 1;',
      '--- old comment',
      '+++i;',
      '@@ -9,1 +9,1 @@',
      '----',
      '+done'
    ].join('\n')

    expect(reconstructFromPatch(patch)).toEqual({
      original: 'select 1;\n-- old comment\n---',
      modified: 'select 1;\n++i;\ndone'
    })
  })
})
