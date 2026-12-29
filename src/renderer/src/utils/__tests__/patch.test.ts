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

  it("reads no code from a patch without hunks, or from the next file's headers", () => {
    const empty = 'diff --git a/e b/e\nnew file mode 100644\n--- /dev/null\n+++ b/e'
    expect(reconstructFromPatch(empty)).toEqual({ original: '', modified: '' })

    const file = (name: string): string =>
      `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-old ${name}\n+new ${name}`
    expect(reconstructFromPatch(`${file('x')}\n${file('y')}`)).toEqual({
      original: 'old x\nold y',
      modified: 'new x\nnew y'
    })
  })
})
