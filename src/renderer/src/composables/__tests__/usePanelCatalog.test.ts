import { describe, expect, it, vi } from 'vitest'
import type { ShortcutAction } from '@shared/shortcuts'
import type { WidgetManifest } from '@shared/widgets'
import {
  buildMovableEntries,
  buildPanelCatalog,
  EDITOR_ORDER,
  panelSurfaceWidgets,
  type MovablePanel,
  type PanelCatalogInput
} from '../usePanelCatalog'

function input(overrides: Partial<PanelCatalogInput> = {}): PanelCatalogInput {
  return {
    groupId: 'g-here',
    groupOf: () => undefined,
    timers: [],
    widgets: [],
    resolveShortcut: () => '',
    spawners: { instance: vi.fn(), panel: vi.fn(), timer: vi.fn(), widget: vi.fn() },
    ...overrides
  }
}

describe('buildPanelCatalog', () => {
  it('categorizes by multiInstance and excludes internal kinds', () => {
    const catalog = buildPanelCatalog(input())
    const kindOf = (id: string): string | undefined => catalog.find((e) => e.id === id)?.kind

    expect(kindOf('terminal')).toBe('editor')
    expect(kindOf('chat')).toBe('editor')
    expect(kindOf('explorer')).toBe('panel')
    expect(kindOf('kanban')).toBe('panel')
    expect(kindOf('widget')).toBeUndefined()
  })

  it('lists each multi-instance kind once, as an editor (no duplicate singleton entry)', () => {
    const catalog = buildPanelCatalog(input())
    for (const id of EDITOR_ORDER) {
      expect(catalog.filter((e) => e.id === id)).toHaveLength(1)
    }
  })

  it('orders Editors by EDITOR_ORDER with "New <Title>" labels, then Panels, then Widgets', () => {
    const catalog = buildPanelCatalog(
      input({ widgets: [{ id: 'todo', title: 'Todo', icon: 'i-lucide-list' }] })
    )
    const editors = catalog.filter((e) => e.kind === 'editor')
    expect(editors.map((e) => e.id)).toEqual([...EDITOR_ORDER])
    expect(editors.map((e) => e.label)).toEqual([
      'New Chat',
      'New Terminal',
      'New Editor',
      'New Wiki',
      'New Artifact',
      'New Media',
      'New Inspector'
    ])

    const kinds = catalog.map((e) => e.kind)
    expect(kinds.lastIndexOf('editor')).toBeLessThan(kinds.indexOf('panel'))
    expect(kinds.lastIndexOf('panel')).toBeLessThan(kinds.indexOf('widget'))
  })

  it('numbers the first nine entries 1–9 across group boundaries', () => {
    const catalog = buildPanelCatalog(input())
    expect(catalog.slice(0, 9).map((e) => e.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(catalog.slice(9).every((e) => e.number === undefined)).toBe(true)
    // Numbering crosses from Editors into Panels.
    expect(catalog[EDITOR_ORDER.length - 1].kind).toBe('editor')
    expect(catalog[EDITOR_ORDER.length].kind).toBe('panel')
  })

  it('keeps ids and numbers stable when a singleton opens or closes', () => {
    const closed = buildPanelCatalog(input())
    const opened = buildPanelCatalog(
      input({ groupOf: (id) => (id === 'explorer' || id === 'git' ? 'g-other' : undefined) })
    )
    const shape = (c: typeof closed): Array<[string, number | undefined]> =>
      c.map((e) => [e.id, e.number])
    expect(shape(opened)).toEqual(shape(closed))
  })

  it('appends enabled timers after the built-in panels', () => {
    const catalog = buildPanelCatalog(input({ timers: [{ id: 'water', name: 'Hydrate' }] }))
    const panels = catalog.filter((e) => e.kind === 'panel')
    const last = panels[panels.length - 1]
    expect(last).toMatchObject({ id: 'timer-water', label: 'Hydrate', icon: 'i-lucide-timer' })
    expect(panels.slice(0, -1).every((e) => !e.id.startsWith('timer-'))).toBe(true)
  })

  it('resolves openState for this group, another group, and closed', () => {
    const groups: Record<string, string> = {
      git: 'g-here',
      explorer: 'g-other',
      'timer-water': 'g-here',
      'widget:todo': 'g-other'
    }
    const catalog = buildPanelCatalog(
      input({
        groupOf: (id) => groups[id],
        timers: [{ id: 'water', name: 'Hydrate' }],
        widgets: [{ id: 'todo', title: 'Todo', icon: 'i-lucide-list' }]
      })
    )
    const state = (id: string): string | undefined => catalog.find((e) => e.id === id)?.openState

    expect(state('git')).toBe('here')
    expect(state('explorer')).toBe('open')
    expect(state('kanban')).toBe('closed')
    expect(state('timer-water')).toBe('here')
    expect(state('widget:todo')).toBe('open')
    // Editors always spawn a new instance, regardless of what's docked.
    expect(state('terminal')).toBe('closed')
  })

  it('resolves trailing shortcuts and omits unbound ones', () => {
    const bindings: Partial<Record<ShortcutAction, string>> = {
      'terminal.newPanel': 'ctrl_k ctrl_t',
      'git.toggle': 'ctrl_shift_g',
      'fileExplorer.toggle': ''
    }
    const catalog = buildPanelCatalog(input({ resolveShortcut: (a) => bindings[a] ?? '' }))
    const shortcut = (id: string): string | undefined => catalog.find((e) => e.id === id)?.shortcut

    expect(shortcut('terminal')).toBe('ctrl_k ctrl_t')
    expect(shortcut('git')).toBe('ctrl_shift_g')
    expect(shortcut('explorer')).toBeUndefined()
    expect(shortcut('editor')).toBeUndefined()
  })

  it('carries PanelMeta keywords for search', () => {
    const catalog = buildPanelCatalog(input())
    expect(catalog.find((e) => e.id === 'terminal')?.keywords).toContain('shell')
    expect(catalog.find((e) => e.id === 'git')?.keywords).toContain('scm')
  })

  it('routes spawn() to the matching spawner', () => {
    const spawners = { instance: vi.fn(), panel: vi.fn(), timer: vi.fn(), widget: vi.fn() }
    const catalog = buildPanelCatalog(
      input({
        spawners,
        timers: [{ id: 'water', name: 'Hydrate' }],
        widgets: [{ id: 'todo', title: 'Todo', icon: 'i-lucide-list' }]
      })
    )
    const spawn = (id: string): void => catalog.find((e) => e.id === id)?.spawn()

    spawn('terminal')
    spawn('git')
    spawn('timer-water')
    spawn('widget:todo')

    expect(spawners.instance).toHaveBeenCalledWith('terminal')
    expect(spawners.panel).toHaveBeenCalledWith('git')
    expect(spawners.timer).toHaveBeenCalledWith('water', 'Hydrate')
    expect(spawners.widget).toHaveBeenCalledWith('todo', 'Todo')
  })
})

describe('panelSurfaceWidgets', () => {
  it('excludes widgets whose manifest has no panel surface', () => {
    const manifest = (m: Partial<WidgetManifest>): { manifest: WidgetManifest } => ({
      manifest: { id: 'x', name: 'X', icon: 'i-lucide-box', ...m } as WidgetManifest
    })
    const result = panelSurfaceWidgets([
      manifest({ id: 'gadget-only', surfaces: ['gadget'] }),
      manifest({ id: 'todo', name: 'Todo', surfaces: ['panel'] }),
      manifest({
        id: 'notes',
        name: 'Notes',
        panel: { title: 'Scratch' } as WidgetManifest['panel']
      })
    ])
    expect(result.map((w) => [w.id, w.title])).toEqual([
      ['todo', 'Todo'],
      ['notes', 'Scratch']
    ])
  })
})

describe('buildMovableEntries', () => {
  function docked(id: string, overrides: Partial<MovablePanel> = {}): MovablePanel {
    return {
      id,
      title: id,
      groupId: 'g-other',
      source: 'with x',
      movable: true,
      poppedOut: false,
      ...overrides
    }
  }
  const ids = (panels: MovablePanel[], mru: string[] = []): string[] =>
    buildMovableEntries({ groupId: 'g-here', panels, mru, move: vi.fn() }).map((e) => e.id)

  it('lists multi-instance panels docked in other groups', () => {
    expect(ids([docked('terminal'), docked('editor-2'), docked('chat:c1')])).toEqual([
      'terminal',
      'editor-2',
      'chat:c1'
    ])
  })

  it('excludes panels in this group, non-movable, and popped out', () => {
    expect(
      ids([
        docked('terminal', { groupId: 'g-here' }),
        docked('chat:zone', { movable: false }),
        docked('editor-3', { poppedOut: true }),
        docked('wiki-1')
      ])
    ).toEqual(['wiki-1'])
  })

  it('excludes singletons, widgets and timers (their Open rows already cover them)', () => {
    expect(
      ids([docked('explorer'), docked('widget:todo'), docked('timer-abc'), docked('media-1')])
    ).toEqual(['media-1'])
  })

  it('sorts most-recently-active first, unseen panels last in dock order', () => {
    expect(
      ids(
        [docked('terminal'), docked('editor-1'), docked('wiki-1'), docked('chat:c1')],
        ['wiki-1', 'explorer', 'terminal']
      )
    ).toEqual(['wiki-1', 'terminal', 'editor-1', 'chat:c1'])
  })

  it('carries the live title, kind icon and source; selecting moves that panel', () => {
    const move = vi.fn()
    const [entry] = buildMovableEntries({
      groupId: 'g-here',
      panels: [docked('editor-2', { title: 'auth.ts', source: 'Left edge' })],
      mru: [],
      move
    })
    expect(entry).toMatchObject({ label: 'auth.ts', source: 'Left edge' })
    expect(entry.icon).toMatch(/^i-/)
    entry.spawn()
    expect(move).toHaveBeenCalledWith('editor-2')
  })
})
