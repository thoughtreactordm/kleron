// @vitest-environment node
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The fs:exists handler answers instead of throwing, the read handlers report a missing file as
// null, and every other failure throws a sentence a toast can show as-is.

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn)
  },
  shell: { showItemInFolder: vi.fn() }
}))

import { BINARY_SNIFF_BYTES, MAX_REVIEW_FILE_BYTES } from '../../../shared/fileOps'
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
    expect(await invoke('fs:exists', path.join(root, 'a.ts'))).toEqual({ exists: true })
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

describe('fs:readFileCapped', () => {
  const sized = (name: string, bytes: number): string => {
    const file = path.join(root, name)
    // Text, not zero-fill: a NUL in the first bytes would read as binary.
    fs.writeFileSync(file, Buffer.alloc(bytes, 'a'))
    return file
  }

  it('returns the content of a file under the limit, and of one exactly at it', async () => {
    fs.writeFileSync(path.join(root, 'a.ts'), 'café')
    expect(await invoke('fs:readFileCapped', path.join(root, 'a.ts'))).toEqual({
      status: 'ok',
      content: 'café'
    })
    const atLimit = await invoke('fs:readFileCapped', sized('edge.log', MAX_REVIEW_FILE_BYTES))
    expect(atLimit).toMatchObject({ status: 'ok' })
    expect((atLimit as { content: string }).content).toHaveLength(MAX_REVIEW_FILE_BYTES)
  })

  it('reports a file with a NUL in its first bytes as binary, without content or further reads', async () => {
    const file = path.join(root, 'engine.dll')
    const bytes = Buffer.alloc(3 * 1024 * 1024, 'a')
    bytes[BINARY_SNIFF_BYTES - 1] = 0
    fs.writeFileSync(file, bytes)
    const open = fs.promises.open.bind(fs.promises)
    const reads: ReturnType<typeof vi.spyOn>[] = []
    const spy = vi.spyOn(fs.promises, 'open').mockImplementation(async (...args) => {
      const handle = await open(...(args as Parameters<typeof open>))
      reads.push(vi.spyOn(handle, 'read'))
      return handle
    })
    try {
      expect(await invoke('fs:readFileCapped', file)).toEqual({ status: 'binary' })
      expect(reads).toHaveLength(1)
      expect(reads[0]).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
    }
  })

  it('reads a text file whose only NUL is past the first bytes, and an empty file', async () => {
    const file = path.join(root, 'late-nul.txt')
    const bytes = Buffer.alloc(BINARY_SNIFF_BYTES + 10, 'a')
    bytes[BINARY_SNIFF_BYTES] = 0
    fs.writeFileSync(file, bytes)
    expect(await invoke('fs:readFileCapped', file)).toEqual({
      status: 'ok',
      content: bytes.toString('utf-8')
    })
    fs.writeFileSync(path.join(root, 'empty.txt'), '')
    expect(await invoke('fs:readFileCapped', path.join(root, 'empty.txt'))).toEqual({
      status: 'ok',
      content: ''
    })
  })

  it('reports a file over the limit as too large without reading its content', async () => {
    const big = sized('engine.dll', MAX_REVIEW_FILE_BYTES + 1)
    const readFile = vi.spyOn(fs.promises, 'readFile')
    const open = fs.promises.open.bind(fs.promises)
    const reads: unknown[] = []
    const spy = vi.spyOn(fs.promises, 'open').mockImplementation(async (...args) => {
      const handle = await open(...(args as Parameters<typeof open>))
      reads.push(vi.spyOn(handle, 'read'))
      return handle
    })
    try {
      expect(await invoke('fs:readFileCapped', big)).toEqual({ status: 'too-large' })
      expect(readFile).not.toHaveBeenCalled()
      expect(reads).toHaveLength(1)
      expect(reads[0]).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
      readFile.mockRestore()
    }
  })

  it('stops reading a file that outgrew the limit after the size check', async () => {
    // The handle's size says it fits; the bytes behind it do not.
    const file = sized('grows.log', MAX_REVIEW_FILE_BYTES + 5)
    const open = fs.promises.open.bind(fs.promises)
    const spy = vi.spyOn(fs.promises, 'open').mockImplementation(async (...args) => {
      const handle = await open(...(args as Parameters<typeof open>))
      vi.spyOn(handle, 'stat').mockResolvedValue({ size: 10 } as fs.Stats as never)
      return handle
    })
    try {
      expect(await invoke('fs:readFileCapped', file)).toEqual({ status: 'too-large' })
    } finally {
      spy.mockRestore()
    }
  })

  it('reports a missing file, and rejects a folder or a path outside the workspace', async () => {
    expect(await invoke('fs:readFileCapped', path.join(root, 'gone.md'))).toEqual({
      status: 'missing'
    })
    fs.mkdirSync(path.join(root, 'src'))
    await expect(invoke('fs:readFileCapped', path.join(root, 'src'))).rejects.toThrow(
      '"src" is a folder, not a file.'
    )
    await expect(invoke('fs:readFileCapped', path.join(outside, 'notes.md'))).rejects.toThrow(
      `"notes.md" is outside the workspace, so Kleron won't open it.`
    )
    showOnlyFolder(null)
    await expect(invoke('fs:readFileCapped', path.join(root, 'a.ts'))).rejects.toThrow(
      "No workspace is open, so Kleron can't open files."
    )
  })

  it('treats .asar archives as binary without opening them, while still gating paths outside the workspace', async () => {
    const archive = path.join(root, 'app.asar')
    fs.writeFileSync(archive, 'not-a-real-asar')
    const openSpy = vi.spyOn(fs.promises, 'open')
    try {
      expect(await invoke('fs:readFileCapped', archive)).toEqual({ status: 'binary' })
      expect(openSpy).not.toHaveBeenCalled()
      await expect(invoke('fs:readFileCapped', path.join(outside, 'app.asar'))).rejects.toThrow(
        '"app.asar" is outside the workspace'
      )
      expect(openSpy).not.toHaveBeenCalled()
    } finally {
      openSpy.mockRestore()
    }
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

  it('create and rename refuse a name that is taken, and leave that file alone', async () => {
    const taken = path.join(root, 'README.md')
    const other = path.join(root, 'draft.md')
    fs.writeFileSync(taken, 'keep me')
    fs.writeFileSync(other, 'draft')

    await expect(invoke('fs:createFile', { dirPath: root, name: 'README.md' })).rejects.toThrow(
      '"README.md" already exists'
    )
    await expect(invoke('fs:rename', { oldPath: other, newPath: taken })).rejects.toThrow(
      '"README.md" already exists'
    )
    expect(fs.readFileSync(taken, 'utf-8')).toBe('keep me')
    expect(fs.readFileSync(other, 'utf-8')).toBe('draft')
  })

  it('create a new file and rename onto a free name', async () => {
    const made = await invoke('fs:createFile', { dirPath: root, name: 'new.md' })
    expect(made).toBe(path.join(root, 'new.md'))
    await invoke('fs:rename', { oldPath: made, newPath: path.join(root, 'New.md') })
    expect(fs.readdirSync(root)).toContain('New.md')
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
    fs.symlinkSync(outside, path.join(root, 'escape'), 'junction')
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

describe('fs:listAllFiles / fs:recentFiles', () => {
  it('return non-ASCII names of a git repo as they are on disk', async () => {
    execFileSync('git', ['init', '-q'], { cwd: root })
    fs.writeFileSync(path.join(root, 'café.txt'), 'x')
    expect(await invoke('fs:listAllFiles', root)).toEqual(['café.txt'])
    expect(await invoke('fs:recentFiles', root)).toMatchObject([{ path: 'café.txt' }])
  })
})
