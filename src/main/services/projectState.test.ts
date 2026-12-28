import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  allowAppRoot,
  assertWithinWorkspace,
  checkWithinWorkspace,
  addFolder,
  getAdditionalWorkspaceDirs,
  setActiveRepo,
  getActiveRepoPath,
  getPmRoot,
  getWorkspace,
  getWorkspaceRoots,
  getWorkspaceSteer,
  isPmRootAvailable,
  loadWorkspaceFile,
  removeFolder,
  renameFolder,
  buildRestoredWorkspace,
  buildSingleFolderWorkspace,
  openSpace,
  showSpace,
  hideSpace,
  closeSpace,
  getLiveRoots,
  getVisibleSpaceId,
  getSpaceWorkspace,
  getSpaceRoots,
  runInSpace,
  listLiveSpaces,
  pmRootOfLiveRoot,
  spaceIdForPmRoot,
  spacesOwningRoot,
  spacesWithPmRoot,
  getLivePmRoots,
  workspaceForPmRoot,
  type ClaimFn,
  type BuiltWorkspace
} from './projectState'
import type { PersistedWorkspace } from '../../shared/workspace'
import { closeAllSpaces, showOnlyFolder, showWorkspace } from './__tests__/spaceFixtures'

const ROOT = path.resolve('/work/proj')

afterEach(closeAllSpaces)

/** Show what a builder built, as the space:open + space:show IPC would. */
function showBuilt(built: BuiltWorkspace): { ok: boolean; unavailable: string[] } {
  if (built.workspace) showWorkspace(built.workspace)
  return { ok: !!built.workspace, unavailable: built.unavailable }
}
const openWorkspaceFile = (file: string, claim?: ClaimFn): { ok: boolean; unavailable: string[] } =>
  showBuilt(loadWorkspaceFile(file, claim))
const restoreWorkspace = (
  pm: string,
  snapshot: PersistedWorkspace,
  claim?: ClaimFn
): { ok: boolean; unavailable: string[] } => showBuilt(buildRestoredWorkspace(pm, snapshot, claim))

describe('projectState — single-folder workspace', () => {
  it('exposes one root through all three accessors', () => {
    showOnlyFolder(ROOT)
    expect(getPmRoot()).toBe(ROOT)
    expect(getActiveRepoPath()).toBe(ROOT)
    expect(getWorkspaceRoots()).toEqual([ROOT])
  })

  it('clears to no workspace with a null path', () => {
    showOnlyFolder(ROOT)
    showOnlyFolder(null)
    expect(getWorkspace()).toBeNull()
    expect(getWorkspaceRoots()).toEqual([])
  })
})

describe('assertWithinWorkspace — the fs write/delete/rename gate', () => {
  it('throws when no workspace is open', () => {
    showOnlyFolder(null)
    expect(() => assertWithinWorkspace(path.join(ROOT, 'a.ts'))).toThrow(/No workspace is open/)
  })

  it('accepts a path under the root and the root itself', () => {
    showOnlyFolder(ROOT)
    expect(assertWithinWorkspace(path.join(ROOT, 'src', 'a.ts'))).toBe(
      path.join(ROOT, 'src', 'a.ts')
    )
    expect(assertWithinWorkspace(ROOT)).toBe(ROOT)
  })

  it('resolves a relative path against the first root', () => {
    showOnlyFolder(ROOT)
    expect(assertWithinWorkspace('src/a.ts')).toBe(path.join(ROOT, 'src', 'a.ts'))
  })

  it('throws for a path under no root', () => {
    showOnlyFolder(ROOT)
    expect(() => assertWithinWorkspace(path.resolve('/etc/passwd'))).toThrow(
      /outside the workspace/
    )
    // A sibling that merely shares a name prefix must not slip through.
    expect(() => assertWithinWorkspace(path.resolve('/work/proj-evil/x'))).toThrow(
      /outside the workspace/
    )
  })

  it('accepts files under an app root with no space open, and nothing beside it', () => {
    const dir = path.resolve('/home/u/.kleron/familiars')
    allowAppRoot(dir)
    showOnlyFolder(null)
    expect(assertWithinWorkspace(path.join(dir, 'pip.md'))).toBe(path.join(dir, 'pip.md'))
    expect(() => assertWithinWorkspace(path.join(dir, '..', 'secrets.json'))).toThrow()
    expect(() => assertWithinWorkspace(`${dir}-evil/x.md`)).toThrow()
    expect(() => assertWithinWorkspace(dir)).toThrow()
    // Relative paths still resolve against a space, never an app root.
    expect(() => assertWithinWorkspace('pip.md')).toThrow(/No workspace is open/)
  })

  it('accepts a path under any root once a second folder is added', () => {
    showOnlyFolder(ROOT)
    const other = path.resolve('/other/lib')
    const result = addFolder(other)
    expect(result.ok).toBe(true)
    expect(assertWithinWorkspace(path.join(other, 'index.ts'))).toBe(path.join(other, 'index.ts'))
  })
})

