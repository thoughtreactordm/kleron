import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { VueWrapper } from '@vue/test-utils'
import type { DockviewApi, SerializedDockview } from 'dockview-core'
import { panelKind } from '@shared/panelId'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
// eslint-disable-next-line no-restricted-imports -- sets the mode without a full mode flip
import { dockviewApi, runDockRebuild, useLayoutStore, workspaceMode } from '@renderer/stores/layout'
import { useTerminalStore } from '@renderer/stores/terminal'
import PanelHost from '../PanelHost.vue'

// The real Dockview, because which events it fires while it rebuilds is what is under test.
const stubs = vi.hoisted(() => ({ body: { render: () => null } }))
vi.mock('../../panels/ChatPanel.vue', () => ({ default: stubs.body }))
vi.mock('../panelBody', () => ({
  AgentsPanel: stubs.body,
  FileExplorerPanel: stubs.body,
  GitPanel: stubs.body
}))
vi.mock('../panelLoaders', () => ({ cachedAsyncPanel: () => stubs.body }))

const terminalKill = vi.fn()

let wrapper: VueWrapper | null = null
let api: DockviewApi
let withoutTerminal: SerializedDockview

function add(id: string): void {
  // eslint-disable-next-line no-restricted-syntax -- seeds an exact grid to remove panels from
  api.addPanel({ id, component: `${panelKind(id)}Panel`, tabComponent: 'panelTab' })
}

beforeEach(async () => {
  terminalKill.mockClear()
  stubWindowApi({
    chatListConversationSummaries: async () => [],
    chatListGroups: async () => [],
    onTerminalExit: () => () => undefined,
    terminalListShells: async () => [],
    terminalKill
  })
  workspaceMode.value = 'editor'
  const pinia = createPinia()
  setActivePinia(pinia)
  vi.spyOn(useLayoutStore(), 'attachGrid').mockImplementation((_grid, gridApi) => {
    api = gridApi
    dockviewApi.value = gridApi
  })
  wrapper = mountInApp(PanelHost, { pinia, props: { spaceId: 'space-a' } }).wrapper
  await settle()
  runDockRebuild(() => {
    add('explorer')
    withoutTerminal = api.toJSON()
    add('terminal-2')
  })
  const terminals = useTerminalStore()
  const tab = terminals.openTab({ cwd: '/p', groupId: 'terminal-2', pending: true })
  terminals.allTabs.find((t) => t.id === tab)!.status = 'running'
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  dockviewApi.value = null
  workspaceMode.value = 'chat'
  document.body.innerHTML = ''
})

describe('PanelHost: an extra terminal', () => {
  it.each(['clear', 'fromJSON'])('keeps its shells through a rebuild (%s)', async (how) => {
    runDockRebuild(() => (how === 'clear' ? api.clear() : api.fromJSON(withoutTerminal)))
    await settle()
    expect(api.getPanel('terminal-2')).toBeUndefined()
    const terminals = useTerminalStore()
    expect(terminalKill).not.toHaveBeenCalled()
    expect(terminals.getGroup('terminal-2')).toBeDefined()
    // A new tab must open where it can be seen.
    expect(terminals.activeGroupId).toBeNull()
  })

  it('gets no new tabs while put away, also after another terminal closes', async () => {
    const terminals = useTerminalStore()
    runDockRebuild(() => api.fromJSON(withoutTerminal))
    add('terminal-3')
    terminals.openTab({ cwd: '/p', groupId: 'terminal-3', pending: true })
    api.removePanel(api.getPanel('terminal-3')!)
    await settle()
    terminals.openTab({ cwd: '/p', pending: true })
    expect(terminals.activeGroupId).toBe('terminal')
  })

  it('ends its shells when its panel is closed', async () => {
    api.removePanel(api.getPanel('terminal-2')!)
    await settle()
    expect(terminalKill).toHaveBeenCalledOnce()
    expect(useTerminalStore().getGroup('terminal-2')).toBeUndefined()
  })
})

describe('PanelHost: a panel drag', () => {
  it('does not start for a panel that cannot move', async () => {
    workspaceMode.value = 'chat'
    add('chat')
    const tab = [...document.querySelectorAll<HTMLElement>('.dv-tab')].at(-1)!
    const dataTransfer = Object.assign(new DataTransfer(), { setDragImage: vi.fn() })
    tab.dispatchEvent(
      Object.assign(new Event('dragstart', { bubbles: true, cancelable: true }), { dataTransfer })
    )
    expect(useLayoutStore().isPanelDragging).toBe(false)
  })

  it('lasts until dragend, not the pointercancel that follows dragstart', async () => {
    const layout = useLayoutStore()
    const tab = document.querySelector<HTMLElement>('.dv-tab')!
    const dataTransfer = Object.assign(new DataTransfer(), { setDragImage: vi.fn() })
    const drag = (type: string): Event =>
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer })
    tab.dispatchEvent(drag('dragstart'))
    expect(layout.isPanelDragging).toBe(true)
    tab.dispatchEvent(new Event('pointercancel', { bubbles: true }))
    await new Promise((r) => setTimeout(r, 60))
    expect(layout.isPanelDragging).toBe(true)

    tab.dispatchEvent(drag('dragend'))
    await new Promise((r) => setTimeout(r, 60))
    expect(layout.isPanelDragging).toBe(false)
  })
})
