import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useGitStore } from '../git'
import { useAppStore } from '../app'
import { useWorkspaceStore } from '../workspace'
import type { Project } from '../../types'
import type { Workspace } from '../../../../shared/workspace'

// ---------------------------------------------------------------------------
// WS19-1: ignored-file reporting.
//
// `git status --porcelain=v1 --ignored=traditional` collapses a wholly-ignored
// directory to a single trailing-slash entry instead of listing its contents.
// These tests lock the two consequences that are easy to get wrong:
//   1. membership is a PREFIX test, not an exact map lookup;
//   2. `ignored` must NOT propagate up to legitimate ancestor directories the
//      way every other status does.
// ---------------------------------------------------------------------------

const ROOT = '/proj'

interface RawStatus {
  filepath: string
  status: string
}

function openProject(path = ROOT): void {
  const app = useAppStore()
  app.currentProject = { path, name: 'proj' } as Project
}

/** Wire the git IPC surface the store touches during `refresh()`. */
function stubGit(mock: ApiMock, statuses: RawStatus[], byRoot?: Record<string, RawStatus[]>): void {
  Object.assign(mock.api, {
    gitStatus: vi.fn(async () => ({ ok: true, branch: 'main', isDirty: true })),
    // Decoration now flows through the per-root feed (WS19-12). Single-root
    // callers pass `statuses` for the sole project root; multi-root callers pass
    // an explicit `byRoot` map keyed by absolute root path.
    gitStatusesForRoots: vi.fn(async (roots: string[]) => {
      if (byRoot) return byRoot
      return Object.fromEntries(roots.map((r) => [r, statuses]))
    }),
    gitFileStatus: vi.fn(async () => ({ staged: [], unstaged: [], untracked: [] })),
    gitLog: vi.fn(async () => []),
    gitUnpushedCount: vi.fn(async () => 0),
    gitHasUpstream: vi.fn(async () => false),
    gitAheadBehind: vi.fn(async () => ({ ahead: 0, behind: 0 })),
    gitBranches: vi.fn(async () => ({ local: ['main'], remote: [] }))
  })
}

