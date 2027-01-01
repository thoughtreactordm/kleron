import { describe, expect, it } from 'vitest'
import { buildEditSliceDiff, unifiedHunks } from '../editSliceDiff'

describe('buildEditSliceDiff', () => {
  it('builds a hunk from edit_file old_string/new_string', () => {
    const slice = buildEditSliceDiff('edit_file', {
      path: 'src/a.ts',
      old_string: 'const x = 1',
      new_string: 'const x = 2'
    })
    expect(slice).not.toBeNull()
    expect(slice!.filePath).toBe('src/a.ts')
    expect(slice!.patch).toContain('-const x = 1')
    expect(slice!.patch).toContain('+const x = 2')
    expect(slice!.additions).toBe(1)
    expect(slice!.deletions).toBe(1)
  })

  it('builds a hunk from Claude Edit file_path shape', () => {
    const slice = buildEditSliceDiff('Edit', {
      file_path: 'foo.ts',
      old_string: 'a\nb',
      new_string: 'a\nc'
    })
    expect(slice!.filePath).toBe('foo.ts')
    expect(slice!.deletions).toBe(2)
    expect(slice!.additions).toBe(2)
  })

  it('concatenates MultiEdit replacements', () => {
    const slice = buildEditSliceDiff('MultiEdit', {
      file_path: 'm.ts',
      edits: [
        { old_string: 'one', new_string: '1' },
        { old_string: 'two', new_string: '2' }
      ]
    })
    expect(slice!.patch).toContain('-one')
    expect(slice!.patch).toContain('+1')
    expect(slice!.patch).toContain('-two')
    expect(slice!.patch).toContain('+2')
  })

  it('uses before_content for write_file overwrite diffs', () => {
    const slice = buildEditSliceDiff('write_file', {
      path: 'w.txt',
      before_content: 'hello\nworld',
      content: 'hello\nthere'
    })
    expect(slice!.patch).toContain('-world')
    expect(slice!.patch).toContain('+there')
    expect(slice!.additions).toBeGreaterThan(0)
    expect(slice!.deletions).toBeGreaterThan(0)
  })

  it('lists the removed line above the added one', () => {
    const input = { path: 'w.txt', before_content: 'a\nx\nb', content: 'a\ny\nb' }
    expect(buildEditSliceDiff('write_file', input)!.patch).toContain('\n a\n-x\n+y\n b')
  })

  it('treats before_content: null as a new-file add', () => {
    const slice = buildEditSliceDiff('write_file', {
      path: 'new.txt',
      before_content: null,
      content: 'fresh\nfile'
    })
    expect(slice!.patch).toContain('+fresh')
    expect(slice!.patch).toContain('+file')
    expect(slice!.deletions).toBe(0)
    expect(slice!.additions).toBe(2)
  })

  it('renders Claude Write without snapshot as a full-file add', () => {
    const slice = buildEditSliceDiff('Write', {
      file_path: 'n.ts',
      content: 'export const n = 1'
    })
    expect(slice!.patch).toContain('+export const n = 1')
    expect(slice!.deletions).toBe(0)
  })

  it('counts changed lines that themselves start with -- or ++', () => {
    const slice = buildEditSliceDiff('Edit', {
      file_path: 'a.sql',
      old_string: '-- old\nselect 1',
      new_string: '++i'
    })
    expect(slice).toMatchObject({ deletions: 2, additions: 1 })
  })

  it('does not count the final newline as a line of its own', () => {
    expect(buildEditSliceDiff('Write', { file_path: 'n.ts', content: 'x\n' })).toMatchObject({
      additions: 1,
      patch: '--- a/n.ts\n+++ b/n.ts\n@@ -1,1 +1,1 @@\n+x'
    })
    const edit = { file_path: 'n.ts', old_string: 'a\nb\n', new_string: 'a\n' }
    expect(buildEditSliceDiff('Edit', edit)).toMatchObject({ deletions: 2, additions: 1 })
  })

  it('still shows a change that only adds the final newline', () => {
    const input = { path: 'n.ts', before_content: 'x', content: 'x\n' }
    expect(buildEditSliceDiff('write_file', input)).toMatchObject({ additions: 1, deletions: 0 })
  })

  it('returns null when there is no path or no usable edit payload', () => {
    expect(buildEditSliceDiff('edit_file', { old_string: 'a', new_string: 'b' })).toBeNull()
    expect(buildEditSliceDiff('Read', { path: 'x.ts' })).toBeNull()
    expect(buildEditSliceDiff('Bash', { command: 'ls' })).toBeNull()
  })
})

describe('unifiedHunks', () => {
  const lines = Array.from({ length: 40 }, (_, i) => `l${i + 1}`)
  const change = (at: Record<number, string>): string =>
    lines.map((line, i) => at[i + 1] ?? line).join('\n')

  it('gives changes that are far apart a hunk each, with their line numbers', () => {
    expect(unifiedHunks(lines.join('\n'), change({ 5: 'five', 30: 'thirty\nmore' }))).toEqual([
      '@@ -2,7 +2,7 @@',
      ...[' l2', ' l3', ' l4', '-l5', '+five', ' l6', ' l7', ' l8'],
      '@@ -27,7 +27,8 @@',
      ...[' l27', ' l28', ' l29', '-l30', '+thirty', '+more', ' l31', ' l32', ' l33']
    ])
  })

  it('keeps close changes in one hunk, and returns nothing for equal texts', () => {
    const close = unifiedHunks(lines.join('\n'), change({ 5: 'five', 10: 'ten' }))
    expect(close.filter((l) => l.startsWith('@@'))).toEqual(['@@ -2,12 +2,12 @@'])
    expect(unifiedHunks('a\nb', 'a\nb')).toEqual([])
  })

  it('finds a small change in a file too long to compare whole', () => {
    const long = Array.from({ length: 9_000 }, (_, i) => `l${i}`)
    const after = [...long.slice(0, 8_000), 'new', ...long.slice(8_000)]
    const hunk = unifiedHunks(long.join('\n'), after.join('\n'))
    expect(hunk).toHaveLength(8)
    expect(hunk[0]).toBe('@@ -7998,6 +7998,7 @@')
  })
})
