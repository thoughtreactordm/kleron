// @vitest-environment node
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The fs:* IPC contract (WS26-4): fs:exists answers instead of throwing, the
// read handlers report a missing file as null, and every other failure throws a
// sentence a toast can show as-is.

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn)
  },
  shell: { showItemInFolder: vi.fn() }
}))

import { registerFilesystemHandlers } from '../filesystemHandlers'
import { closeAllSpaces, showOnlyFolder } from '../../services/__tests__/spaceFixtures'
import type { FileOpsService } from '../../services/fileOps'

registerFilesystemHandlers({} as FileOpsService)

const invoke = async (channel: string, ...args: unknown[]): Promise<unknown> =>
  h.handlers.get(channel)!({}, ...args)

let root: string
let outside: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-fs-root-'))
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-fs-out-'))
  fs.writeFileSync(path.join(outside, 'notes.md'), 'x')
  showOnlyFolder(root)
})

afterEach(() => {
  closeAllSpaces()
  fs.rmSync(root, { recursive: true, force: true })
  fs.rmSync(outside, { recursive: true, force: true })
})

describe('fs:exists', () => {
  it('tells a missing file apart from one outside the workspace, without throwing', async () => {
    fs.writeFileSync(path.join(root, 'a.ts'), '')
    expect(await invoke('fs:exists', path.join(root, 'a.ts'))).toEqual({ exists: true, size: 0 })
    expect(await invoke('fs:exists', path.join(root, 'b.ts'))).toEqual({ exists: false })
    expect(await invoke('fs:exists', path.join(outside, 'notes.md'))).toEqual({
      exists: false,
      reason: 'outside-workspace'
    })
    showOnlyFolder(null)
    expect(await invoke('fs:exists', path.join(root, 'a.ts'))).toEqual({
      exists: false,
      reason: 'no-workspace'
    })
  })
})

describe('fs:exists size', () => {
  it("reports a file's size, and none for a folder", async () => {
    fs.writeFileSync(path.join(root, 'engine.dll'), '')
    fs.truncateSync(path.join(root, 'engine.dll'), 3 * 1024 * 1024)
    fs.mkdirSync(path.join(root, 'src'))
    expect(await invoke('fs:exists', path.join(root, 'engine.dll'))).toEqual({
      exists: true,
      size: 3 * 1024 * 1024
    })
    expect(await invoke('fs:exists', path.join(root, 'src'))).toEqual({ exists: true })
  })
})

describe('fs:readFile / fs:readFileBytes', () => {
  it('report a missing file as null', async () => {
    expect(await invoke('fs:readFile', path.join(root, 'gone.md'))).toBeNull()
    expect(await invoke('fs:readFileBytes', path.join(root, 'gone.png'))).toBeNull()
  })

  it('throw readable errors for a folder and a path outside the workspace', async () => {
    fs.mkdirSync(path.join(root, 'src'))
    await expect(invoke('fs:readFile', path.join(root, 'src'))).rejects.toThrow(
      '"src" is a folder, not a file.'
    )
    await expect(invoke('fs:readFile', path.join(outside, 'notes.md'))).rejects.toThrow(
      `"notes.md" is outside the workspace, so Kleron won't open it.`
    )
  })
})

describe('write, create, rename, duplicate and reveal', () => {
  it('refuse paths outside the workspace in plain words', async () => {
    const out = path.join(outside, 'notes.md')
    await expect(invoke('fs:writeFile', out, 'y')).rejects.toThrow(
      /outside the workspace, so Kleron won't save it/
    )
    await expect(invoke('fs:createFile', { dirPath: outside, name: 'n.md' })).rejects.toThrow(
      /won't create it/
    )
    await expect(
      invoke('fs:rename', { oldPath: out, newPath: path.join(root, 'n.md') })
    ).rejects.toThrow(/won't rename it/)
    await expect(invoke('fs:duplicate', { filepath: out })).rejects.toThrow(/won't duplicate it/)
    await expect(invoke('fs:reveal', out)).rejects.toThrow(/won't reveal it/)
    expect(fs.readFileSync(out, 'utf-8')).toBe('x')
  })

  it('say so when no workspace is open', async () => {
    showOnlyFolder(null)
    await expect(invoke('fs:writeFile', path.join(root, 'a.md'), '')).rejects.toThrow(
      "No workspace is open, so Kleron can't save files. Open a project and retry."
    )
  })

  it('word I/O failures like the file-ops service does', async () => {
    await expect(
      invoke('fs:rename', { oldPath: path.join(root, 'gone.md'), newPath: path.join(root, 'b.md') })
    ).rejects.toThrow('"gone.md" or its folder no longer exists. Refresh the Explorer and retry.')
    await expect(invoke('fs:duplicate', { filepath: path.join(root, 'gone.md') })).rejects.toThrow(
      /"gone\.md" or its folder no longer exists/
    )
    await expect(invoke('fs:reveal', path.join(root, 'gone.md'))).rejects.toThrow(
      /no longer exists/
    )
  })
})

describe('fs:readDirectory / fs:listAllFiles / fs:recentFiles containment', () => {
  it('refuses directories outside the workspace and symlink escapes', async () => {
    fs.symlinkSync(outside, path.join(root, 'escape'))
    await expect(invoke('fs:readDirectory', outside)).rejects.toThrow(
      /outside the workspace, so Kleron won't read it/
    )
    await expect(invoke('fs:readDirectory', path.join(root, 'escape'))).rejects.toThrow(
      /outside the workspace, so Kleron won't read it/
    )
    await expect(invoke('fs:listAllFiles', outside)).rejects.toThrow(
      /outside the workspace, so Kleron won't list it/
    )
    await expect(invoke('fs:recentFiles', outside)).rejects.toThrow(
      /outside the workspace, so Kleron won't list it/
    )
  })

  it('lists files inside the workspace normally', async () => {
    fs.writeFileSync(path.join(root, 'hello.ts'), 'export const x = 1')
    const entries = (await invoke('fs:readDirectory', root)) as Array<{ name: string }>
    expect(entries.map((e) => e.name)).toContain('hello.ts')
    const files = (await invoke('fs:listAllFiles', root)) as string[]
    expect(files).toContain('hello.ts')
    const recent = (await invoke('fs:recentFiles', root)) as Array<{ path: string }>
    expect(recent.map((r) => r.path)).toContain('hello.ts')
  })
})
