import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DockviewApi } from 'dockview-core'
import { setupHarness } from '@renderer/stores/__tests__/_harness'
import { useAppStore } from '@renderer/stores/app'
import { dockviewApi } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { useKanbanCommands } from '../useKanbanCommands'

const actions = new Map<string, () => void>()
vi.mock('../../useCommandRegistry', () => ({
  useCommandRegistry: () => ({
    registerAction: (id: string, fn: () => void) => actions.set(id, fn)
  })
}))
vi.mock('@renderer/components/panels/kanban/KanbanWorkstreamPickerModal.vue', () => ({
  default: {}
}))
vi.mock('../../useKickoff', () => ({ useKickoff: () => ({}) }))
vi.mock('../../useChecksSetup', () => ({ useChecksSetup: () => ({}) }))
vi.mock('../../useKanbanCardActions', () => ({ useKanbanCardActions: () => ({}) }))
vi.mock('../../useKanbanCardMoves', () => ({ useKanbanCardMoves: () => ({}) }))

beforeEach(() => {
  setupHarness()
  vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
  vi.stubGlobal('useOverlay', () => ({ create: vi.fn() }))
  useAppStore().currentProject = { name: 'repo', path: '/repo' } as never
  useKanbanCommands()
})
afterEach(() => {
  dockviewApi.value = null
  vi.unstubAllGlobals()
})

it.each(['kanban:open-board', 'kanban:open-scope-deck', 'kanban:import-ticket'])(
  '%s expands a collapsed rail that holds the board',
  (id) => {
    useSettingsStore()._data['trackers.enabled'] = true
    const expand = vi.fn()
    const setActive = vi.fn()
    const panel = {
      id: 'kanban',
      group: { api: { location: { type: 'edge', position: 'left' } } },
      api: { setActive },
      focus: setActive
    }
    dockviewApi.value = {
      panels: [panel],
      getPanel: (panelId: string) => (panelId === 'kanban' ? panel : undefined),
      getEdgeGroup: () => ({ isCollapsed: () => true, expand })
    } as unknown as DockviewApi

    actions.get(id)!()

    expect(expand).toHaveBeenCalledTimes(1)
    expect(setActive).toHaveBeenCalledTimes(1)
  }
)