describe('checkWithinWorkspace — the non-throwing boundary check (WS26-4)', () => {
  it('says why a path fails instead of throwing', () => {
    showOnlyFolder(null)
    expect(checkWithinWorkspace(path.join(ROOT, 'a.ts'))).toEqual({
      ok: false,
      reason: 'no-workspace'
    })
    showOnlyFolder(ROOT)
    expect(checkWithinWorkspace(path.resolve('/work/proj-evil/x'))).toEqual({
      ok: false,
      reason: 'outside-workspace'
    })
  })

  it('resolves relative paths against the visible root and passes app-root files', () => {
    showOnlyFolder(ROOT)
    expect(checkWithinWorkspace('src/a.ts')).toEqual({
      ok: true,
      resolved: path.join(ROOT, 'src', 'a.ts')
    })
    const dir = path.resolve('/home/u/.kleron/familiars')
    allowAppRoot(dir)
    showOnlyFolder(null)
    expect(checkWithinWorkspace(path.join(dir, 'pip.md'))).toEqual({
      ok: true,
      resolved: path.join(dir, 'pip.md')
    })
  })

  it('rejects symlinks pointing outside the workspace while allowing internal links and missing leaves', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-ps-sym-'))
    const ws = path.join(tmp, 'ws')
    const outside = path.join(tmp, 'outside')
    fs.mkdirSync(ws, { recursive: true })
    fs.mkdirSync(outside, { recursive: true })
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret')
    fs.writeFileSync(path.join(ws, 'real.txt'), 'ok')
    fs.symlinkSync(outside, path.join(ws, 'escape-dir'), 'junction')
    let hasFileSymlink = true
    try {
      fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(ws, 'leak.txt'), 'file')
      fs.symlinkSync(path.join(outside, 'future.txt'), path.join(ws, 'dangle.txt'), 'file')
      fs.symlinkSync(path.join(ws, 'real.txt'), path.join(ws, 'alias.txt'), 'file')
    } catch {
      // Windows without Developer Mode cannot create file symlinks.
      hasFileSymlink = false
    }

    try {
      showOnlyFolder(ws)
      expect(checkWithinWorkspace(path.join(ws, 'escape-dir', 'new.txt'))).toEqual({
        ok: false,
        reason: 'outside-workspace'
      })
      if (hasFileSymlink) {
        expect(checkWithinWorkspace(path.join(ws, 'leak.txt'))).toEqual({
          ok: false,
          reason: 'outside-workspace'
        })
        expect(checkWithinWorkspace(path.join(ws, 'dangle.txt'))).toEqual({
          ok: false,
          reason: 'outside-workspace'
        })
        expect(checkWithinWorkspace(path.join(ws, 'alias.txt'))).toEqual({
          ok: true,
          resolved: path.join(ws, 'alias.txt')
        })
      }
      expect(checkWithinWorkspace(path.join(ws, 'new-dir', 'leaf.ts'))).toEqual({
        ok: true,
        resolved: path.join(ws, 'new-dir', 'leaf.ts')
      })
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe('workspace folder mutations', () => {
  it('rejects duplicate and nested folders', () => {
    showOnlyFolder(ROOT)
    expect(addFolder(ROOT)).toEqual({ ok: false, reason: 'duplicate' })
    expect(addFolder(path.join(ROOT, 'sub'))).toEqual({ ok: false, reason: 'nested' })
  })

  it('refuses to remove the PM root', () => {
    showOnlyFolder(ROOT)
    const pmRootId = getWorkspace()!.pmRootId
    expect(removeFolder(pmRootId)).toEqual({ ok: false, reason: 'pm-root' })
  })

  it('removes a non-PM folder', () => {
    showOnlyFolder(ROOT)
    const added = addFolder(path.resolve('/other/lib'))
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(removeFolder(added.folder.id)).toEqual({ ok: true })
    expect(getWorkspaceRoots()).toEqual([ROOT])
  })

  it('renames a folder, trimming and rejecting an empty name', () => {
    showOnlyFolder(ROOT)
    const id = getWorkspace()!.pmRootId
    expect(renameFolder(id, '  Frontend  ')).toBe(true)
    expect(getWorkspace()!.folders[0].name).toBe('Frontend')
    expect(renameFolder(id, '   ')).toBe(false)
    expect(getWorkspace()!.folders[0].name).toBe('Frontend')
    expect(renameFolder('nonexistent', 'X')).toBe(false)
  })
})

describe('getWorkspaceSteer — the multi-root agent steer (WS19-15)', () => {
  it('is null with no workspace and with a single folder', () => {
    showOnlyFolder(null)
    expect(getWorkspaceSteer()).toBeNull()
    showOnlyFolder(ROOT)
    expect(getWorkspaceSteer()).toBeNull()
  })

  it('names every folder, marks the PM root, and points at the tool once multi-root', () => {
    showOnlyFolder(ROOT)
    const added = addFolder(path.resolve('/other/lib'))
    expect(added.ok).toBe(true)
    const steer = getWorkspaceSteer()
    expect(steer).not.toBeNull()
    expect(steer).toContain('spans 2 folders')
    expect(steer).toContain(path.basename(ROOT))
    expect(steer).toContain('lib')
    expect(steer).toContain('(PM root, active repo)')
    expect(steer).toContain('kleron_workspace_info')
  })
})

describe('getAdditionalWorkspaceDirs — sibling folders for a session', () => {
  const LIB = path.resolve('/other/lib')

  const multiRoot = (): string => {
    showOnlyFolder(ROOT)
    const added = addFolder(LIB)
    if (!added.ok) throw new Error('folder not added')
    return added.folder.id
  }

  it('gives the PM root to a session in a secondary active repo, and the reverse', () => {
    const folderId = multiRoot()
    setActiveRepo({ kind: 'folder', folderId })
    expect(getAdditionalWorkspaceDirs({ cwd: LIB })).toEqual([ROOT])
    expect(getAdditionalWorkspaceDirs({ cwd: ROOT })).toEqual([LIB])
  })

  it('uses the space that owns the cwd, not the visible one', () => {
    multiRoot()
    showWorkspace(buildSingleFolderWorkspace(path.resolve('/elsewhere'))!)
    expect(getAdditionalWorkspaceDirs({ cwd: LIB })).toEqual([ROOT])
  })

  it('keeps bound, worktree and unowned sessions to their own folder', () => {
    const folderId = multiRoot()
    const worktree = path.join(LIB, '.claude', 'worktrees', 'wt-1')
    setActiveRepo({ kind: 'worktree', folderId, path: worktree, branch: 'wt/1' })
    expect(getAdditionalWorkspaceDirs({ cwd: worktree })).toEqual([])
    expect(getAdditionalWorkspaceDirs({ cwd: LIB, projectRoot: ROOT })).toEqual([])
    expect(getAdditionalWorkspaceDirs({ cwd: path.resolve('/elsewhere') })).toEqual([])
    expect(getAdditionalWorkspaceDirs({ cwd: '' })).toEqual([])
  })

  it('leaves out folders this window could not claim', () => {
    multiRoot()
    getWorkspace()!.folders[0].available = false
    expect(getAdditionalWorkspaceDirs({ cwd: LIB })).toEqual([])
  })
})

describe('openWorkspaceFile — claims across N folders (WS19-9)', () => {
  let dir: string
  let file: string
  let a: string
  let b: string

  const write = (pmRoot = '.'): void => {
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, folders: [{ path: 'a' }, { path: 'b' }], pmRoot })
    )
  }

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const setup = (): void => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-ws-'))
    a = path.join(dir, 'a')
    b = path.join(dir, 'b')
    fs.mkdirSync(a)
    fs.mkdirSync(b)
    file = path.join(dir, 'demo.kleron-workspace.json')
  }

  it('opens with a contested folder disabled rather than refusing the workspace', () => {
    setup()
    write()
    // Claim rejects folder `b` — as if another window already owns it.
    const claimed: string[] = []
    const result = openWorkspaceFile(file, (p) => {
      if (path.resolve(p) === path.resolve(b)) return false
      claimed.push(p)
      return true
    })

    expect(result.ok).toBe(true)
    expect(result.unavailable).toEqual([b])
    // Both folders remain in the workspace; only `b` is flagged unavailable.
    const folders = getWorkspace()!.folders
    expect(folders.map((f) => f.path)).toEqual([a, b])
    expect(folders.find((f) => f.path === a)!.available).toBe(true)
    expect(folders.find((f) => f.path === b)!.available).toBe(false)
    // The disabled root is excluded from the watched / writable root set.
    expect(getWorkspaceRoots()).toEqual([a])
    expect(claimed).toEqual([a])
  })

  it('excludes an unavailable root from the fs write boundary', () => {
    setup()
    write()
    openWorkspaceFile(file, (p) => path.resolve(p) !== path.resolve(b))
    expect(() => assertWithinWorkspace(path.join(b, 'x.ts'))).toThrow(/outside the workspace/)
    expect(assertWithinWorkspace(path.join(a, 'x.ts'))).toBe(path.join(a, 'x.ts'))
  })

  it('reports isPmRootAvailable false when the PM root itself is claimed', () => {
    setup()
    write('a')
    openWorkspaceFile(file, (p) => path.resolve(p) !== path.resolve(a))
    expect(isPmRootAvailable()).toBe(false)
    // b is available and PM root a is disabled.
    expect(getWorkspaceRoots()).toEqual([b])
  })

  it('defaults every folder to available when no claim rejects it', () => {
    setup()
    write()
    const result = openWorkspaceFile(file)
    expect(result.ok).toBe(true)
    expect(result.unavailable).toEqual([])
    expect(isPmRootAvailable()).toBe(true)
    expect(getWorkspaceRoots()).toEqual([a, b])
  })
})

