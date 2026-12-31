import { join, resolve } from 'path'
import { describe, expect, it } from 'vitest'
import { writtenDiff } from '../writtenDiff'

const cwd = resolve('/repo')
const at = (name: string): string => join(cwd, name)
const lines = (n: number, text = 'line'): string =>
  Array.from({ length: n }, (_, i) => `${text} ${i}\n`).join('')

describe('writtenDiff', () => {
  it('shows changed and new files by their path in the project', () => {
    const diff = writtenDiff(
      [
        { path: at('src/a.ts'), before: 'one\n', after: 'two\n', changedAt: 1 },
        { path: at('src/new.ts'), before: null, after: 'x\n' }
      ],
      cwd
    )
    expect(diff).toContain('--- src/a.ts\n+++ src/a.ts\n@@ -1,1 +1,1 @@\n-one\n+two')
    expect(diff).toContain('--- /dev/null\n+++ src/new.ts\n')
    expect(diff).toContain('+x')
    expect(writtenDiff([], cwd)).toBeUndefined()
  })

  it('says why a file has no diff', () => {
    const of = (before: string | null, after: string | null, changedAt?: number): string =>
      writtenDiff([{ path: at('a'), before, after, ...(changedAt && { changedAt }) }], cwd) ?? ''
    expect(of('x', null)).toContain('the file is gone')
    expect(of(null, 'x', 1)).toContain('too large to keep its earlier text')
    expect(of('x', 'x')).toContain('same as when the job reached it')
    expect(of('x', 'a\0b')).toContain('binary')
  })

  it('limits the size, says what is missing, and keeps small files whole', () => {
    const diff = writtenDiff(
      [
        { path: at('big.ts'), before: null, after: lines(5_000) },
        { path: at('small.ts'), before: 'one\n', after: 'two\n' }
      ],
      cwd
    )!
    expect(diff.length).toBeLessThan(8_300)
    expect(diff).toContain('-one\n+two')
    expect(diff).toMatch(/\(\d+ more lines of this file's diff not shown\)/)
  })

  it('names the files there was no room for', () => {
    const writes = Array.from({ length: 200 }, (_, i) => ({
      path: at(`f${i}.ts`),
      before: null,
      after: lines(50)
    }))
    const diff = writtenDiff(writes, cwd)!
    expect(diff.length).toBeLessThan(10_000)
    expect(diff).toMatch(/no room for a diff here: f\d+\.ts/)
  })
})
