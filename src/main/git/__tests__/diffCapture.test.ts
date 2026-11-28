// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { DIFF_CAPS, captureDiffFiles, isGeneratedPath, type ChangedFile } from '../diffCapture'

const file = (filePath: string, additions = 1, deletions = 0): ChangedFile => ({
  filePath,
  additions,
  deletions
})

const patchOf = (size: number): string => 'x'.repeat(size)

describe('isGeneratedPath', () => {
  it('matches artifact versions, lockfiles and minified bundles', () => {
    expect(isGeneratedPath('.kleron/artifacts/mock/v3.html')).toBe(true)
    expect(isGeneratedPath('package-lock.json')).toBe(true)
    expect(isGeneratedPath('apps/web/pnpm-lock.yaml')).toBe(true)
    expect(isGeneratedPath('vendor/lib.min.js')).toBe(true)
    expect(isGeneratedPath('dist/app.js.map')).toBe(true)
  })

  it('leaves source files alone', () => {
    expect(isGeneratedPath('src/main/index.ts')).toBe(false)
    expect(isGeneratedPath('.kleron/board/card.md')).toBe(false)
    expect(isGeneratedPath('docs/lockfile-notes.md')).toBe(false)
  })
})

describe('captureDiffFiles', () => {
  it('keeps patches under the caps in full', async () => {
    const result = await captureDiffFiles([file('a.ts'), file('b.ts')], async (p) => `+${p}`)
    expect(result).toEqual({
      files: [
        { filePath: 'a.ts', additions: 1, deletions: 0, patch: '+a.ts' },
        { filePath: 'b.ts', additions: 1, deletions: 0, patch: '+b.ts' }
      ]
    })
  })

  it('drops a patch over the per-file cap but keeps its line counts', async () => {
    const result = await captureDiffFiles([file('big.html', 900, 10)], async () =>
      patchOf(DIFF_CAPS.perFile + 1)
    )
    expect(result.files).toEqual([
      { filePath: 'big.html', additions: 900, deletions: 10, patch: '', truncated: 'size' }
    ])
  })

  it('never diffs generated paths', async () => {
    const diff = vi.fn(async () => '+x')
    const result = await captureDiffFiles(
      [file('.kleron/artifacts/a/v2.html'), file('yarn.lock'), file('src/a.ts')],
      diff
    )
    expect(diff).toHaveBeenCalledTimes(1)
    expect(diff).toHaveBeenCalledWith('src/a.ts')
    expect(result.files.map((f) => f.truncated)).toEqual(['generated', 'generated', undefined])
  })

  it('lists files past the patch limit without diffing them', async () => {
    const changed = Array.from({ length: DIFF_CAPS.patchedFiles + 5 }, (_, i) => file(`f${i}.ts`))
    const diff = vi.fn(async () => '+x')
    const result = await captureDiffFiles(changed, diff)
    expect(diff).toHaveBeenCalledTimes(DIFF_CAPS.patchedFiles)
    expect(result.files).toHaveLength(changed.length)
    expect(result.files.at(-1)).toMatchObject({ filePath: 'f204.ts', truncated: 'count' })
  })

  it('runs only a few git diffs at a time', async () => {
    let running = 0
    let peak = 0
    const changed = Array.from({ length: 1093 }, (_, i) => file(`f${i}.ts`))
    await captureDiffFiles(changed, async () => {
      running++
      peak = Math.max(peak, running)
      await new Promise((r) => setTimeout(r, 0))
      running--
      return '+x'
    })
    expect(peak).toBeLessThanOrEqual(DIFF_CAPS.concurrency)
  })

  it('stops keeping patches once the card budget is spent', async () => {
    const caps = { ...DIFF_CAPS, perFile: 600, total: 1024 + 1000 }
    const result = await captureDiffFiles(
      [file('a.ts'), file('b.ts'), file('c.ts')],
      async () => patchOf(500),
      caps
    )
    expect(result.files.map((f) => f.truncated)).toEqual([undefined, 'size', 'size'])
  })

  it('leaves files off once even their entries no longer fit, and counts them', async () => {
    const caps = { ...DIFF_CAPS, total: 1024 + 150 }
    const result = await captureDiffFiles(
      [file('a.ts', 1, 1), file('b.ts', 2, 2), file('c.ts', 3, 3), file('d.ts', 4, 4)],
      async () => '+x',
      caps
    )
    expect(result.files.length).toBeLessThan(4)
    expect(result.omitted).toEqual({
      files: 4 - result.files.length,
      additions: [1, 2, 3, 4].slice(result.files.length).reduce((s, n) => s + n, 0),
      deletions: [1, 2, 3, 4].slice(result.files.length).reduce((s, n) => s + n, 0)
    })
  })

  it('keeps a merge-sized turn under the total cap', async () => {
    const changed = Array.from({ length: 1093 }, (_, i) =>
      file(i % 3 ? `src/file-${i}.ts` : `.kleron/artifacts/mock-${i}/v${i}.html`, 400, 20)
    )
    const result = await captureDiffFiles(changed, async () => patchOf(40 * 1024))
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(DIFF_CAPS.total)
  })

  it('drops a file whose patch comes back empty, as before', async () => {
    const result = await captureDiffFiles([file('src/{a => b}.ts'), file('c.ts')], async (p) =>
      p === 'c.ts' ? '+c' : ''
    )
    expect(result.files.map((f) => f.filePath)).toEqual(['c.ts'])
  })
})