describe('restoreWorkspace — rehydrate a persisted snapshot across reboot (WS19-16)', () => {
  let dir: string
  let a: string
  let b: string

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const setup = (): void => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-ws-restore-'))
    a = path.join(dir, 'a')
    b = path.join(dir, 'b')
    fs.mkdirSync(a)
    fs.mkdirSync(b)
  }

  it('rebuilds the folders, PM root, name and active folder from the snapshot', () => {
    setup()
    const result = restoreWorkspace(a, {
      name: 'My Workspace',
      folders: [
        { path: a, name: 'App' },
        { path: b, name: 'Lib' }
      ],
      activeFolderPath: b
    })
    expect(result.ok).toBe(true)
    expect(result.unavailable).toEqual([])
    const ws = getWorkspace()!
    expect(ws.name).toBe('My Workspace')
    expect(ws.folders.map((f) => f.name)).toEqual(['App', 'Lib'])
    expect(getPmRoot()).toBe(a)
    // The persisted active folder is re-selected, not the PM root.
    expect(getActiveRepoPath()).toBe(b)
  })

  it('drops a folder that no longer exists on disk', () => {
    setup()
    const gone = path.join(dir, 'gone')
    const result = restoreWorkspace(a, {
      name: 'WS',
      folders: [
        { path: a, name: 'a' },
        { path: gone, name: 'gone' }
      ],
      activeFolderPath: null
    })
    expect(result.ok).toBe(true)
    expect(result.unavailable).toEqual([gone])
    expect(getWorkspace()!.folders.map((f) => f.path)).toEqual([a])
  })

  it('keeps a contested folder as a disabled root, excluded from the write boundary', () => {
    setup()
    restoreWorkspace(
      a,
      {
        name: 'WS',
        folders: [
          { path: a, name: 'a' },
          { path: b, name: 'b' }
        ],
        activeFolderPath: null
      },
      (p) => path.resolve(p) !== path.resolve(b)
    )
    expect(getWorkspaceRoots()).toEqual([a])
    expect(getWorkspace()!.folders.find((f) => f.path === b)!.available).toBe(false)
  })
})

