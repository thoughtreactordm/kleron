// @vitest-environment happy-dom

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { SearchMatch } from '@shared/search'
import { stubWindowApi } from '@renderer/__tests__/mount'
import { useCodeStore } from '@renderer/stores/code'
import {
  findGroups,
  findQuery,
  lastReplaceSnapshot,
  replaceAllMatches,
  replaceSingleMatch,
  replaceText,
  undoLastReplace,
  type FindFileGroup
} from '../useFindInFiles'

describe('useFindInFiles.replace', () => {
  let files: Record<string, string>
  let codeStore: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setActivePinia(createPinia())
    files = {}
    stubWindowApi({
      fsReadFile: vi.fn(async (path: string) => files[path] ?? ''),
      fsWriteFile: vi.fn(async (path: string, content: string) => {
        files[path] = content
      }),
      searchStart: vi.fn(async () => 's1'),
      searchCancel: vi.fn(async () => undefined),
      onSearchResults: vi.fn(() => () => {}),
      onSearchDone: vi.fn(() => () => {})
    })
    codeStore = useCodeStore()
    findQuery.value = ''
    findGroups.value = []
    lastReplaceSnapshot.value = null
    replaceText.value = ''
  })

  it('replaceSingleMatch updates clean file on disk and syncs open tab', async () => {
    files['/repo/clean.ts'] = 'const foo = 1\n'
    findQuery.value = 'foo'
    const group: FindFileGroup = {
      key: '/repo/clean.ts',
      rootId: 'r1',
      rootPath: '/repo',
      file: 'clean.ts',
      absPath: '/repo/clean.ts',
      matches: []
    }
    findGroups.value = [group]
    const match: SearchMatch = {
      line: 1,
      column: 7,
      absPath: '/repo/clean.ts',
      file: 'clean.ts',
      rootId: 'r1',
      rootPath: '/repo',
      preview: 'const foo = 1',
      ranges: [{ start: 6, end: 9 }]
    }
    replaceText.value = 'bar'

    const result = await replaceSingleMatch(group, match)
    expect(result).toBe(true)
    expect(files['/repo/clean.ts']).toBe('const bar = 1\n')
    expect(lastReplaceSnapshot.value?.entries.length).toBe(1)
  })

  it('replaceAllMatches replaces the listed matches when the query has a trailing space', async () => {
    files['/repo/clean.ts'] = 'foo; foo bar\n'
    findQuery.value = 'foo '
    replaceText.value = 'baz'
    findGroups.value = [
      {
        key: '/repo/clean.ts',
        rootId: 'r1',
        rootPath: '/repo',
        file: 'clean.ts',
        absPath: '/repo/clean.ts',
        matches: []
      }
    ]

    expect((await replaceAllMatches())?.totalMatches).toBe(2)
    expect(files['/repo/clean.ts']).toBe('baz; baz bar\n')
  })

  it('replaceSingleMatch updates dirty buffer without writing to disk', async () => {
    findQuery.value = 'foo'
    const tabId = codeStore.openFile('/repo/dirty.ts', 'const foo = 1\n', 'typescript')
    codeStore.markDirty(tabId, 'const foo = 2\n')
    const group: FindFileGroup = {
      key: '/repo/dirty.ts',
      rootId: 'r1',
      rootPath: '/repo',
      file: 'dirty.ts',
      absPath: '/repo/dirty.ts',
      matches: []
    }
    findGroups.value = [group]
    const match: SearchMatch = {
      line: 1,
      column: 7,
      absPath: '/repo/dirty.ts',
      file: 'dirty.ts',
      rootId: 'r1',
      rootPath: '/repo',
      preview: 'const foo = 2',
      ranges: [{ start: 6, end: 9 }]
    }
    replaceText.value = 'bar'

    const result = await replaceSingleMatch(group, match)
    expect(result).toBe(true)
    const tab = codeStore.getTab(tabId)
    expect(tab?.content).toBe('const bar = 2\n')
    expect(tab?.isDirty).toBe(true)
    expect(files['/repo/dirty.ts']).toBeUndefined()
  })

  it('replaceAllMatches and undoLastReplace handle mixed clean/dirty files', async () => {
    files['/repo/clean.ts'] = 'const foo = 1\n'
    findQuery.value = 'foo'
    replaceText.value = 'bar'
    const tabId = codeStore.openFile('/repo/dirty.ts', 'const foo = 1\n', 'typescript')
    codeStore.markDirty(tabId, 'const foo = 2\n')

    findGroups.value = [
      {
        key: '/repo/clean.ts',
        rootId: 'r1',
        rootPath: '/repo',
        file: 'clean.ts',
        absPath: '/repo/clean.ts',
        matches: []
      },
      {
        key: '/repo/dirty.ts',
        rootId: 'r1',
        rootPath: '/repo',
        file: 'dirty.ts',
        absPath: '/repo/dirty.ts',
        matches: []
      }
    ]

    const result = await replaceAllMatches()
    expect(result?.fileCount).toBe(2)
    expect(files['/repo/clean.ts']).toBe('const bar = 1\n')
    expect(codeStore.getTab(tabId)?.content).toBe('const bar = 2\n')
    expect(lastReplaceSnapshot.value).not.toBeNull()

    await undoLastReplace()
    expect(files['/repo/clean.ts']).toBe('const foo = 1\n')
    expect(codeStore.getTab(tabId)?.content).toBe('const foo = 2\n')
    expect(lastReplaceSnapshot.value).toBeNull()
  })

  function groupFor(name: string): FindFileGroup {
    return {
      key: `/repo/${name}`,
      rootId: 'r1',
      rootPath: '/repo',
      file: name,
      absPath: `/repo/${name}`,
      matches: []
    }
  }

  it('leaves a file that could not be written out of the undo snapshot', async () => {
    files['/repo/ok.ts'] = 'const foo = 1\n'
    files['/repo/readonly.ts'] = 'const foo = 2\n'
    vi.mocked(window.api.fsWriteFile).mockImplementation(async (path, content) => {
      if (path === '/repo/readonly.ts') throw new Error('EACCES')
      files[path] = content
    })
    findQuery.value = 'foo'
    replaceText.value = 'bar'
    findGroups.value = ['ok.ts', 'readonly.ts'].map(groupFor)

    await replaceAllMatches()
    expect(lastReplaceSnapshot.value).toMatchObject({ totalMatches: 1, fileCount: 1 })

    const group = groupFor('readonly.ts')
    const before = lastReplaceSnapshot.value
    const match = { ...group, line: 1, column: 7, preview: 'const foo = 2', ranges: [] }
    expect(await replaceSingleMatch(group, match)).toBe(false)
    expect(lastReplaceSnapshot.value).toBe(before)
  })

  it('undo skips a file deleted since the replace, and restores the rest', async () => {
    files['/repo/kept.ts'] = 'const foo = 1\n'
    files['/repo/deleted.ts'] = 'const foo = 2\n'
    findQuery.value = 'foo'
    replaceText.value = 'bar'
    findGroups.value = ['deleted.ts', 'kept.ts'].map(groupFor)
    await replaceAllMatches()

    delete files['/repo/deleted.ts']
    vi.mocked(window.api.fsReadFile).mockImplementation(async (path) => {
      if (!(path in files)) throw new Error('File not found')
      return files[path]
    })
    await undoLastReplace()
    expect(files).toEqual({ '/repo/kept.ts': 'const foo = 1\n' })
  })

  it('undo skips files edited since the replace, and restores the rest', async () => {
    files['/repo/untouched.ts'] = 'const foo = 1\n'
    files['/repo/saved.ts'] = 'const foo = 2\n'
    files['/repo/typing.ts'] = 'const foo = 3\n'
    findQuery.value = 'foo'
    replaceText.value = 'bar'
    const typing = codeStore.openFile('/repo/typing.ts', 'const foo = 3\n', 'typescript')
    codeStore.markDirty(typing, 'const foo = 4\n')
    findGroups.value = ['untouched.ts', 'saved.ts', 'typing.ts'].map(groupFor)
    await replaceAllMatches()

    files['/repo/saved.ts'] = 'const bar = 2\nconst added = true\n'
    codeStore.markDirty(typing, 'const bar = 4\nconst typed = true\n')
    await undoLastReplace()

    expect(files['/repo/untouched.ts']).toBe('const foo = 1\n')
    expect(files['/repo/saved.ts']).toBe('const bar = 2\nconst added = true\n')
    expect(codeStore.getTab(typing)?.content).toBe('const bar = 4\nconst typed = true\n')
  })
})