describe('git store — ignored entries', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    openProject()
  })

  it('resolves files under a collapsed ignored directory as ignored', async () => {
    stubGit(mock, [{ filepath: 'node_modules/', status: 'ignored' }])
    const git = useGitStore()
    await git.refresh()

    // Nothing under node_modules/ is enumerated by git, so an exact lookup
    // would miss every one of these.
    expect(git.getDirStatus(`${ROOT}/node_modules`)).toBe('ignored')
    expect(git.getFileStatus(`${ROOT}/node_modules/vue/package.json`)).toBe('ignored')
    expect(git.getDirStatus(`${ROOT}/node_modules/vue/dist`)).toBe('ignored')
  })

  it('does not mark a legitimate ancestor of a nested ignored directory', async () => {
    stubGit(mock, [
      { filepath: 'src/renderer/node_modules/', status: 'ignored' },
      { filepath: 'src/main/index.ts', status: 'modified' }
    ])
    const git = useGitStore()
    await git.refresh()

    // The regression this guards: propagating `ignored` up the ancestor chain
    // would paint src/ and src/renderer/ as ignored and dim the whole tree.
    expect(git.getDirStatus(`${ROOT}/src/renderer/node_modules`)).toBe('ignored')
    expect(git.getDirStatus(`${ROOT}/src/renderer`)).toBeNull()
    expect(git.getDirStatus(`${ROOT}/src`)).toBe('modified')
  })

  it('does not treat a sibling with a shared name prefix as ignored', async () => {
    stubGit(mock, [{ filepath: 'dist/', status: 'ignored' }])
    const git = useGitStore()
    await git.refresh()

    expect(git.getDirStatus(`${ROOT}/dist`)).toBe('ignored')
    // `dist-electron` starts with `dist` but is a different directory — the
    // prefix test must be segment-aware.
    expect(git.getDirStatus(`${ROOT}/dist-electron`)).toBeNull()
    expect(git.getFileStatus(`${ROOT}/dist-electron/main.js`)).toBeNull()
  })

  it('lets an explicit status win over inherited ignored', async () => {
    stubGit(mock, [
      { filepath: 'dist/', status: 'ignored' },
      { filepath: 'dist/keep.txt', status: 'modified' }
    ])
    const git = useGitStore()
    await git.refresh()

    // git still reports tracked files inside an ignored tree; "modified" is
    // more useful to surface than "ignored".
    expect(git.getFileStatus(`${ROOT}/dist/keep.txt`)).toBe('modified')
    expect(git.getFileStatus(`${ROOT}/dist/bundle.js`)).toBe('ignored')
  })

  it('reports individually-listed ignored files', async () => {
    stubGit(mock, [{ filepath: 'error.log', status: 'ignored' }])
    const git = useGitStore()
    await git.refresh()

    expect(git.getFileStatus(`${ROOT}/error.log`)).toBe('ignored')
  })

  it('does not propagate an individually-ignored file up to its ancestors', async () => {
    // git lists an ignored file by name (rather than collapsing) whenever its
    // directory also holds tracked files — e.g. src/renderer/components.d.ts.
    // This is the case that reaches the ancestor walk, so it is what actually
    // guards against `ignored` (the lowest-priority status) painting a clean
    // parent directory.
    stubGit(mock, [{ filepath: 'src/renderer/components.d.ts', status: 'ignored' }])
    const git = useGitStore()
    await git.refresh()

    expect(git.getFileStatus(`${ROOT}/src/renderer/components.d.ts`)).toBe('ignored')
    expect(git.getDirStatus(`${ROOT}/src/renderer`)).toBeNull()
    expect(git.getDirStatus(`${ROOT}/src`)).toBeNull()
  })

  it('drops ignored state when the repo state is cleared', async () => {
    stubGit(mock, [{ filepath: 'node_modules/', status: 'ignored' }])
    const git = useGitStore()
    await git.refresh()
    expect(git.getDirStatus(`${ROOT}/node_modules`)).toBe('ignored')

    const app = useAppStore()
    app.currentProject = null
    await Promise.resolve()

    expect(git.getDirStatus(`${ROOT}/node_modules`)).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// WS19-12: multi-root decoration feed.
//
// Git is pinned to one active repo, but every workspace root must still colour
// and dim its own tree. `getFileStatus`/`getDirStatus` take no root any more —
// they resolve the owning root by longest prefix from `statusesByRoot`.
// ---------------------------------------------------------------------------

describe('git store — multi-root decoration', () => {
  let mock: ApiMock
  const ROOT_A = '/work/alpha'
  const ROOT_B = '/work/beta'

  function setWorkspaceFolders(paths: string[]): void {
    const ws = useWorkspaceStore()
    ws.workspace = {
      id: 'w1',
      name: 'ws',
      filePath: null,
      folders: paths.map((p, i) => ({ id: `f${i}`, path: p, name: p, available: true })),
      pmRootId: 'f0',
      activeRepo: { kind: 'folder', folderId: 'f0' }
    } as Workspace
  }

  beforeEach(() => {
    mock = setupHarness()
    openProject(ROOT_A)
    setWorkspaceFolders([ROOT_A, ROOT_B])
  })

  it('decorates every root simultaneously and resolves the owning root by path', async () => {
    stubGit(mock, [], {
      [ROOT_A]: [{ filepath: 'src/app.ts', status: 'modified' }],
      [ROOT_B]: [
        { filepath: 'lib/index.ts', status: 'new' },
        { filepath: 'node_modules/', status: 'ignored' }
      ]
    })
    const git = useGitStore()
    await git.refresh()

    // Non-active root B is coloured and dimmed just like the active root A.
    expect(git.getFileStatus(`${ROOT_A}/src/app.ts`)).toBe('modified')
    expect(git.getDirStatus(`${ROOT_A}/src`)).toBe('modified')
    expect(git.getFileStatus(`${ROOT_B}/lib/index.ts`)).toBe('new')
    expect(git.getFileStatus(`${ROOT_B}/node_modules/vue/package.json`)).toBe('ignored')

    // Each root's status is scoped to it — A's change does not leak to B's tree.
    expect(git.getFileStatus(`${ROOT_B}/src/app.ts`)).toBeNull()
    expect(git.getDirStatus(`${ROOT_A}/node_modules`)).toBeNull()
  })
})