describe('space contexts — several live spaces, one visible', () => {
  const A = path.resolve('/work/a')
  const B = path.resolve('/work/b')

  function open(id: string, folder: string): void {
    openSpace(id, 'project', buildSingleFolderWorkspace(folder)!)
  }

  it('opens spaces without showing them, and the accessors follow the visible one', () => {
    open('a', A)
    open('b', B)
    expect(getVisibleSpaceId()).toBeNull()
    expect(getPmRoot()).toBeNull()
    expect(getWorkspaceRoots()).toEqual([])

    expect(showSpace('a')).toBe(true)
    expect(getPmRoot()).toBe(A)
    expect(showSpace('b')).toBe(true)
    expect(getPmRoot()).toBe(B)
    expect(getWorkspaceRoots()).toEqual([B])
    expect(listLiveSpaces()).toEqual([
      { id: 'a', kind: 'project', pmRoot: A, visible: false },
      { id: 'b', kind: 'project', pmRoot: B, visible: true }
    ])
  })

  it('switching the visible space leaves every space and its workspace as it was', () => {
    open('a', A)
    open('b', B)
    showSpace('a')
    const wsA = getWorkspace()
    showSpace('b')
    showSpace('a')
    expect(getWorkspace()).toBe(wsA)
    expect(getSpaceWorkspace('b')!.folders.map((f) => f.path)).toEqual([B])
    expect(getLiveRoots().sort()).toEqual([A, B].sort())
  })

  it('refuses to show an id that is not live', () => {
    open('a', A)
    showSpace('a')
    expect(showSpace('nope')).toBe(false)
    expect(getVisibleSpaceId()).toBe('a')
  })

  it('opening a live id again keeps its context', () => {
    open('a', A)
    showSpace('a')
    const before = getWorkspace()
    open('a', B)
    expect(getWorkspace()).toBe(before)
  })

  it('hide clears the visible pointer only, and only for the visible space', () => {
    open('a', A)
    open('b', B)
    showSpace('a')
    hideSpace('b')
    expect(getVisibleSpaceId()).toBe('a')
    hideSpace('a')
    expect(getVisibleSpaceId()).toBeNull()
    expect(getLiveRoots().sort()).toEqual([A, B].sort())
  })

  it('folder mutations act on the visible space alone', () => {
    open('a', A)
    open('b', B)
    showSpace('a')
    const other = path.resolve('/work/lib')
    expect(addFolder(other).ok).toBe(true)
    expect(getSpaceWorkspace('a')!.folders.map((f) => f.path)).toEqual([A, other])
    expect(getSpaceWorkspace('b')!.folders.map((f) => f.path)).toEqual([B])
  })

  it("the write boundary covers every live space, so a hidden space's files can still be saved", () => {
    open('a', A)
    open('b', B)
    showSpace('b')
    expect(assertWithinWorkspace(path.join(A, 'x.ts'))).toBe(path.join(A, 'x.ts'))
    // Relative paths still resolve against the visible space.
    expect(assertWithinWorkspace('x.ts')).toBe(path.join(B, 'x.ts'))
    closeSpace('a', () => {})
    expect(() => assertWithinWorkspace(path.join(A, 'x.ts'))).toThrow(/outside the workspace/)
  })

  it('finds the space and PM root that own a live root', () => {
    open('a', A)
    showSpace('a')
    const lib = path.resolve('/work/lib')
    addFolder(lib)
    open('b', B)
    expect(spaceIdForPmRoot(B)).toBe('b')
    expect(pmRootOfLiveRoot(lib)).toBe(A)
    expect(pmRootOfLiveRoot(path.resolve('/nowhere'))).toBeNull()
  })
})

