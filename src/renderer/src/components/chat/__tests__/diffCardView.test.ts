import { describe, expect, it } from 'vitest'
import type { DiffCardFile } from '@shared/diffCard'
import { diffPreview, diffTotals, omittedNote, truncationNote } from '../diffCardView'

const patch = (body: string): string =>
  `diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -0,0 +1,2 @@\n${body}`

const full: DiffCardFile = {
  filePath: 'a.ts',
  patch: patch('+one\n+two'),
  additions: 2,
  deletions: 0
}
const big: DiffCardFile = {
  filePath: 'big.html',
  patch: '',
  additions: 900,
  deletions: 3,
  truncated: 'size'
}

describe('truncationNote', () => {
  it('explains each kind of truncation, and is null for a full patch', () => {
    expect(truncationNote(full)).toBeNull()
    expect(truncationNote(big)).toBe('Too large to show inline.')
    expect(truncationNote({ ...big, truncated: 'generated' })).toMatch(/Generated file/)
    expect(truncationNote({ ...big, truncated: 'count' })).toMatch(/too many files/)
  })
})

describe('diffPreview', () => {
  it('previews the first file that still has a patch', () => {
    const preview = diffPreview([big, full], 12)
    expect(preview).toContain('+one')
    expect(preview).not.toContain('diff --git')
  })

  it('is empty when every file was truncated', () => {
    expect(diffPreview([big], 12)).toBe('')
  })
})

describe('diffTotals and omittedNote', () => {
  it('counts files left off the card', () => {
    const omitted = { files: 3, additions: 10, deletions: 4 }
    expect(diffTotals([full, big], omitted)).toEqual({ files: 5, additions: 912, deletions: 7 })
    expect(omittedNote(omitted)).toBe('3 more files (+10 −4) not listed.')
    expect(omittedNote(undefined)).toBeNull()
  })
})
