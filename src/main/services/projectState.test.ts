import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assertWithinWorkspace,
  addFolder,
  getActiveRepoPath,
  getPmRoot,
  getWorkspace,
  getWorkspaceRoots,
  getWorkspaceSteer,
  isPmRootAvailable,
  openWorkspaceFile,
  removeFolder,
  renameFolder,
  restoreWorkspace,
  setSingleFolderWorkspace
} from './projectState'

const ROOT = path.resolve('/work/proj')

afterEach(() => setSingleFolderWorkspace(null))

describe('projectState — single-folder workspace', () => {
  it('exposes one root through all three accessors', () => {
    setSingleFolderWorkspace(ROOT)
    expect(getPmRoot()).toBe(ROOT)
    expect(getActiveRepoPath()).toBe(ROOT)
    expect(getWorkspaceRoots()).toEqual([ROOT])
  })

  it('clears to no workspace with a null path', () => {
    setSingleFolderWorkspace(ROOT)
    setSingleFolderWorkspace(null)
    expect(getWorkspace()).toBeNull()
    expect(getWorkspaceRoots()).toEqual([])
  })
})

describe('assertWithinWorkspace — the fs write/delete/rename gate', () => {
  it('throws when no workspace is open', () => {
    setSingleFolderWorkspace(null)
    expect(() => assertWithinWorkspace(path.join(ROOT, 'a.ts'))).toThrow(/No workspace is open/)
  })

  it('accepts a path under the root and the root itself', () => {
    setSingleFolderWorkspace(ROOT)
    expect(assertWithinWorkspace(path.join(ROOT, 'src', 'a.ts'))).toBe(
      path.join(ROOT, 'src', 'a.ts')
    )
    expect(assertWithinWorkspace(ROOT)).toBe(ROOT)
  })

  it('resolves a relative path against the first root', () => {
    setSingleFolderWorkspace(ROOT)
    expect(assertWithinWorkspace('src/a.ts')).toBe(path.join(ROOT, 'src', 'a.ts'))
  })

  it('throws for a path under no root', () => {
    setSingleFolderWorkspace(ROOT)
    expect(() => assertWithinWorkspace(path.resolve('/etc/passwd'))).toThrow(
      /outside the workspace/
    )
    // A sibling that merely shares a name prefix must not slip through.
    expect(() => assertWithinWorkspace(path.resolve('/work/proj-evil/x'))).toThrow(
      /outside the workspace/
    )
  })

  it('accepts a path under any root once a second folder is added', () => {
    setSingleFolderWorkspace(ROOT)
    const other = path.resolve('/other/lib')
    const result = addFolder(other)
    expect(result.ok).toBe(true)
    expect(assertWithinWorkspace(path.join(other, 'index.ts'))).toBe(path.join(other, 'index.ts'))
  })
})

describe('workspace folder mutations', () => {
  it('rejects duplicate and nested folders', () => {
    setSingleFolderWorkspace(ROOT)
    expect(addFolder(ROOT)).toEqual({ ok: false, reason: 'duplicate' })
    expect(addFolder(path.join(ROOT, 'sub'))).toEqual({ ok: false, reason: 'nested' })
  })

  it('refuses to remove the PM root', () => {
    setSingleFolderWorkspace(ROOT)
    const pmRootId = getWorkspace()!.pmRootId
    expect(removeFolder(pmRootId)).toEqual({ ok: false, reason: 'pm-root' })
  })

  it('removes a non-PM folder', () => {
    setSingleFolderWorkspace(ROOT)
    const added = addFolder(path.resolve('/other/lib'))
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(removeFolder(added.folder.id)).toEqual({ ok: true })
    expect(getWorkspaceRoots()).toEqual([ROOT])
  })

  it('renames a folder, trimming and rejecting an empty name', () => {
    setSingleFolderWorkspace(ROOT)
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
    setSingleFolderWorkspace(null)
    expect(getWorkspaceSteer()).toBeNull()
    setSingleFolderWorkspace(ROOT)
    expect(getWorkspaceSteer()).toBeNull()
  })

  it('names every folder, marks the PM root, and points at the tool once multi-root', () => {
    setSingleFolderWorkspace(ROOT)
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