describe('claim lifecycle (H28) — claim on open, release on close, never on hide', () => {
  const A = path.resolve('/work/a')
  const B = path.resolve('/work/b')

  it('claims on build and refuses a folder another instance holds', () => {
    const claimed: string[] = []
    expect(buildSingleFolderWorkspace(A, (p) => (claimed.push(p), true))).not.toBeNull()
    expect(claimed).toEqual([A])
    expect(buildSingleFolderWorkspace(B, () => false)).toBeNull()
  })

  it('show and hide never release, close releases every root of the space', () => {
    const released: string[] = []
    openSpace('a', 'project', buildSingleFolderWorkspace(A)!)
    openSpace('b', 'project', buildSingleFolderWorkspace(B)!)
    showSpace('a')
    showSpace('b')
    hideSpace()
    expect(released).toEqual([])

    expect(closeSpace('a', (r) => released.push(r))).toEqual([A])
    expect(released).toEqual([A])
    expect(listLiveSpaces().map((s) => s.id)).toEqual(['b'])
    expect(closeSpace('a', (r) => released.push(r))).toBeNull()
  })

  it('closing the visible space leaves none visible', () => {
    openSpace('a', 'project', buildSingleFolderWorkspace(A)!)
    showSpace('a')
    closeSpace('a', () => {})
    expect(getVisibleSpaceId()).toBeNull()
    expect(getPmRoot()).toBeNull()
  })

  it('keeps the claim on a folder another live space still holds', () => {
    const released: string[] = []
    openSpace('a', 'project', buildSingleFolderWorkspace(A)!)
    showSpace('a')
    addFolder(B)
    openSpace('b', 'project', buildSingleFolderWorkspace(B)!)

    expect(closeSpace('a', (r) => released.push(r))).toEqual([A])
    expect(released).toEqual([A])
    expect(closeSpace('b', (r) => released.push(r))).toEqual([B])
    expect(released).toEqual([A, B])
  })
})

