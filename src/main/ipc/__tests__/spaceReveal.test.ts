// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from 'vitest'

// spaces:reveal opens a registered space's own folder in the file manager. It
// goes by id, so only a folder the registry knows can be revealed.

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  data: new Map<string, unknown>(),
  revealed: [] as string[],
  existing: new Set<string>()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn),
    on: () => {}
  },
  shell: { showItemInFolder: (path: string) => h.revealed.push(path) }
}))
vi.mock('fs', () => ({ existsSync: (path: string) => h.existing.has(path) }))
vi.mock('../../store', () => ({
  store: {
    get: (key: string) => h.data.get(key),
    set: (key: string, value: unknown) => h.data.set(key, value)
  }
}))
vi.mock('../../services/windowBroadcast', () => ({ broadcast: () => {} }))
vi.mock('../../window/WindowManager', () => ({ getMainWindow: () => null }))

import { registerSpaceHandlers } from '../spaceHandlers'

function invoke(channel: string, ...args: unknown[]): unknown {
  const fn = h.handlers.get(channel)
  if (!fn) throw new Error(`no handler for ${channel}`)
  return fn({}, ...args)
}

describe('spaces:reveal', () => {
  let id: string

  beforeAll(() => {
    registerSpaceHandlers()
    const entry = invoke('spaces:upsert', {
      kind: 'project',
      name: 'oscine',
      location: { type: 'local', path: '/projects/oscine' }
    }) as { id: string }
    id = entry.id
  })

  it("reveals a registered space's folder", () => {
    h.existing.add('/projects/oscine')
    invoke('spaces:reveal', id)
    expect(h.revealed).toEqual(['/projects/oscine'])
  })

  it('refuses an unknown id', () => {
    expect(() => invoke('spaces:reveal', 'nope')).toThrow('No space with id "nope".')
  })

  it('says so when the folder is gone', () => {
    h.existing.clear()
    expect(() => invoke('spaces:reveal', id)).toThrow('/projects/oscine no longer exists.')
  })
})
