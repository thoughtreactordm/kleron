import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

// SettingsService reads userData from electron's app — point it at a temp dir.
const h = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }))

import { SettingsService } from '../SettingsService'

// settings.json can hold keys in plaintext (the fallback). The editor only ever sees them blanked,
// saving from the editor keeps them, and the file is owner-only.

const STORED = {
  'ollama.defaultDecided': true,
  'editor.fontSize': 14,
  'openrouter.apiKey': 'plain:v1:sk-or-secret',
  'notifications.ntfy.server': 'plain:v1:https://ntfy.example.com',
  'secrets.allowPlaintextFallback': true,
  'vercelGateway.baseUrl': 'https://ai-gateway.vercel.sh/v1'
}

const file = (): string => path.join(h.dir, 'settings.json')
const onDisk = (): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(file(), 'utf-8')) as Record<string, unknown>
const mode = (): number => fs.statSync(file()).mode & 0o777

function serviceWith(stored: Record<string, unknown>, fileMode = 0o644): SettingsService {
  fs.writeFileSync(file(), JSON.stringify(stored, null, 2), { mode: fileMode })
  fs.chmodSync(file(), fileMode)
  const service = new SettingsService()
  service.load()
  return service
}

describe('settings.json secrets in the editor', () => {
  beforeEach(() => {
    h.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-settings-secrets-'))
  })
  afterEach(() => {
    fs.rmSync(h.dir, { recursive: true, force: true })
  })

  it('reads a file whose values hold "//" (URLs are not comments)', () => {
    const service = serviceWith(STORED)
    expect(service.get('vercelGateway.baseUrl')).toBe('https://ai-gateway.vercel.sh/v1')
    expect(service.get('notifications.ntfy.server')).toBe('plain:v1:https://ntfy.example.com')
  })

  it('still strips real comments', () => {
    fs.writeFileSync(file(), '{\n  // a note\n  "editor.fontSize": 15 /* inline */\n}')
    const service = new SettingsService()
    service.load()
    expect(service.get('editor.fontSize')).toBe(15)
  })

  it('opens the file with every secret blanked', () => {
    const service = serviceWith(STORED)
    const shown = service.readFileForEditor()
    expect(shown).not.toContain('sk-or-secret')
    expect(shown).not.toContain('ntfy.example.com')
    expect(JSON.parse(shown)).toEqual({
      ...STORED,
      'openrouter.apiKey': '',
      'notifications.ntfy.server': ''
    })
  })

  it('blanks secrets even when the file does not parse', () => {
    fs.writeFileSync(
      file(),
      '{ "openrouter.apiKey": "sk-legacy", "future.token": "plain:v1:tok", oops }'
    )
    const shown = new SettingsService().readFileForEditor()
    expect(shown).not.toContain('sk-legacy')
    expect(shown).not.toContain('plain:v1:tok')
    expect(shown).toContain('"openrouter.apiKey": ""')
  })

  it('refuses to save over a file it cannot read, and leaves the text alone', () => {
    const broken = '{\n  "openrouter.apiKey": "plain:v1:sk-or-secret",\n  "editor.fontSize": 14,\n}'
    fs.writeFileSync(file(), broken)
    const service = new SettingsService()
    service.load()

    expect(() => service.set('editor.fontSize', 18)).toThrow(/settings\.json/)
    expect(() => service.reset('editor.fontSize')).toThrow(/settings\.json/)
    expect(() => service.switchMode('lite', false)).toThrow(/settings\.json/)
    expect(fs.readFileSync(file(), 'utf-8')).toBe(broken)
  })

  it('still saves over an empty file', () => {
    fs.writeFileSync(file(), '')
    const service = new SettingsService()
    service.load()
    service.set('editor.fontSize', 18)
    expect(onDisk()).toEqual({ 'editor.fontSize': 18, 'ollama.defaultDecided': true })
  })

  it('keeps the settings it has when the file breaks while running', async () => {
    const service = serviceWith(STORED)
    service.watchFile()
    const changed = vi.fn()
    service.onChange(changed)

    fs.writeFileSync(file(), '{ "editor.fontSize": 20, }')
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(changed).not.toHaveBeenCalled()
    expect(service.get('editor.fontSize')).toBe(14)

    fs.writeFileSync(file(), '{ "editor.fontSize": 20 }')
    await vi.waitFor(() => expect(service.get('editor.fontSize')).toBe(20))
    service.stopWatching()
  })

  it('keeps following the file after a tool replaces it by rename', async () => {
    const service = serviceWith(STORED)
    service.watchFile()

    for (const size of [16, 17, 18]) {
      fs.writeFileSync(`${file()}.tmp`, JSON.stringify({ 'editor.fontSize': size }))
      fs.renameSync(`${file()}.tmp`, file())
      await vi.waitFor(() => expect(service.get('editor.fontSize')).toBe(size))
    }
    service.stopWatching()
  })

  it('repairing a broken file in the editor keeps the stored keys', () => {
    fs.writeFileSync(file(), '{ "openrouter.apiKey": "plain:v1:sk-or-secret", }')
    const service = new SettingsService()
    service.load()
    const shown = service.readFileForEditor()
    expect(shown).not.toContain('sk-or-secret')

    service.writeFileContent(shown.replace(', }', ' }'))
    expect(onDisk()).toEqual({ 'openrouter.apiKey': 'plain:v1:sk-or-secret' })
  })

  it('saving the blanked file keeps the stored keys', () => {
    const service = serviceWith(STORED)
    const edited = service
      .readFileForEditor()
      .replace('"editor.fontSize": 14', '"editor.fontSize": 18')
    service.writeFileContent(edited)
    expect(onDisk()).toEqual({ ...STORED, 'editor.fontSize': 18 })
  })

  it('refuses a save that changes a key, and leaves the file alone', () => {
    const service = serviceWith(STORED)
    const before = fs.readFileSync(file(), 'utf-8')
    const edited = service
      .readFileForEditor()
      .replace('"openrouter.apiKey": ""', '"openrouter.apiKey": "sk-typed"')
    expect(() => service.writeFileContent(edited)).toThrow(/openrouter\.apiKey.*Providers/)
    expect(fs.readFileSync(file(), 'utf-8')).toBe(before)
  })

  it('refuses content that is not a JSON object', () => {
    const service = serviceWith(STORED)
    expect(() => service.writeFileContent('{ "editor.fontSize": ')).toThrow(/isn't valid JSON/)
    expect(() => service.writeFileContent('[]')).toThrow(/isn't valid JSON/)
    expect(onDisk()).toEqual(STORED)
  })

  it('keeps the text as typed when there is no secret to restore', () => {
    const service = serviceWith({ 'editor.fontSize': 14 })
    const typed = '{\n  // bigger\n  "editor.fontSize": 16\n}\n'
    service.writeFileContent(typed)
    expect(fs.readFileSync(file(), 'utf-8')).toBe(typed)
  })
})

describe('settings.json file mode', () => {
  beforeEach(() => {
    h.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-settings-mode-'))
  })
  afterEach(() => {
    fs.rmSync(h.dir, { recursive: true, force: true })
  })

  it.skipIf(process.platform === 'win32')('creates the file 0600', () => {
    new SettingsService().load()
    expect(mode()).toBe(0o600)
  })

  it.skipIf(process.platform === 'win32')('tightens an older 0644 file on load', () => {
    serviceWith({ 'editor.fontSize': 14 })
    expect(mode()).toBe(0o600)
  })

  it.skipIf(process.platform === 'win32')('stays 0600 after set and editor saves', () => {
    const service = serviceWith({ 'editor.fontSize': 14 })
    fs.chmodSync(file(), 0o644)
    service.set('editor.fontSize', 16)
    expect(mode()).toBe(0o600)
    fs.chmodSync(file(), 0o644)
    service.writeFileContent('{ "editor.fontSize": 17 }')
    expect(mode()).toBe(0o600)
  })
})