describe('space tags and PM roots for background work (WS35-10)', () => {
  const P = path.resolve('/work/p')
  const Q = path.resolve('/work/q')

  it('tags a shared folder with every live space that owns it', () => {
    openSpace('a', 'project', buildSingleFolderWorkspace(P)!)
    showSpace('a')
    addFolder(Q)
    openSpace('b', 'project', buildSingleFolderWorkspace(Q)!)

    expect(spacesOwningRoot(P)).toEqual({ spaceIds: ['a'] })
    expect(spacesOwningRoot(Q)).toEqual({ spaceIds: ['a', 'b'] })
    expect(spacesWithPmRoot(Q)).toEqual({ spaceIds: ['b'] })
    expect(spacesWithPmRoot('/nowhere')).toEqual({ spaceIds: [] })
  })

  it('lists every live PM root this window owns, hidden ones included', () => {
    openSpace('a', 'project', buildSingleFolderWorkspace(P)!)
    openSpace('b', 'project', buildSingleFolderWorkspace(Q)!)
    showSpace('a')
    hideSpace()
    expect(getLivePmRoots().sort()).toEqual([P, Q].sort())
    expect(workspaceForPmRoot(Q)?.folders[0].path).toBe(Q)
    expect(workspaceForPmRoot('/nowhere')).toBeNull()
  })

  it('leaves out a PM root claimed by another window', () => {
    const claimedPm = path.resolve('/work/claimed')
    const ws = buildSingleFolderWorkspace(claimedPm)!
    ws.folders[0].available = false
    openSpace('c', 'workspace', ws)
    expect(getLivePmRoots()).toEqual([])
  })

  it('rejects case-variant duplicate and nested folders on Windows', () => {
    const realPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    try {
      const base = path.resolve('/work/MixedCase')
      showOnlyFolder(base)
      expect(addFolder(base.toLowerCase())).toEqual({ ok: false, reason: 'duplicate' })
      expect(addFolder(path.join(base.toLowerCase(), 'sub'))).toEqual({
        ok: false,
        reason: 'nested'
      })
      showOnlyFolder(path.parse(base).root)
      expect(addFolder(base)).toEqual({ ok: false, reason: 'nested' })
    } finally {
      Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })
    }
  })
})

