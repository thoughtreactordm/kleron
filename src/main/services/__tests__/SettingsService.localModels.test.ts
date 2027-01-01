import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

// SettingsService reads userData from electron's app — point it at a temp dir.
const h = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }))

import { SettingsService } from '../SettingsService'

// Writes settings.json only when stored is given, then loads a fresh service.
function load(stored?: Record<string, unknown>): SettingsService {
  if (stored) fs.writeFileSync(path.join(h.dir, 'settings.json'), JSON.stringify(stored))
  const service = new SettingsService()
  service.load()
  return service
}

// A second SettingsService instance over the same folder, without rewriting it.
function reopen(): SettingsService {
  const service = new SettingsService()
  service.load()
  return service
}

describe('local models default (off for new installs)', () => {
  beforeEach(() => {
    h.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-settings-'))
  })
  afterEach(() => {
    fs.rmSync(h.dir, { recursive: true, force: true })
  })

  it('a new install starts with local models off, and they stay off after a restart', () => {
    const service = load()
    expect(service.get('ollama.enabled')).toBe(false)
    service.set('editor.fontSize', 15)
    expect(reopen().get('ollama.enabled')).toBe(false)
  })

  it('an install from before the change keeps them on', () => {
    expect(load({ 'editor.fontSize': 15 }).get('ollama.enabled')).toBe(true)
    expect(reopen().get('ollama.enabled')).toBe(true)
  })

  it('an explicit choice is kept', () => {
    expect(load({ 'ollama.enabled': false }).get('ollama.enabled')).toBe(false)
  })

  it('reset to default is not undone at the next launch', () => {
    const service = load({ 'editor.fontSize': 15 })
    service.reset('ollama.enabled')
    expect(reopen().get('ollama.enabled')).toBe(false)
  })
})
