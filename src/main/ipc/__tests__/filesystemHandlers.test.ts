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
import type { FileWatcherService } from '../../services/FileWatcherService'
import type { FileOpsService } from '../../services/fileOps'

registerFilesystemHandlers({} as FileWatcherService, {} as FileOpsService)

const invoke = (channel: string, ...args: unknown[]): unknown =>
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
  it('tells a missing file apart from one outside the workspace, without throwing', () => {
    fs.writeFileSync(path.join(root, 'a.ts'), '')
    expect(invoke('fs:exists', path.join(root, 'a.ts'))).toEqual({ exists: true })
    expect(invoke('fs:exists', path.join(root, 'b.ts'))).toEqual({ exists: false })
    expect(invoke('fs:exists', path.join(outside, 'notes.md'))).toEqual({
      exists: false,
      reason: 'outside-workspace'
    })
    showOnlyFolder(null)
    expect(invoke('fs:exists', path.join(root, 'a.ts'))).toEqual({
      exists: false,
      reason: 'no-workspace'
    })
  })
})

describe('fs:readFile / fs:readFileBytes', () => {
  it('report a missing file as null', () => {
    expect(invoke('fs:readFile', path.join(root, 'gone.md'))).toBeNull()
    expect(invoke('fs:readFileBytes', path.join(root, 'gone.png'))).toBeNull()
  })

  it('throw readable errors for a folder and a path outside the workspace', () => {
    fs.mkdirSync(path.join(root, 'src'))
    expect(() => invoke('fs:readFile', path.join(root, 'src'))).toThrow(
      '"src" is a folder, not a file.'
    )
    expect(() => invoke('fs:readFile', path.join(outside, 'notes.md'))).toThrow(
      `"notes.md" is outside the workspace, so Kleron won't open it.`
    )
  })
})

describe('write, create, rename, duplicate and reveal', () => {
  it('refuse paths outside the workspace in plain words', () => {
    const out = path.join(outside, 'notes.md')
    expect(() => invoke('fs:writeFile', out, 'y')).toThrow(
      /outside the workspace, so Kleron won't save it/
    )
    expect(() => invoke('fs:createFile', { dirPath: outside, name: 'n.md' })).toThrow(
      /won't create it/
    )
    expect(() => invoke('fs:rename', { oldPath: out, newPath: path.join(root, 'n.md') })).toThrow(
      /won't rename it/
    )
    expect(() => invoke('fs:duplicate', { filepath: out })).toThrow(/won't duplicate it/)
    expect(() => invoke('fs:reveal', out)).toThrow(/won't reveal it/)
    expect(fs.readFileSync(out, 'utf-8')).toBe('x')
  })

  it('say so when no workspace is open', () => {
    showOnlyFolder(null)
    expect(() => invoke('fs:writeFile', path.join(root, 'a.md'), '')).toThrow(
      "No workspace is open, so Kleron can't save files. Open a project and retry."
    )
  })

  it('word I/O failures like the file-ops service does', () => {
    expect(() =>
      invoke('fs:rename', { oldPath: path.join(root, 'gone.md'), newPath: path.join(root, 'b.md') })
    ).toThrow('"gone.md" or its folder no longer exists. Refresh the Explorer and retry.')
    expect(() => invoke('fs:duplicate', { filepath: path.join(root, 'gone.md') })).toThrow(
      /"gone\.md" or its folder no longer exists/
    )
    expect(() => invoke('fs:reveal', path.join(root, 'gone.md'))).toThrow(/no longer exists/)
  })
})