describe('runInSpace — a request resolves against its own space (§3.8)', () => {
  const A = path.resolve('/work/a')
  const B = path.resolve('/work/b')

  function open(id: string, folder: string): void {
    openSpace(id, 'project', buildSingleFolderWorkspace(folder)!)
  }

  it('resolves the named space, visible or not', () => {
    open('a', A)
    open('b', B)
    showSpace('a')
    expect(getPmRoot()).toBe(A)
    runInSpace('b', () => {
      expect(getPmRoot()).toBe(B)
      expect(getWorkspaceRoots()).toEqual([B])
      expect(getActiveRepoPath()).toBe(B)
      expect(getWorkspace()?.folders[0]?.path).toBe(B)
    })
  })

  it('never moves the visible space', () => {
    open('a', A)
    open('b', B)
    showSpace('a')
    runInSpace('b', () => expect(getPmRoot()).toBe(B))
    // The desktop's own screen is untouched: this is the whole reason a phone
    // may not call space:show.
    expect(getVisibleSpaceId()).toBe('a')
    expect(getPmRoot()).toBe(A)
  })

  it('leaves the desktop resolving the visible space after a request in another', async () => {
    // Half of the singleton-capture risk §3.8 names, and the half a test can
    // state plainly: once the request's own async work is done, a desktop call
    // resolves the visible space again. The other half — a long-lived object
    // first created inside a request — is held off by reading the store in one
    // place and never storing what it returns, which no test can pin; see the
    // Risk note in §3.8 (review).
    open('a', A)
    open('b', B)
    showSpace('a')
    let inside: string | null = null
    await runInSpace('b', async () => {
      await Promise.resolve()
      inside = getPmRoot()
    })
    expect(inside).toBe(B)
    expect(getPmRoot()).toBe(A)
  })

  it('keeps two requests in flight at once apart', async () => {
    // The R1-5 row asks for this one by name. The gateway's own test drives a
    // stub `runInSpace`, so this is the only place `AsyncLocalStorage` itself
    // is held to it: both requests are inside their space across an await
    // barrier, interleaved, and neither sees the other's.
    open('a', A)
    open('b', B)
    showSpace('a')
    let releaseA = (): void => {}
    let releaseB = (): void => {}
    const waitA = new Promise<void>((r) => (releaseA = r))
    const waitB = new Promise<void>((r) => (releaseB = r))
    const seen: Record<string, string[]> = { a: [], b: [] }

    const first = runInSpace('a', async () => {
      seen.a.push(getPmRoot() ?? 'none')
      releaseB()
      await waitA
      // Resumed after the other request ran its whole body in between.
      seen.a.push(getPmRoot() ?? 'none')
    })
    const second = runInSpace('b', async () => {
      await waitB
      seen.b.push(getPmRoot() ?? 'none')
      releaseA()
      await Promise.resolve()
      seen.b.push(getPmRoot() ?? 'none')
    })
    await Promise.all([first, second])

    expect(seen).toEqual({ a: [A, A], b: [B, B] })
    // And the desktop is where it was.
    expect(getPmRoot()).toBe(A)
  })

  it('resolves nothing for a space that is not live, rather than the visible one', () => {
    open('a', A)
    showSpace('a')
    runInSpace('gone', () => {
      expect(getPmRoot()).toBeNull()
      expect(getWorkspaceRoots()).toEqual([])
    })
  })

  it('takes the innermost space when nested', () => {
    open('a', A)
    open('b', B)
    runInSpace('a', () => {
      runInSpace('b', () => expect(getPmRoot()).toBe(B))
      expect(getPmRoot()).toBe(A)
    })
  })

  it('getSpaceRoots reads a space without entering it', () => {
    open('a', A)
    open('b', B)
    showSpace('a')
    expect(getSpaceRoots('b')).toEqual([B])
    expect(getSpaceRoots('gone')).toEqual([])
    expect(getPmRoot()).toBe(A)
  })
})
