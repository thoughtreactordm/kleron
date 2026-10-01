import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

// SettingsService reads userData from electron's app — point it at a temp dir.
const h = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }))

import { SettingsService } from '../SettingsService'

// ---------------------------------------------------------------------------
// WS24-1: settings resolve as override ?? mode default ?? base default, and an
// explicit override outlives a mode switch.
// ---------------------------------------------------------------------------

function serviceWith(stored: Record<string, unknown>): SettingsService {
  fs.writeFileSync(path.join(h.dir, 'settings.json'), JSON.stringify(stored))
  const service = new SettingsService()
  service.load()
  return service
}

describe('SettingsService mode layering', () => {
  beforeEach(() => {
    h.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-settings-'))
  })
  afterEach(() => {
    fs.rmSync(h.dir, { recursive: true, force: true })
  })

  it('reads userData at load time, after the dev build re-paths it', () => {
    const service = new SettingsService()
    const devDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-settings-dev-'))
    fs.writeFileSync(path.join(devDir, 'settings.json'), '{"experience.mode":"lite"}')
    const importTimeDir = h.dir
    h.dir = devDir
    try {
      service.load()
      expect(service.getMode()).toBe('lite')
      expect(service.getFilePath()).toBe(path.join(devDir, 'settings.json'))
    } finally {
      h.dir = importTimeDir
      fs.rmSync(devDir, { recursive: true, force: true })
    }
  })

  it('resolves Lite mode defaults under the user overrides', () => {
    const service = serviceWith({ 'experience.mode': 'lite' })
    const all = service.getAll()
    expect(all['panels.enabled.git']).toBe(false)
    expect(all['chat.effortCeiling']).toBe('medium')
    expect(service.get('panels.enabled.git')).toBe(false)
    expect(service.get('kanban.enabled')).toBe(true)
  })

  it('keeps an override across a mode switch', () => {
    const service = serviceWith({ 'experience.mode': 'lite' })
    service.set('panels.enabled.git', true)
    expect(service.get('panels.enabled.git')).toBe(true)

    service.set('experience.mode', 'advanced')
    expect(service.get('panels.enabled.git')).toBe(true)
    expect(service.getOverrideKeys()).toContain('panels.enabled.git')

    service.set('experience.mode', 'lite')
    expect(service.get('panels.enabled.git')).toBe(true)
  })

  it('persists an override that equals the base default', () => {
    const service = serviceWith({ 'experience.mode': 'lite' })
    service.set('panels.enabled.git', true)
    const onDisk = JSON.parse(fs.readFileSync(path.join(h.dir, 'settings.json'), 'utf-8'))
    expect(onDisk['panels.enabled.git']).toBe(true)
  })

  it('falls back to the mode default on reset, not the base default', () => {
    const service = serviceWith({ 'experience.mode': 'lite', 'chat.allowFafo': true })
    expect(service.get('chat.allowFafo')).toBe(true)
    service.reset('chat.allowFafo')
    expect(service.get('chat.allowFafo')).toBe(false)
    expect(service.getOverrideKeys()).not.toContain('chat.allowFafo')
  })

  it('switches mode atomically, keeping customizations by default', () => {
    const service = serviceWith({ 'experience.mode': 'lite', 'panels.enabled.git': true })
    const changed = vi.fn()
    service.on('changed', changed)
    service.switchMode('advanced', false)
    expect(service.getMode()).toBe('advanced')
    expect(service.get('panels.enabled.git')).toBe(true)
    expect(service.getOverrideKeys()).toContain('panels.enabled.git')
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('drops only mode-key overrides when a switch resets customizations', () => {
    const service = serviceWith({
      'experience.mode': 'advanced',
      'panels.enabled.git': true,
      'startup.reopenLastProject': false
    })
    service.switchMode('lite', true)
    expect(service.get('panels.enabled.git')).toBe(false)
    expect(service.get('startup.reopenLastProject')).toBe(false)
    expect(service.getOverrideKeys()).not.toContain('panels.enabled.git')
  })

  it('refuses an unknown mode', () => {
    const service = serviceWith({ 'experience.mode': 'lite' })
    expect(() => service.switchMode('unset', false)).toThrow()
    expect(service.getMode()).toBe('lite')
  })

  it('adds no layer while the mode is unset', () => {
    const service = serviceWith({})
    expect(service.getMode()).toBe('unset')
    expect(service.get('panels.enabled.git')).toBe(true)
  })
})
