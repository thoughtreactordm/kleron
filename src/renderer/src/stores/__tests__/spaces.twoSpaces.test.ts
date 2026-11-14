import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { flushFrame, setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useAppStore } from '../app'
import { useChatStore } from '../chat'
import { useCodeStore } from '../code'
import { useTerminalStore } from '../terminal'
import { useSettingsStore } from '../settings'
import { atHub } from '@renderer/composables/hubState'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'
import type { ConversationSummary } from '@shared/chatDb'

// WS35-11 (spec-hub H2, H21): every live space keeps its renderer state. Two
// spaces open side by side through the real app store; switching from A to B
// and back keeps A's terminals running with their output, A's chat focus and
// A's editor tabs, and A's background terminal output and chat stream land in
// A's state while B is shown.

const A = { path: '/projects/a', name: 'a' }
const B = { path: '/projects/b', name: 'b' }
const ID_A = `space:${A.path}`
const ID_B = `space:${B.path}`

const summary = (id: string): ConversationSummary =>
  ({ id, title: id, pinned: false, updatedAt: 1, messageCount: 0 }) as ConversationSummary

describe('two live spaces side by side', () => {
  let h: ApiMock
  let app: ReturnType<typeof useAppStore>
  let chat: ReturnType<typeof useChatStore>
  let code: ReturnType<typeof useCodeStore>
  let terminal: ReturnType<typeof useTerminalStore>
  let visible: string | null

  beforeEach(async () => {
    h = setupHarness()
    visible = null
    // An open project makes the editor persist its recents.
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k)
    })
    // Past onboarding: an experience mode is picked, so opens go through.
    ;(h.api.settingsGetAll as Mock).mockResolvedValue({ 'experience.mode': 'advanced' })
    await useSettingsStore().hydrate()
    // Main answers for the visible space: each space's chat.db lists its own.
    ;(h.api.spaceShow as Mock).mockImplementation(async (id: string) => {
      visible = id
      return { ok: true }
    })
    ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) =>
      scope === 'hub' ? [] : [summary(visible === ID_A ? 'conv-a' : 'conv-b')]
    )
    app = useAppStore()
    chat = useChatStore()
    code = useCodeStore()
    terminal = useTerminalStore()
    initStdoutParser()
  })

  afterEach(() => {
    destroyStdoutParser()
    vi.unstubAllGlobals()
  })

  /** Open A, give it a terminal, a focused chat and an editor tab, then open B. */
  async function aThenB(): Promise<string> {
    await app.openProject(A)
    atHub.value = false
    const tabA = terminal.openTab({ cwd: A.path })
    chat.setCurrentConversation('conv-a')
    code.openFile('/projects/a/main.ts', 'a', 'typescript')
    await app.openProject(B)
    return tabA
  }

  it('keeps both spaces live and shows the one opened last', async () => {
    await aThenB()
    expect(app.liveSpaceIds).toEqual([ID_A, ID_B])
    expect(shownSpaceId.value).toBe(ID_B)
    expect(app.currentProject).toEqual(B)
    expect(app.projectFor(ID_A)).toEqual(A)
    // A switch is a show in main, never a close.
    expect(h.api.spaceClose).not.toHaveBeenCalled()
  })

  it("switching away and back keeps A's terminal running, with its output", async () => {
    const tabA = await aThenB()
    expect(terminal.allTabs).toEqual([])
    expect(h.api.terminalKill).not.toHaveBeenCalled()

    // A's shell keeps printing while B is shown.
    h.emitTerminalData({ id: tabA, data: 'built in 3s\r\n' })
    terminal._flushOutput()
    expect(terminal.tabsFor(ID_A)[0].outputBuffer).toBe('built in 3s\r\n')

    await app.openProject(A)
    expect(terminal.allTabs.map((t) => t.id)).toEqual([tabA])
    expect(terminal.allTabs[0].status).toBe('running')
    expect(terminal.allTabs[0].outputBuffer).toBe('built in 3s\r\n')
  })

  it("switching away and back keeps A's chat focus and editor tabs", async () => {
    await aThenB()
    expect(chat.spaceConversationId).toBeNull()
    expect(chat.spaceConversationIdFor(ID_A)).toBe('conv-a')
    expect(code.tabs).toEqual([])
    chat.setCurrentConversation('conv-b')

    await app.openProject(A)
    expect(chat.spaceConversationId).toBe('conv-a')
    expect(chat.conversations.map((c) => c.id)).toEqual(['conv-a'])
    expect(code.tabs.map((t) => t.filepath)).toEqual(['/projects/a/main.ts'])

    await app.openProject(B)
    expect(chat.spaceConversationId).toBe('conv-b')
  })

  it("A's chat stream lands in A's conversation while B is shown", async () => {
    await aThenB()
    const term = streamTerminal('conv-a')
    const msgId = chat.startAgentMessage(term, 'Claude')
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'still working' }))
    await flushFrame()

    const msg = chat.getMessagesFor('conv-a').find((m) => m.id === msgId)!
    expect((msg.parts![0] as { text: string }).text).toBe('still working')
    expect(chat.isStreamingFor('conv-a')).toBe(true)
    // The shown space's focus is untouched by the background turn.
    expect(chat.spaceConversationId).toBeNull()
    expect(chat.getSessionStatus('conv-b')).not.toBe('streaming')
  })

  it("closing A ends only A: its terminals die and its state goes, B's stays", async () => {
    const tabA = await aThenB()
    const tabB = terminal.openTab({ cwd: B.path })

    await app.closeSpace(ID_A)
    expect(h.api.spaceClose).toHaveBeenCalledWith(ID_A)
    expect(h.api.terminalKill).toHaveBeenCalledWith({ id: tabA })
    expect(h.api.terminalKill).not.toHaveBeenCalledWith({ id: tabB })
    expect(terminal.tabsFor(ID_A)).toEqual([])
    expect(chat.spaceConversationIdFor(ID_A)).toBeNull()
    expect(app.liveSpaceIds).toEqual([ID_B])
    expect(shownSpaceId.value).toBe(ID_B)
    expect(terminal.allTabs.map((t) => t.id)).toEqual([tabB])
  })

  it('closing the shown space lands in the Hub with nothing shown', async () => {
    await aThenB()
    await app.closeProject()
    expect(shownSpaceId.value).toBeNull()
    expect(app.currentProject).toBeNull()
    expect(app.liveSpaceIds).toEqual([ID_A])
    // A is still live: showing it brings its terminal back.
    await app.openProject(A)
    expect(terminal.allTabs).toHaveLength(1)
  })
})
