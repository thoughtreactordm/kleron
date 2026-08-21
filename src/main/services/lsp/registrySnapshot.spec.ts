import { describe, expect, it } from 'vitest'
import type { LspRegistrySnapshot, LspServerStatus } from '@shared/lsp'
import type { LanguageServerConfig } from './serverRegistry'
import type { UserServerError } from './userServers'
import { buildRegistrySnapshot, type RegistrySnapshotInput } from './registrySnapshot'

function config(overrides: Partial<LanguageServerConfig> = {}): LanguageServerConfig {
  return {
    id: 'typescript',
    source: 'builtin',
    command: '/usr/bin/node',
    args: [],
    languageIds: ['typescript'],
    rootMarkers: ['.git'],
    ...overrides
  }
}

function status(overrides: Partial<LspServerStatus> = {}): LspServerStatus {
  return {
    serverId: 'typescript',
    root: '/repo',
    languageIds: ['typescript'],
    state: 'running',
    restarts: 0,
    ...overrides
  }
}

function snapshot(overrides: Partial<RegistrySnapshotInput> = {}): LspRegistrySnapshot {
  return buildRegistrySnapshot({
    registry: [config()],
    disabledIds: [],
    statuses: [],
    configErrors: [],
    globalConfigPath: '/home/u/.config/kleron/lsp.json',
    projectConfigPath: '/repo/.kleron/lsp.json',
    ...overrides
  })
}

describe('buildRegistrySnapshot', () => {
  it('maps each registry source to the UI source badge', () => {
    const { entries } = snapshot({
      registry: [
        config({ id: 'typescript', source: 'builtin' }),
        config({ id: 'gopls', source: 'catalog' }),
        config({ id: 'g', source: 'user', configScope: 'global' }),
        config({ id: 'p', source: 'user', configScope: 'project' })
      ]
    })
    expect(entries.map((e) => e.source)).toEqual(['builtin', 'catalog', 'global', 'project'])
  })

  it('reports running when a live session for the id is running', () => {
    const { entries } = snapshot({ statuses: [status({ state: 'running' })] })
    expect(entries[0].status).toBe('running')
  })

  it('reports starting while a session is coming up but none is running', () => {
    const { entries } = snapshot({ statuses: [status({ state: 'starting' })] })
    expect(entries[0].status).toBe('starting')
  })

  it('reports starting for a tcp peer that is waiting to reconnect', () => {
    // A `waiting` session is trying to reach its peer; the table shows a spinner,
    // not a settled idle it would read as "nothing to do".
    const { entries } = snapshot({ statuses: [status({ state: 'waiting' })] })
    expect(entries[0].status).toBe('starting')
  })

  it('is idle when installed and enabled but no session exists', () => {
    const { entries } = snapshot()
    expect(entries[0].status).toBe('idle')
  })

  it('is not-installed when the binary is missing, even without a session', () => {
    const { entries } = snapshot({
      registry: [config({ unavailableReason: 'gopls not found', installHint: 'go install …' })]
    })
    expect(entries[0].status).toBe('not-installed')
    expect(entries[0].resolved).toBe(false)
    expect(entries[0].installHint).toBe('go install …')
  })

  it('is disabled, and outranks any running session, when the id is switched off', () => {
    const { entries } = snapshot({
      disabledIds: ['typescript'],
      statuses: [status({ state: 'running' })]
    })
    expect(entries[0].status).toBe('disabled')
    expect(entries[0].disabled).toBe(true)
  })

  it('marks user servers editable and others not', () => {
    const { entries } = snapshot({
      registry: [config({ source: 'builtin' }), config({ id: 'u', source: 'user' })]
    })
    expect(entries[0].editable).toBe(false)
    expect(entries[1].editable).toBe(true)
  })

  it('carries config errors through with scope and strips the console prefix', () => {
    const errors: UserServerError[] = [
      {
        index: -1,
        scope: 'project',
        path: '/repo/.kleron/lsp.json',
        message: '[project] failed to parse /repo/.kleron/lsp.json: Unexpected token'
      }
    ]
    const { errors: out } = snapshot({ configErrors: errors })
    expect(out).toEqual([
      {
        scope: 'project',
        path: '/repo/.kleron/lsp.json',
        message: 'failed to parse /repo/.kleron/lsp.json: Unexpected token'
      }
    ])
  })

  it('shows a tcp entry’s address in place of the command it does not have', () => {
    const { entries } = snapshot({
      registry: [
        config({
          id: 'godot',
          command: '',
          transport: { kind: 'tcp', host: '127.0.0.1', port: 6005 }
        })
      ]
    })
    expect(entries[0].address).toBe('127.0.0.1:6005')
    // Nothing to resolve means nothing missing — the row is not an error row.
    expect(entries[0].resolved).toBe(true)
  })

  it('defaults a tcp entry’s host when the config omits one', () => {
    const { entries } = snapshot({
      registry: [config({ id: 'x', command: '', transport: { kind: 'tcp', port: 9999 } })]
    })
    expect(entries[0].address).toBe('127.0.0.1:9999')
  })

  it('leaves address off a stdio entry', () => {
    expect(snapshot().entries[0].address).toBeUndefined()
  })

  it('carries notes through for the row that has them', () => {
    const { entries } = snapshot({
      registry: [config({ notes: 'Override in lsp.json if you changed its port.' })]
    })
    expect(entries[0].notes).toBe('Override in lsp.json if you changed its port.')
    expect(snapshot().entries[0].notes).toBeUndefined()
  })

  it('reads a waiting tcp peer as starting, not as a fault', () => {
    const { entries } = snapshot({
      registry: [config({ id: 'godot', command: '' })],
      statuses: [status({ serverId: 'godot', state: 'waiting' })]
    })
    expect(entries[0].status).toBe('starting')
  })

  it('passes the config paths through', () => {
    const snap = snapshot()
    expect(snap.globalConfigPath).toBe('/home/u/.config/kleron/lsp.json')
    expect(snap.projectConfigPath).toBe('/repo/.kleron/lsp.json')
  })
})
