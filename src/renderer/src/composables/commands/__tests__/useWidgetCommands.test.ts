// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { openSpace, setupHarness } from '@renderer/stores/__tests__/_harness'
import { useWidgetStore } from '@renderer/stores/widgets'
import { useChatStore } from '@renderer/stores/chat'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { commandPanelId, WIDGET_COMMAND_PREFIX } from '@shared/commands'
import { widgetOrigin, type WidgetManifest } from '@shared/widgets'

const registeredCommands = new Map<
  string,
  { id: string; label: string; category: string; icon?: string; action: () => void }
>()

vi.mock('../../useCommandRegistry', () => ({
  useCommandRegistry: () => ({
    commands: ref([]),
    registerAction: vi.fn(),
    registerCommand: (
      seed: { id: string; label: string; category: string; icon?: string },
      action: () => void
    ) => {
      registeredCommands.set(seed.id, { ...seed, action })
    },
    unregisterCommand: (id: string) => {
      registeredCommands.delete(id)
    },
    refreshShortcuts: vi.fn()
  })
}))

import { useWidgetCommands } from '../useWidgetCommands'

function makeV3Manifest(id: string, overrides: Partial<WidgetManifest> = {}): WidgetManifest {
  return {
    apiVersion: 3,
    id,
    name: 'Quota Meter',
    author: 'kleron',
    type: 'rich',
    icon: 'i-lucide-gauge',
    surfaces: ['gadget', 'panel'],
    panel: { title: 'Quota Meter' },
    trigger: {},
    commands: [
      { id: 'refresh-quota', title: 'Refresh Quota', icon: 'i-lucide-refresh-cw' },
      { id: 'open-summary', title: 'Open Summary' }
    ],
    permissions: { 'usage.read': true, 'chat.draft': true },
    ...overrides
  }
}

describe('useWidgetCommands — v3 manifest palette commands (WS55-2)', () => {
  beforeEach(() => {
    registeredCommands.clear()
    vi.clearAllMocks()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    setupHarness()
  })

  afterEach(() => {
    const store = useWidgetStore()
    for (const id of Object.keys(store.widgets)) store.unregister(id)
    document.body.innerHTML = ''
  })

  it('registers manifest commands as "<Widget Name>: <title>" with icon fallback', async () => {
    const store = useWidgetStore()
    useWidgetCommands()

    store.registerExternal(makeV3Manifest('quota'))
    await nextTick()

    const refreshId = `${WIDGET_COMMAND_PREFIX}quota:refresh-quota`
    const summaryId = `${WIDGET_COMMAND_PREFIX}quota:open-summary`

    expect(registeredCommands.get(refreshId)).toMatchObject({
      id: refreshId,
      label: 'Quota Meter: Refresh Quota',
      category: 'General',
      icon: 'i-lucide-refresh-cw'
    })
    expect(registeredCommands.get(summaryId)).toMatchObject({
      id: summaryId,
      label: 'Quota Meter: Open Summary',
      category: 'General',
      icon: 'i-lucide-gauge'
    })
    expect(commandPanelId(refreshId)).toBe('widget')
  })

  it('dispatches host:command on invoke (and queues until widget:ready)', async () => {
    const store = useWidgetStore()
    const openWidgetPanelSpy = vi
      .spyOn(useLayoutStore(), 'openWidgetPanel')
      .mockReturnValue('widget:quota')
    useWidgetCommands()

    store.registerExternal(makeV3Manifest('quota'))
    await nextTick()

    const iframe = document.querySelector('iframe[title="Quota Meter widget"]') as HTMLIFrameElement
    expect(iframe).toBeTruthy()
    const postMessage = vi.fn()
    Object.defineProperty(iframe, 'contentWindow', {
      value: { postMessage },
      configurable: true
    })

    // Invoke before widget:ready — opens panel and queues command.
    const cmdId = `${WIDGET_COMMAND_PREFIX}quota:refresh-quota`
    registeredCommands.get(cmdId)!.action()
    expect(openWidgetPanelSpy).toHaveBeenCalledWith('quota')
    expect(postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'host:command' }),
      expect.anything()
    )

    // Widget signals ready: queued command flushes to the widget's origin.
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: widgetOrigin('quota'),
        source: iframe.contentWindow,
        data: { type: 'widget:ready', widgetId: 'quota' }
      })
    )
    expect(postMessage).toHaveBeenCalledWith(
      { type: 'host:command', widgetId: 'quota', command: 'refresh-quota', id: 'refresh-quota' },
      widgetOrigin('quota')
    )

    // Subsequent invoke dispatches immediately.
    postMessage.mockClear()
    const summaryId = `${WIDGET_COMMAND_PREFIX}quota:open-summary`
    registeredCommands.get(summaryId)!.action()
    expect(postMessage).toHaveBeenCalledWith(
      { type: 'host:command', widgetId: 'quota', command: 'open-summary', id: 'open-summary' },
      widgetOrigin('quota')
    )
  })

  it('unregisters commands when widget is disabled, revoked, or unloaded', async () => {
    const store = useWidgetStore()
    useWidgetCommands()

    store.registerExternal(makeV3Manifest('quota'))
    await nextTick()
    const cmdId = `${WIDGET_COMMAND_PREFIX}quota:refresh-quota`
    expect(registeredCommands.has(cmdId)).toBe(true)

    // Disable
    store.toggleWidget('quota', false)
    await nextTick()
    expect(registeredCommands.has(cmdId)).toBe(false)

    // Re-enable
    store.toggleWidget('quota', true)
    await nextTick()
    expect(registeredCommands.has(cmdId)).toBe(true)

    // Revoked / pending re-approval
    store.widgets['quota'].approval = {
      state: 'changed',
      diff: { added: ['usage.read'], removed: [], unchanged: [] }
    }
    await nextTick()
    expect(registeredCommands.has(cmdId)).toBe(false)

    // Restore then unload
    store.widgets['quota'].approval = undefined
    await nextTick()
    expect(registeredCommands.has(cmdId)).toBe(true)

    store.unregister('quota')
    await nextTick()
    expect(registeredCommands.has(cmdId)).toBe(false)
  })
})

