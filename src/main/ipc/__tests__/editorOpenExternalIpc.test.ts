// @vitest-environment node
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  openPath: vi.fn(async () => ''),
  spawn: vi.fn(() => ({ unref: () => {}, once: () => {} })),
  command: '',
  args: '{file}',
  diagLogPath: ''
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn)
  },
  shell: { openPath: h.openPath }
}))

vi.mock('../../platform/process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/process')>()),
  spawn: h.spawn
}))

vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'editor.externalCommand' ? h.command : h.args)
  }
}))

vi.mock('../../diagnostics/mainDiagnostics', () => ({
  getDiagnosticsLog: () => ({ filePath: h.diagLogPath })
}))

import { registerEditorOpenExternalHandlers } from '../editorOpenExternalIpc'
import { closeAllSpaces, showOnlyFolder } from '../../services/__tests__/spaceFixtures'

registerEditorOpenExternalHandlers()

const invoke = (filePath: string, line?: number): Promise<{ ok: boolean; error?: string }> =>
  h.handlers.get('editor:openExternal')!({}, filePath, line) as Promise<{
    ok: boolean
    error?: string
  }>

let root: string
let outside: string

beforeEach(() => {
  h.openPath.mockClear()
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-ext-root-'))
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-ext-out-'))
  h.diagLogPath = path.join(outside, 'diagnostics.jsonl')
  fs.writeFileSync(path.join(root, 'a.ts'), 'ok')
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'no')
  fs.writeFileSync(h.diagLogPath, '{}')
  showOnlyFolder(root)
})

afterEach(() => {
  closeAllSpaces()
  fs.rmSync(root, { recursive: true, force: true })
  fs.rmSync(outside, { recursive: true, force: true })
})

describe('editor:openExternal containment', () => {
  it('opens a file inside the workspace', async () => {
    const file = path.join(root, 'a.ts')
    expect(await invoke(file)).toEqual({ ok: true })
    expect(h.openPath).toHaveBeenCalledWith(file)
  })

  it('rejects files outside the workspace and symlink escapes', async () => {
    fs.symlinkSync(outside, path.join(root, 'escape'), 'junction')
    const link = path.join(root, 'leak.txt')
    let hasFileSymlink = true
    try {
      fs.symlinkSync(path.join(outside, 'secret.txt'), link, 'file')
    } catch {
      // Windows without Developer Mode cannot create file symlinks.
      hasFileSymlink = false
    }

    expect(await invoke(path.join(outside, 'secret.txt'))).toEqual({
      ok: false,
      error: 'Path is outside the workspace'
    })
    expect(await invoke(path.join(root, 'escape', 'secret.txt'))).toEqual({
      ok: false,
      error: 'Path is outside the workspace'
    })
    if (hasFileSymlink) {
      expect(await invoke(link)).toEqual({
        ok: false,
        error: 'Path is outside the workspace'
      })
    }
    expect(h.openPath).not.toHaveBeenCalled()
  })

  it('rejects when no workspace is open, except for the diagnostics log', async () => {
    showOnlyFolder(null)
    expect(await invoke(path.join(root, 'a.ts'))).toEqual({
      ok: false,
      error: 'No workspace is open'
    })
    expect(await invoke(h.diagLogPath)).toEqual({ ok: true })
    expect(h.openPath).toHaveBeenCalledWith(h.diagLogPath)
  })
})

describe('editor:openExternal arguments', () => {
  afterEach(() => {
    h.command = ''
    h.args = '{file}'
  })

  it('drops the line flag with its value when no line is given', async () => {
    const file = path.join(root, 'a.ts')
    h.command = 'ed'
    h.args = '--wait --line {line} {file}'

    await invoke(file)
    expect(h.spawn).toHaveBeenLastCalledWith('ed', ['--wait', file], expect.anything())
    await invoke(file, 7)
    expect(h.spawn).toHaveBeenLastCalledWith(
      'ed',
      ['--wait', '--line', '7', file],
      expect.anything()
    )
  })
})
