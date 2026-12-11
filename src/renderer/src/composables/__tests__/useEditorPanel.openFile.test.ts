import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockCodeStore = {
  activeInstanceId: 'editor',
  openFile: vi.fn(),
  openDiff: vi.fn()
}

const mockAppStore = {
  currentProject: { path: '/test/project' } as { path: string } | null
}

vi.mock('@renderer/stores/app', () => ({
  useAppStore: () => mockAppStore
}))

vi.mock('@renderer/stores/code', () => ({
  useCodeStore: () => mockCodeStore
}))

vi.mock('@renderer/stores/layout', () => ({
  dockviewApi: { value: null },
  useLayoutStore: () => ({ guardPanel: () => true, ensureInstancePanel: vi.fn() })
}))

vi.mock('@renderer/utils/notifyError', () => ({
  notifyError: vi.fn()
}))

vi.mock('@renderer/utils/resolveProjectFilePath', async () => {
  const actual = await vi.importActual<typeof import('@renderer/utils/resolveProjectFilePath')>(
    '@renderer/utils/resolveProjectFilePath'
  )
  return {
    ...actual,
    lookupProjectFile: vi.fn()
  }
})

import { useEditorPanel } from '../useEditorPanel'
import { notifyError } from '@renderer/utils/notifyError'
import { lookupProjectFile } from '@renderer/utils/resolveProjectFilePath'

const fsReadFile = vi.fn()

function stubWindowApi(): void {
  Object.defineProperty(globalThis, 'window', {
    value: {
      api: {
        platform: 'linux',
        fsReadFile
      }
    },
    configurable: true,
    writable: true
  })
}

