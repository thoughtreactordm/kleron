import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { VueWrapper } from '@vue/test-utils'
import KanbanChecksBanner from '@renderer/components/panels/kanban/KanbanChecksBanner.vue'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const sendOrQueueMock = vi.fn(async () => {})
vi.mock('@renderer/composables/useChatSend', () => ({
  useChatSend: () => ({ sendOrQueue: sendOrQueueMock })
}))

const GODOT_ROOT = '/proj/godot-game'

describe('KanbanChecksBanner', () => {
  let wrapper: VueWrapper | undefined

  beforeEach(() => {
    sendOrQueueMock.mockClear()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    document.body.innerHTML = ''
  })

  function seedMissingChecks(
    pinia: ReturnType<typeof createPinia>,
    opts: { dismissed?: string[]; suggestChecks?: boolean } = {}
  ): void {
    setActivePinia(pinia)
    const app = useAppStore()
    app.currentProject = { path: GODOT_ROOT, name: 'godot-game' } as never
    const settings = useSettingsStore()
    settings.set('kanban.suggestChecks', opts.suggestChecks ?? true)
    settings.set('kanban.checksSuggestionDismissed', opts.dismissed ?? [])
    const kanban = useKanbanStore()
    kanban.snapshot = {
      board: { version: 1, columns: [] },
      cards: [],
      checks: { status: 'missing' }
    }
  }

  it('offers Generate with agent on non-web projects where auto-detect returns null, and supports dismiss', async () => {
    const kanbanDismissChecksSuggestion = vi.fn(async () => {})
    stubWindowApi({
      kanbanGetChecksSuggestion: vi.fn(async () => null),
      kanbanDismissChecksSuggestion
    })

    const pinia = createPinia()
    seedMissingChecks(pinia)
    const layout = useLayoutStore()
    const openConvSpy = vi.spyOn(layout, 'openConversationPanel').mockResolvedValue('chat')
    const chat = useChatStore()
    const createConvSpy = vi.spyOn(chat, 'createConversation').mockResolvedValue('conv-godot-1')
    vi.spyOn(chat, 'agentConfigFor').mockReturnValue({
      id: 'claude-sonnet',
      label: 'Claude',
      icon: '',
      brand: 'claude'
    } as never)

    ;({ wrapper } = mountInApp(KanbanChecksBanner, { pinia }))
    await settle(6)

    expect(document.body.textContent).toContain('Set up checks')
    expect(document.body.textContent).toContain('No standard checks were auto-detected')

    const buttons = [...document.querySelectorAll('button')]
    expect(buttons.some((b) => b.textContent?.trim() === 'Set up checks')).toBe(false)
    const generateBtn = buttons.find((b) => b.textContent?.includes('Generate with agent'))
    const dismissBtn = buttons.find((b) => b.textContent?.includes('Not now'))
    expect(generateBtn).toBeTruthy()
    expect(dismissBtn).toBeTruthy()

    generateBtn!.click()
    await settle(4)
    expect(createConvSpy).toHaveBeenCalledWith('Set up checks', { cwd: GODOT_ROOT })
    expect(openConvSpy).toHaveBeenCalledWith('conv-godot-1')
    expect(sendOrQueueMock).toHaveBeenCalledWith(
      'conv-godot-1',
      expect.objectContaining({
        agentPrompt: expect.stringContaining('kleron_help({ topic: "checks" })')
      })
    )

    dismissBtn!.click()
    await settle(4)
    expect(kanbanDismissChecksSuggestion).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).not.toContain('No standard checks were auto-detected')
  })

  it('stays hidden when the project was previously dismissed', async () => {
    stubWindowApi({
      kanbanGetChecksSuggestion: vi.fn(async () => null)
    })

    const pinia = createPinia()
    seedMissingChecks(pinia, { dismissed: [GODOT_ROOT] })
    ;({ wrapper } = mountInApp(KanbanChecksBanner, { pinia }))
    await settle(6)

    expect(document.body.textContent).not.toContain('Set up checks')
  })

  it('offers Set up checks preview and Generate with agent when auto-detect succeeds', async () => {
    const suggestion = {
      file: {
        version: 1,
        checks: [{ name: 'typecheck', command: 'npm run typecheck', parser: 'lines' as const }]
      },
      text: '{\n  "version": 1,\n  "checks": []\n}\n'
    }
    const kanbanSetUpChecks = vi.fn(async () => ({
      board: { version: 1, columns: [] },
      cards: [],
      checks: { status: 'ok', checks: [] }
    }))
    stubWindowApi({
      kanbanGetChecksSuggestion: vi.fn(async () => suggestion),
      kanbanSetUpChecks
    })

    const pinia = createPinia()
    seedMissingChecks(pinia)
    ;({ wrapper } = mountInApp(KanbanChecksBanner, { pinia }))
    await settle(6)

    const buttons = [...document.querySelectorAll('button')]
    const setupBtn = buttons.find((b) => b.textContent?.trim() === 'Set up checks')
    const generateBtn = buttons.find((b) => b.textContent?.includes('Generate with agent'))
    expect(setupBtn).toBeTruthy()
    expect(generateBtn).toBeTruthy()

    setupBtn!.click()
    await settle(4)
    const writeBtn = [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Write checks.json')
    )
    expect(writeBtn).toBeTruthy()
    writeBtn!.click()
    await settle(4)
    expect(kanbanSetUpChecks).toHaveBeenCalledTimes(1)
  })
})
