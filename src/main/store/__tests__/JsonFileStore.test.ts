import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JsonFileStore } from '../JsonFileStore'
import { appStoreFields, defaults } from '../schema'

let dir: string
let file: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-store-'))
  file = path.join(dir, 'kleron-config.json')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

const open = (): JsonFileStore<typeof defaults> => new JsonFileStore(file, defaults, appStoreFields)

describe('JsonFileStore', () => {
  it('serves defaults when no file exists, without writing one', () => {
    const store = open()
    expect(store.get('recentProjects')).toEqual([])
    expect(store.get('activeProject')).toBeNull()
    expect(fs.existsSync(file)).toBe(false)
  })

  it('loads an electron-store file unchanged, flat dotted keys included', () => {
    const legacy = {
      recentProjects: [{ path: '/p', name: 'p', lastOpened: '2026-01-01T00:00:00.000Z' }],
      activeProject: '/p',
      workspaces: {
        '/p': { name: 'W', folders: [{ path: '/p', name: 'p' }], activeFolderPath: null }
      },
      'chat.lastConversationId': 'abc',
      'worktrees.records': { '/p': [] },
      wellbeing_stats: { n: 1 }
    }
    fs.writeFileSync(file, JSON.stringify(legacy, null, '\t'))
    const store = open()
    expect(store.get('activeProject')).toBe('/p')
    expect(store.get('workspaces')).toEqual(legacy.workspaces)
    expect(store.get('chat.lastConversationId')).toBe('abc')
    expect(store.get('wellbeing_stats')).toEqual({ n: 1 })
    expect(store.get('proseRecent')).toEqual({})
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('round-trips workspaces and activeProject through a reopen', () => {
    const a = open()
    a.set('activeProject', '/x')
    a.set('workspaces', { '/x': { name: 'X', folders: [], activeFolderPath: null } })
    const raw = fs.readFileSync(file, 'utf-8')
    expect(raw).toContain('\n\t"activeProject"')
    const b = open()
    expect(b.get('activeProject')).toBe('/x')
    expect(b.get('workspaces')['/x'].name).toBe('X')
    expect(fs.readdirSync(dir)).toEqual(['kleron-config.json'])
  })

  it('returns copies, so mutating a result does not touch stored state', () => {
    const store = open()
    store.set('workspaces', { '/x': { name: 'X', folders: [], activeFolderPath: null } })
    const map = store.get('workspaces')
    map['/x'].name = 'mutated'
    expect(store.get('workspaces')['/x'].name).toBe('X')
  })

  it('rejects an invalid value for a known key and leaves the file alone', () => {
    const store = open()
    store.set('activeProject', '/x')
    expect(() => store.set('activeProject', 42 as never)).toThrow(/activeProject/)
    expect(open().get('activeProject')).toBe('/x')
  })

  it('replaces an invalid known key with its default on load', () => {
    fs.writeFileSync(file, JSON.stringify({ recentProjects: 'nope', activeProject: '/ok' }))
    const store = open()
    expect(store.get('recentProjects')).toEqual([])
    expect(store.get('activeProject')).toBe('/ok')
  })

  it('moves an unparseable file aside instead of crashing', () => {
    fs.writeFileSync(file, '{ not json')
    const store = open()
    expect(store.get('recentProjects')).toEqual([])
    expect(fs.readdirSync(dir).some((f) => f.startsWith('kleron-config.json.corrupt-'))).toBe(true)
  })

  it('deletes keys and treats set(undefined) as delete', () => {
    const store = open()
    store.set('gitInitDeclined', ['/a'])
    expect(store.has('gitInitDeclined')).toBe(true)
    store.set('gitInitDeclined', undefined)
    expect(store.has('gitInitDeclined')).toBe(false)
    expect(open().has('gitInitDeclined')).toBe(false)
  })
})
