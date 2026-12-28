import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi, type Mock } from 'vitest'
import { effectScope } from 'vue'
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
import type { PreviewSession } from '@shared/preview/preview'
import { usePreviewSessionsStore } from '../previewSessions'
import { useWorktreesStore } from '../worktrees'
import { answerUnsavedGate, unsavedGate } from '@renderer/composables/useUnsavedEditorsGate'
import {
  countBoard,
  orderStrip,
  peekBoard,
  spaceStatus,
  useSpacesStrip,
  type StripSpace
} from '@renderer/composables/useSpacesStrip'
import { spacesPaletteCommands } from '@shared/spacesMenu'
import { useNeedsYou } from '@renderer/composables/useNeedsYou'
import { useSquadStatusStore } from '../squadStatus'
import type { SquadAskView } from '@shared/familiar/squadThread'
import type { KanbanBoardSnapshot, KanbanCard } from '@shared/kanban'
import type { SpaceEntry } from '@shared/spaces'

// Every live space keeps its renderer state. Two spaces open side by side through the real app
// store: switching from A to B and back keeps A's terminals running with output, chat focus and
// editor tabs, and A's background output and chat stream land in A's state while B is shown.

// The strip's registry mirror is module-level and wires once, in whichever
// test mounts the strip first; later tests refresh it through this callback.
let spacesChanged: () => void = () => {}
const onSpacesChanged = vi.fn((cb: () => void) => {
  spacesChanged = cb
  return () => {}
})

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

  it("keeps A's worktrees out of B's list when git lists them after the switch", async () => {
    const worktrees = useWorktreesStore()
    const live = (root: string, id: string): unknown => ({
      id,
      branch: id,
      path: `${root}/.claude/worktrees/${id}`
    })
    let listA!: (live: unknown[]) => void
    ;(h.api.worktreeList as Mock).mockImplementation((folder: string) =>
      folder === A.path
        ? new Promise((resolve) => (listA = resolve))
        : Promise.resolve([live(B.path, 'wt-b')])
    )

    const openingA = app.openProject(A)
    await vi.waitFor(() => expect(h.api.worktreeList).toHaveBeenCalled())
    await app.openProject(B)
    listA([live(A.path, 'wt-a')])
    await openingA
    expect(worktrees.worktrees.map((w) => w.id)).toEqual(['wt-b'])

    await app.openProject(A)
    expect(worktrees.worktrees.map((w) => w.id)).toEqual(['wt-a'])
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

  it('closing a space drops the permission cards of its chats only', async () => {
    await aThenB()
    for (const conv of ['conv-a', 'conv-b']) {
      chat.ingestPermissionRequest(streamTerminal(conv), {
        requestId: `perm-${conv}`,
        toolName: 'Bash',
        toolInput: { command: 'ls' }
      })
    }
    expect([...chat.conversationsNeedingInput].sort()).toEqual(['conv-a', 'conv-b'])

    await app.closeSpace(ID_A)
    expect(chat.conversationsNeedingInput).toEqual(['conv-b'])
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

  // A hidden space's prompt lights its tile dot, the logo's cycle, the strip order and the Spaces
  // menu's Needs you list until it is answered. The visible space's own prompts light none of
  // them.
  it("a prompt in a hidden space lights its tile, the logo and the strip until it's answered", async () => {
    const P = { path: '/projects/p', name: 'p' }
    const Q = { path: '/projects/q', name: 'q' }
    const ID_P = `space:${P.path}`
    const ID_Q = `space:${Q.path}`
    const entry = (s: typeof P, lastOpened: string): SpaceEntry => ({
      id: `space:${s.path}`,
      kind: 'project',
      name: s.name,
      location: { type: 'local', path: s.path },
      pinned: false,
      lastOpened
    })
    Object.assign(h.api, {
      spacesFamiliarsSkip: vi.fn(async () => null),
      // Q was opened first, so with nothing pending it sorts ahead of P.
      spacesList: vi.fn(async () => [
        entry(P, '2026-11-14T03:00:00Z'),
        entry(Q, '2026-11-14T02:00:00Z')
      ]),
      onSpacesChanged,
      projectSpaceIcon: vi.fn(async () => null),
      gitStatus: vi.fn(async () => ({ ok: false, failure: { kind: 'no-active-repo' } })),
      claudeStreamRespondToPermission: vi.fn(async () => ({}))
    })
    ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) =>
      scope === 'hub' || !visible ? [] : [summary(`conv-${visible.split('/').pop()}`)]
    )
    await app.openProject(P)
    atHub.value = false
    await app.openProject(Q)

    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const strip = scope.run(() => useSpacesStrip())!
    await vi.waitFor(() => expect(strip.spaces.value).toHaveLength(2))
    const tile = (id: string): StripSpace => strip.spaces.value.find((s) => s.id === id)!
    const order = (): string[] => orderStrip(strip.spaces.value).others.map((s) => s.id)
    expect(tile(ID_P).live).toBe(true)
    expect(order()).toEqual([ID_Q, ID_P])
    expect(strip.attentionElsewhere.value).toBe(false)

    const ask = (conv: string, requestId: string): void =>
      chat.ingestPermissionRequest(streamTerminal(conv), {
        requestId,
        toolName: 'Bash',
        toolInput: { command: 'rm -rf build' }
      })

    // Q is on screen: its own prompt lights nothing.
    ask('conv-q', 'perm-q')
    expect(tile(ID_Q).attention).toHaveLength(1)
    expect(strip.attentionElsewhere.value).toBe(false)
    expect(strip.menu.value.count).toBe(0)
    await chat.respondToPermission('conv-q', { requestId: 'perm-q', behavior: 'allow' })

    ask('conv-p', 'perm-p')
    expect(spaceStatus(tile(ID_P))).toBe('needs-you')
    expect(tile(ID_P).attention.map((a) => a.kind)).toEqual(['permission'])
    expect(strip.attentionElsewhere.value).toBe(true)
    expect(strip.attentionCount.value).toBe(1)
    expect(order()).toEqual([ID_P, ID_Q])
    expect(strip.menu.value.count).toBe(1)
    const needsYou = strip.menu.value.sections.find((s) => s.label === 'Needs you')
    expect(needsYou?.items.map((i) => i.label)).toEqual(['p'])

    // Seen isn't resolved: showing P and coming back leaves it lit.
    await app.openProject(P)
    await app.openProject(Q)
    expect(strip.attentionElsewhere.value).toBe(true)

    // The Hub's list carries every live space's prompt: a permission with Allow and Deny inline.
    // Allowing it from there clears it.
    const hubList = scope.run(() => useNeedsYou())!
    expect(hubList.value.map((i) => [i.spaceId, i.id, i.actions])).toEqual([
      [ID_P, 'perm-p', ['allow', 'deny']]
    ])
    expect(await chat.decidePermission('conv-p', 'perm-p', true)).toBe('delivered')
    expect(hubList.value).toEqual([])
    expect(spaceStatus(tile(ID_P))).not.toBe('needs-you')
    expect(strip.attentionElsewhere.value).toBe(false)
    expect(strip.attentionCount.value).toBe(0)
    expect(order()).toEqual([ID_Q, ID_P])
    expect(strip.menu.value.count).toBe(0)

    // A squad ask lights its job's space, and the Hub lists it. One whose job is gone is listed
    // but lights no tile.
    const squadAsk = (id: string, spaceId: string | null): SquadAskView => ({
      id,
      ask: { kind: 'stuck', jobId: `job-${id}`, note: 'tests fail' },
      familiar: { id: 'pip', name: 'Pip', avatar: { species: 'cat', color: 'violet' } },
      spaceId,
      label: 'Stuck: tests fail',
      job: null,
      options: [],
      createdAt: 1
    })
    ;(h.api.squadAsks as Mock).mockResolvedValue([squadAsk('sq-p', ID_P), squadAsk('sq-x', null)])
    await useSquadStatusStore().refresh()
    expect(tile(ID_P).attention.map((a) => a.kind)).toEqual(['squad'])
    expect(strip.attentionCount.value).toBe(1)
    expect(hubList.value.map((i) => [i.kind, i.id, i.spaceId])).toEqual([
      ['squad', 'sq-p', ID_P],
      ['squad', 'sq-x', '']
    ])
    ;(h.api.squadAsks as Mock).mockResolvedValue([])
    await useSquadStatusStore().refresh()
    expect(strip.attentionCount.value).toBe(0)

    // A question needs its thread: listed, with no inline answers.
    chat.ingestPermissionRequest(streamTerminal('conv-p'), {
      requestId: 'ask-p',
      toolName: 'AskUserQuestion',
      toolInput: { questions: [{ question: 'Which branch?', options: [] }] }
    })
    expect(hubList.value.map((i) => [i.kind, i.label, i.actions])).toEqual([
      ['ask_user', 'Which branch?', []]
    ])
  })

  // Suspend and Close end a space; a busy one asks first. Each test opens spaces no earlier test
  // closed: earlier tests' stores stay registered on the module-level lifecycle, and a stale one
  // that saw a space close skews the next open of that id.
  describe('Suspend and Close', () => {
    let n = 0
    let X: { path: string; name: string }
    let Y: { path: string; name: string }
    let ID_X: string

    beforeEach(() => {
      n++
      X = { path: `/projects/x${n}`, name: `x${n}` }
      Y = { path: `/projects/y${n}`, name: `y${n}` }
      ID_X = `space:${X.path}`
      ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) =>
        scope === 'hub' || !visible ? [] : [summary(`conv-${visible.split('/').pop()}`)]
      )
    })

    async function xThenY(dirty = false): Promise<string> {
      await app.openProject(X)
      atHub.value = false
      const tab = terminal.openTab({ cwd: X.path })
      const file = code.openFile(`${X.path}/main.ts`, 'x', 'typescript')
      if (dirty) {
        code.markDirty(file, 'edited')
        code.registerSaveFn(file, async () => code.markSaved(file, 'edited'))
      }
      await app.openProject(Y)
      return tab
    }

    function runTurnInX(): string {
      const conv = `conv-${X.name}`
      chat.startAgentMessage(streamTerminal(conv), 'Claude')
      expect(chat.isStreamingFor(conv)).toBe(true)
      return conv
    }

    const devServer = (id: string, root: string, port: number): PreviewSession =>
      ({
        id,
        kind: 'dev-server',
        projectRoot: root,
        devServerPtyId: `pty-${id}`,
        url: `http://localhost:${port}/`,
        staticUrl: null,
        status: 'ready'
      }) as PreviewSession

    it('suspending an idle space with nothing unsaved ends it without asking', async () => {
      await xThenY()
      await app.suspendSpace(ID_X)
      expect(unsavedGate.open).toBe(false)
      expect(h.api.spaceSuspend).toHaveBeenCalledWith(ID_X)
      expect(h.api.spaceClose).not.toHaveBeenCalled()
      expect(app.liveSpaceIds).toEqual([`space:${Y.path}`])
    })

    it('suspending a space with a running turn and a dev server asks first; Cancel keeps it', async () => {
      const tab = await xThenY()
      const conv = runTurnInX()
      usePreviewSessionsStore().sessions = [
        devServer('p1', X.path, 5173),
        // Y's dev server isn't X's to stop.
        devServer('p2', Y.path, 5174)
      ]

      const cancelled = app.suspendSpace(ID_X)
      await vi.waitFor(() => expect(unsavedGate.open).toBe(true))
      expect(unsavedGate.ending).toEqual({ how: 'suspend', name: X.name })
      expect(unsavedGate.running).toEqual({
        turns: [conv],
        devServers: [`localhost:5173 · ${X.name}`]
      })
      expect(unsavedGate.files).toEqual([])
      answerUnsavedGate('cancel')
      await cancelled
      expect(h.api.spaceSuspend).not.toHaveBeenCalled()
      expect(app.liveSpaceIds).toHaveLength(2)

      // Confirming ends it: main stops its sessions and servers, its terminals die here.
      const confirmed = app.suspendSpace(ID_X)
      await vi.waitFor(() => expect(unsavedGate.open).toBe(true))
      answerUnsavedGate('discard')
      await confirmed
      expect(unsavedGate.open).toBe(false)
      expect(h.api.spaceSuspend).toHaveBeenCalledWith(ID_X)
      expect(h.api.terminalKill).toHaveBeenCalledWith({ id: tab })
      expect(chat.runningTurnsIn(ID_X)).toEqual([])
      expect(app.liveSpaceIds).toEqual([`space:${Y.path}`])
    })

    it('lists unsaved files in the same prompt, and Save all saves them before ending', async () => {
      await xThenY(true)
      const conv = runTurnInX()

      const closing = app.closeSpace(ID_X)
      await vi.waitFor(() => expect(unsavedGate.open).toBe(true))
      expect(unsavedGate.ending).toEqual({ how: 'close', name: X.name })
      expect(unsavedGate.files).toEqual(['main.ts'])
      expect(unsavedGate.running.turns).toEqual([conv])
      answerUnsavedGate('save')
      await closing
      expect(h.api.spaceClose).toHaveBeenCalledWith(ID_X)
      expect(code.dirtyTabsIn('all')).toEqual([])
      expect(app.liveSpaceIds).toEqual([`space:${Y.path}`])
    })

    it('closing a suspended space that is no longer live just unparks it', async () => {
      await xThenY()
      await app.closeSpace('space:/projects/parked')
      expect(unsavedGate.open).toBe(false)
      expect(h.api.spaceClose).toHaveBeenCalledWith('space:/projects/parked')
      expect(app.liveSpaceIds).toHaveLength(2)
      // Suspending a space that isn't live does nothing.
      await app.suspendSpace('space:/projects/parked')
      expect(h.api.spaceSuspend).not.toHaveBeenCalled()
    })
  })

  // Several live spaces each get a live tile with real peek data, and Back to last space toggles
  // between the two most recently shown. Fresh ids per test, as in Suspend and Close.
  describe('Peek and Back to last space', () => {
    let n = 0
    let P: { path: string; name: string }
    let Q: { path: string; name: string }
    let R: { path: string; name: string }
    const id = (s: { path: string }): string => `space:${s.path}`

    beforeEach(() => {
      n++
      P = { path: `/projects/p17-${n}`, name: `p${n}` }
      Q = { path: `/projects/q17-${n}`, name: `q${n}` }
      R = { path: `/projects/r17-${n}`, name: `r${n}` }
      const entry = (s: typeof P, lastOpened: string): SpaceEntry => ({
        id: id(s),
        kind: 'project',
        name: s.name,
        location: { type: 'local', path: s.path },
        pinned: false,
        lastOpened
      })
      Object.assign(h.api, {
        spacesFamiliarsSkip: vi.fn(async () => null),
        spacesList: vi.fn(async () => [
          entry(R, '2026-11-14T03:00:00Z'),
          entry(Q, '2026-11-14T02:00:00Z'),
          entry(P, '2026-11-14T01:00:00Z')
        ]),
        onSpacesChanged,
        projectSpaceIcon: vi.fn(async () => null),
        gitStatus: vi.fn(async () => ({ ok: false, failure: { kind: 'no-active-repo' } }))
      })
      spacesChanged()
      ;(h.api.chatListConversationSummaries as Mock).mockImplementation(async (scope?: string) =>
        scope === 'hub' || !visible ? [] : [summary(`conv-${visible.split('/').pop()}`)]
      )
    })

    async function threeLive(): Promise<ReturnType<typeof useSpacesStrip>> {
      await app.openProject(P)
      atHub.value = false
      await app.openProject(Q)
      await app.openProject(R)
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      const strip = scope.run(() => useSpacesStrip())!
      await vi.waitFor(() => expect(strip.spaces.value).toHaveLength(3))
      return strip
    }

    it('shows a live tile per live space, with a hidden one running in its peek', async () => {
      const strip = await threeLive()
      const tile = (s: typeof P): StripSpace => strip.spaces.value.find((t) => t.id === id(s))!
      expect(strip.spaces.value.every((t) => t.live)).toBe(true)
      expect(strip.spaces.value.map(spaceStatus)).toEqual(['idle', 'idle', 'idle'])

      // A turn in hidden P: its chat and step show, and its dot is running.
      const conv = `conv-${P.path.split('/').pop()}`
      const term = streamTerminal(conv)
      chat.startAgentMessage(term, 'Claude')
      // The harness's summaries are titled with their ids.
      expect(tile(P).agents).toEqual([{ name: conv, step: 'Working', conversationId: conv }])
      h.emitParserEvent(streamEvent('agent:thinking', term, { content: 'hmm' }))
      await flushFrame()
      expect(tile(P).agents.map((a) => a.step)).toEqual(['Thinking'])
      h.emitParserEvent(
        streamEvent('agent:shell-cmd', term, { toolName: 'Bash', message: 'npm test' })
      )
      await flushFrame()
      expect(tile(P).agents.map((a) => a.step)).toEqual(['npm test'])
      expect(spaceStatus(tile(P))).toBe('running')
      expect(spaceStatus(tile(Q))).toBe('idle')

      // Spaces menu: Open lists every quiet live space, the current one checked.
      const open = strip.menu.value.sections.find((s) => s.label === 'Open')
      expect(open?.items.map((i) => [i.label, i.kind])).toEqual([
        [P.name, 'running'],
        [Q.name, 'idle'],
        [R.name, 'current']
      ])
    })

    it('Back to last space toggles between the two most recently shown spaces', async () => {
      const strip = await threeLive()
      expect(strip.backTargetId.value).toBe(id(Q))
      const first = strip.menu.value.sections[0].items
      expect(first.map((i) => [i.label, i.action])).toEqual([
        ['Go to Hub', 'spaces:hub'],
        [`Back to ${Q.name}`, 'spaces:back'],
        [expect.stringMatching(/Spaces Strip$/), 'spaces:toggle-strip']
      ])
      expect(first[1].shortcut).toBe('ctrl_alt_k')
      expect(spacesPaletteCommands(strip.menu.value).map((c) => c.id)).toContain('spaces:back')

      // Showing Q (what Back does) makes R the way back, and back again.
      await app.openProject(Q)
      expect(strip.backTargetId.value).toBe(id(R))
      await app.openProject(R)
      expect(strip.backTargetId.value).toBe(id(Q))

      // From the Hub it is the space behind the Hub.
      atHub.value = true
      expect(strip.backTargetId.value).toBe(id(R))
      expect(strip.menu.value.sections[0].items[0]).toMatchObject({
        label: `Back to ${R.name}`,
        action: 'spaces:back'
      })
      atHub.value = false

      // A closed space drops out of the order.
      await app.closeSpace(id(Q))
      expect(strip.backTargetId.value).toBe(id(P))
    })

    it('with one live space, Back from the space goes to the Hub', async () => {
      await app.openProject(P)
      atHub.value = false
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      const strip = scope.run(() => useSpacesStrip())!
      await vi.waitFor(() => expect(strip.spaces.value).toHaveLength(3))
      expect(strip.currentId.value).toBe(id(P))
      expect(strip.backTargetId.value).toBeNull()
      expect(strip.menu.value.sections[0].items.map((i) => i.kind)).toEqual(['hub', 'strip'])
      // The Hub switch animates on window timers, which this harness's window lacks.
      Object.assign(window, { setTimeout, clearTimeout })
      strip.backToLast()
      expect(atHub.value).toBe(true)
      expect(strip.backTargetId.value).toBe(id(P))
    })

    it("reads a peeked space's board counts and keeps them current", async () => {
      const strip = await threeLive()
      const card = (status: string): KanbanCard => ({ status }) as KanbanCard
      let cards = [card('todo'), card('todo'), card('in-progress'), card('done')]
      let changed: (tag?: { spaceIds: string[] }) => void = () => {}
      Object.assign(h.api, {
        kanbanGetBoard: vi.fn(
          async () =>
            ({
              board: { version: 1, columns: [] },
              cards,
              checks: { status: 'missing' }
            }) as KanbanBoardSnapshot
        ),
        onKanbanChanged: vi.fn((cb: typeof changed) => {
          changed = cb
          return () => {}
        })
      })
      const tile = (): StripSpace => strip.spaces.value.find((t) => t.id === id(P))!
      expect(tile().board).toBeNull()

      peekBoard(id(P))
      await vi.waitFor(() => expect(tile().board).toEqual({ todo: 2, doing: 1, review: 0 }))
      expect(h.api.kanbanGetBoard).toHaveBeenCalledWith(P.path)

      cards = [card('in-review')]
      changed({ spaceIds: [id(P)] })
      await vi.waitFor(() => expect(tile().board).toEqual({ todo: 0, doing: 0, review: 1 }))
      expect(countBoard(null)).toBeNull()
    })
  })
})
