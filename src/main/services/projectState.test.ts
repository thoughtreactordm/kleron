import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assertWithinWorkspace,
  addFolder,
  getActiveRepoPath,
  getPmRoot,
  getWorkspace,
  getWorkspaceRoots,
  removeFolder,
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
})
