import { describe, expect, it } from 'vitest'
import { buildEditSliceDiff, isFileEditSliceCandidate } from '../editSliceDiff'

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

describe('isFileEditSliceCandidate', () => {
  it('is true only when a slice can be built', () => {
    expect(
      isFileEditSliceCandidate('edit_file', 'a.ts', {
        path: 'a.ts',
        old_string: 'x',
        new_string: 'y'
      })
    ).toBe(true)
    expect(isFileEditSliceCandidate('Read', 'a.ts', { path: 'a.ts' })).toBe(false)
    expect(isFileEditSliceCandidate('edit_file', undefined, { old_string: 'x' })).toBe(false)
  })
})