describe('useWidgetStore — chat.draft renderer handoff (WS55-2)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    setupHarness()
  })

  afterEach(() => {
    const store = useWidgetStore()
    for (const id of Object.keys(store.widgets)) store.unregister(id)
    document.body.innerHTML = ''
  })

  it('opens chat, prefills composer draft, pins context cards, and does not auto-send', async () => {
    openSpace()
    const openConvSpy = vi
      .spyOn(useLayoutStore(), 'openConversationPanel')
      .mockResolvedValue('chat:conv-draft')
    useWidgetCommands()
    const api = window.api as unknown as {
      widgetsCall: ReturnType<typeof vi.fn>
      sendMessage?: ReturnType<typeof vi.fn>
    }
    api.widgetsCall = vi.fn(async () => ({
      ok: true,
      data: {
        prompt: 'Analyze my Claude 5-hour quota spike',
        contextCards: [
          {
            title: 'Claude Usage',
            summary: '92% used',
            content: 'Session window is at 92%'
          }
        ],
        spaceId: null
      }
    }))

    const chat = useChatStore()
    chat.currentConversationId = 'conv-draft'

    const store = useWidgetStore()
    store.registerExternal(makeV3Manifest('quota'))
    await nextTick()

    const iframe = document.querySelector('iframe[title="Quota Meter widget"]') as HTMLIFrameElement
    const postMessage = vi.fn()
    Object.defineProperty(iframe, 'contentWindow', {
      value: { postMessage },
      configurable: true
    })

    window.dispatchEvent(
      new MessageEvent('message', {
        origin: widgetOrigin('quota'),
        source: iframe.contentWindow,
        data: {
          type: 'widget:call',
          widgetId: 'quota',
          requestId: 'quota:1',
          name: 'chat.draft',
          args: {
            prompt: 'Analyze my Claude 5-hour quota spike',
            contextCards: [
              {
                title: 'Claude Usage',
                summary: '92% used',
                content: 'Session window is at 92%'
              }
            ]
          }
        }
      })
    )

    // Allow async dispatch + afterCall + nextTick to settle.
    await vi.waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith(
        { type: 'widget:response', requestId: 'quota:1', ok: true },
        widgetOrigin('quota')
      )
    })

    expect(openConvSpy).toHaveBeenCalledWith('conv-draft', expect.anything())
    expect(chat.draftFor('conv-draft')).toBe('Analyze my Claude 5-hour quota spike')
    const pinned = useContextCardsStore().cardsFor('conv-draft')
    expect(pinned).toHaveLength(1)
    expect(pinned[0]).toMatchObject({
      type: 'widget-output',
      title: 'Claude Usage',
      summary: '92% used',
      content: 'Session window is at 92%',
      pinned: true
    })
    // Never auto-submits a turn.
    expect(chat.getMessagesFor('conv-draft')).toHaveLength(0)
  })

  it('registers Link/Unlink Dev Widget commands only while widgets.devMode is enabled (WS55-4)', async () => {
    const settings = useSettingsStore()
    settings.set('widgets.devMode', false)
    useWidgetCommands()
    await nextTick()

    expect(registeredCommands.has('widgets:link-dev')).toBe(false)
    expect(registeredCommands.has('widgets:unlink-dev')).toBe(false)

    settings.set('widgets.devMode', true)
    await nextTick()

    expect(registeredCommands.get('widgets:link-dev')).toMatchObject({
      id: 'widgets:link-dev',
      label: 'Widgets: Link Dev Widget…',
      category: 'General'
    })
    expect(registeredCommands.get('widgets:unlink-dev')).toMatchObject({
      id: 'widgets:unlink-dev',
      label: 'Widgets: Unlink Dev Widget…',
      category: 'General'
    })
    expect(commandPanelId('widgets:link-dev')).toBe('widget')
    expect(commandPanelId('widgets:unlink-dev')).toBe('widget')

    settings.set('widgets.devMode', false)
    await nextTick()

    expect(registeredCommands.has('widgets:link-dev')).toBe(false)
    expect(registeredCommands.has('widgets:unlink-dev')).toBe(false)
  })

  it('maps widgets:install to the widget panel kind (WS55-5)', () => {
    expect(commandPanelId('widgets:install')).toBe('widget')
  })

  it('maps widgets:restart-backend to the widget panel kind (WS55-6)', () => {
    expect(commandPanelId('widgets:restart-backend')).toBe('widget')
  })
})