describe('useEditorPanel.openFile', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAppStore.currentProject = { path: '/test/project' }
    fsReadFile.mockReset()
    fsReadFile.mockResolvedValue('file content')
    stubWindowApi()
  })

  it('resolves false, notifies, and does not open when file is missing', async () => {
    vi.mocked(lookupProjectFile).mockResolvedValue({
      path: null,
      reason: 'missing',
      searchedRoots: 1
    })
    const { openFile } = useEditorPanel()

    await expect(openFile('missing.ts')).resolves.toBe(false)

    expect(notifyError).toHaveBeenCalledWith({
      title: "Couldn't open missing.ts",
      description: "The file doesn't exist in the project folder.",
      icon: 'i-lucide-file-x'
    })
    expect(mockCodeStore.openFile).not.toHaveBeenCalled()
  })

  it('notifies with multi-root description when missing across multiple roots', async () => {
    vi.mocked(lookupProjectFile).mockResolvedValue({
      path: null,
      reason: 'missing',
      searchedRoots: 2
    })
    const { openFile } = useEditorPanel()

    const result = await openFile('missing.ts', {
      roots: ['/wt/branch', '/test/project']
    })

    expect(result).toBe(false)
    expect(notifyError).toHaveBeenCalledWith({
      title: "Couldn't open missing.ts",
      description: "The file isn't in this chat's worktree or the project folder.",
      icon: 'i-lucide-file-x'
    })
    expect(mockCodeStore.openFile).not.toHaveBeenCalled()
  })

  it('says the file is outside the workspace rather than missing', async () => {
    vi.mocked(lookupProjectFile).mockResolvedValue({
      path: null,
      reason: 'outside-workspace',
      searchedRoots: 0
    })
    const { openFile } = useEditorPanel()

    expect(await openFile('C:/Users/me/notes.md')).toBe(false)
    expect(notifyError).toHaveBeenCalledWith(
      expect.objectContaining({
        description: expect.stringMatching(/outside the open workspace/)
      })
    )
  })

  it('does not claim to have searched the roots for a missing absolute path', async () => {
    vi.mocked(lookupProjectFile).mockResolvedValue({
      path: null,
      reason: 'missing',
      searchedRoots: 0
    })
    const { openFile } = useEditorPanel()

    await openFile('C:/tmp/nothing.md', { roots: ['/wt/branch', '/test/project'] })
    expect(notifyError).toHaveBeenCalledWith(
      expect.objectContaining({ description: "The file doesn't exist." })
    )
  })

  it('returns false and notifies with error when fsReadFile throws', async () => {
    vi.mocked(lookupProjectFile).mockResolvedValue({ path: '/test/project/unreadable.ts' })
    const readError = new Error('EACCES: permission denied')
    fsReadFile.mockRejectedValue(readError)
    const { openFile } = useEditorPanel()

    const result = await openFile('unreadable.ts')

    expect(result).toBe(false)
    expect(notifyError).toHaveBeenCalledWith({
      title: "Couldn't open unreadable.ts",
      error: readError,
      icon: 'i-lucide-file-x',
      actions: [
        expect.objectContaining({ label: 'Retry' }),
        expect.objectContaining({ label: expect.stringMatching(/^Reveal in /) })
      ]
    })
    expect(mockCodeStore.openFile).not.toHaveBeenCalled()
  })

  it('reads the path when found in a second root and opens in codeStore', async () => {
    const candidateRoots = ['/wt/branch', '/test/project']
    const resolvedPath = '/test/project/src/index.ts'
    vi.mocked(lookupProjectFile).mockResolvedValue({ path: resolvedPath })
    fsReadFile.mockResolvedValue('export const answer = 42')
    const { openFile } = useEditorPanel()

    const result = await openFile('src/index.ts', { roots: candidateRoots })

    expect(result).toBe(true)
    expect(lookupProjectFile).toHaveBeenCalledWith('src/index.ts', candidateRoots)
    expect(fsReadFile).toHaveBeenCalledWith(resolvedPath)
    expect(mockCodeStore.openFile).toHaveBeenCalledWith(
      resolvedPath,
      'export const answer = 42',
      'typescript',
      {
        preview: true,
        reveal: undefined,
        focus: undefined
      }
    )
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('opens provided content directly without checking existence or reading disk', async () => {
    const { openFile } = useEditorPanel()

    const result = await openFile('scratch.md', {
      content: '# Scratchpad Content'
    })

    expect(result).toBe(true)
    expect(lookupProjectFile).not.toHaveBeenCalled()
    expect(fsReadFile).not.toHaveBeenCalled()
    expect(mockCodeStore.openFile).toHaveBeenCalledWith(
      '/test/project/scratch.md',
      '# Scratchpad Content',
      'markdown',
      {
        preview: true,
        reveal: undefined,
        focus: undefined
      }
    )
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('defaults candidate roots to currentProject.path', async () => {
    mockAppStore.currentProject = { path: '/workspace/my-app' }
    vi.mocked(lookupProjectFile).mockResolvedValue({ path: '/workspace/my-app/app.ts' })
    const { openFile } = useEditorPanel()

    const result = await openFile('app.ts')

    expect(result).toBe(true)
    expect(lookupProjectFile).toHaveBeenCalledWith('app.ts', ['/workspace/my-app'])
  })

  it('passes options through to codeStore.openFile', async () => {
    vi.mocked(lookupProjectFile).mockResolvedValue({ path: '/test/project/main.ts' })
    fsReadFile.mockResolvedValue('console.log(1)')
    const { openFile } = useEditorPanel()

    const result = await openFile('main.ts', {
      pin: true,
      line: 42,
      column: 10,
      focus: true
    })

    expect(result).toBe(true)
    expect(mockCodeStore.openFile).toHaveBeenCalledWith(
      '/test/project/main.ts',
      'console.log(1)',
      'typescript',
      {
        preview: false,
        reveal: { line: 42, column: 10 },
        focus: true
      }
    )
  })

  it.each([
    ['empty', ''],
    ['whitespace-only', '  \n\t ']
  ])(
    'opens a %s .json file cleanly without throwing or notifying an error',
    async (_label, content) => {
      const resolvedPath = '/test/project/fresh.json'
      vi.mocked(lookupProjectFile).mockResolvedValue({ path: resolvedPath })
      fsReadFile.mockResolvedValue(content)
      const { openFile } = useEditorPanel()

      const result = await openFile('fresh.json')

      expect(result).toBe(true)
      expect(mockCodeStore.openFile).toHaveBeenCalledWith(resolvedPath, content, 'json', {
        preview: true,
        reveal: undefined,
        focus: undefined
      })
      expect(notifyError).not.toHaveBeenCalled()
    }
  )
})
