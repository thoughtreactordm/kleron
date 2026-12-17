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
})
