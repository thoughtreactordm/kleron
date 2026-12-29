import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useAppStore } from '../app'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { pickDispatchAgent, useHubDispatch } from '@renderer/composables/useHubDispatch'
import type { AgentConfig } from '@renderer/types'
import type { HubDispatchReply, HubDispatchRequest } from '@shared/spaces'

// Main wakes a space and asks the window to start a dispatched chat in it. The window adopts the
// space without showing it, creates the chat in that space's db marked as from the Hub, answers
// with its id, and sends the prompt from the space's own folder.

const A = { path: '/projects/a', name: 'a' }
const ID_A = `space:${A.path}`
const ID_B = 'space:/projects/b'

function request(extra: Partial<HubDispatchRequest> = {}): HubDispatchRequest {
  return {
    requestId: 'req-1',
    spaceId: ID_B,
    space: { kind: 'project', path: '/projects/b', name: 'b', pmRoot: '/projects/b' },
    cwd: '/projects/b',
    origin: { kind: 'hub', conversationId: 'hub-conv' },
    prompt: 'Fix the flaky test\nIt fails on CI.',
    worktree: false,
    ...extra
  }
}

describe('Hub dispatch in the window', () => {
  let h: ApiMock
  let dispatch: (request: HubDispatchRequest) => void
  let replies: Mock

  beforeEach(async () => {
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    h = setupHarness()
    ;(h.api.settingsGetAll as Mock).mockResolvedValue({ 'experience.mode': 'advanced' })
    await useSettingsStore().hydrate()
    replies = vi.fn()
    Object.assign(h.api, {
      onHubDispatch: vi.fn((cb: (request: HubDispatchRequest) => void) => {
        dispatch = cb
        return () => {}
      }),
      // useHubDispatch also listens for squad jobs; these tests drive onHubDispatch.
      onHubJobDispatch: vi.fn(() => () => {}),
      hubDispatchReply: replies
    })
    await useAppStore().openProject(A)
    useHubDispatch()
  })

  afterEach(() => vi.unstubAllGlobals())

  async function reply(): Promise<HubDispatchReply> {
    await vi.waitFor(() => expect(replies).toHaveBeenCalled())
    return replies.mock.calls[0][0] as HubDispatchReply
  }

  it('starts the chat in a space that stays hidden, and answers with its id', async () => {
    dispatch(request())
    const answer = await reply()
    expect(answer).toMatchObject({ requestId: 'req-1', ok: true, worktree: false })
    const chatId = (answer as { chatId: string }).chatId

    const app = useAppStore()
    const chat = useChatStore()
    // Woken in the background: live here, never shown.
    expect(app.liveSpaceIds).toEqual([ID_A, ID_B])
    expect(shownSpaceId.value).toBe(ID_A)
    expect(h.api.spaceShow).not.toHaveBeenCalledWith(ID_B)

    // Created in B's db, marked as from the Hub, pinned to B's folder.
    expect(h.api.chatCreateConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        id: chatId,
        title: 'Fix the flaky test',
        cwd: '/projects/b',
        origin: { kind: 'hub', conversationId: 'hub-conv' }
      }),
      { spaceId: ID_B }
    )
    expect(chat.spaceOfConversation(chatId)).toBe(ID_B)

    // The turn runs from B's folder, on the live branch.
    await vi.waitFor(() => expect(h.api.claudeStreamSendUser).toHaveBeenCalled())
    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: chatId, cwd: '/projects/b' })
    )
    expect(h.api.claudeStreamSendUser).toHaveBeenCalledWith(
      chatId,
      'Fix the flaky test\nIt fails on CI.',
      undefined,
      chat.getMessagesFor(chatId)[0].id
    )
  })

  it("runs a squad job in main's prepared worktree, unattended, without changing the default mode", async () => {
    const wt = {
      id: 'pip-fix-the-flaky-test',
      branch: 'pip/fix-the-flaky-test',
      path: '/projects/b/.claude/worktrees/pip-fix-the-flaky-test'
    }
    dispatch(
      request({
        origin: { kind: 'squad-job', familiar: 'pip', jobId: 'job-1' },
        title: 'Pip: Fix the flaky test',
        permissionMode: 'auto',
        worktree: wt
      })
    )
    const answer = await reply()
    expect(answer).toMatchObject({ ok: true, worktree: true, brand: 'claude' })
    const chatId = (answer as { chatId: string }).chatId
    const chat = useChatStore()

    expect(h.api.chatCreateConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Pip: Fix the flaky test',
        titleManuallySet: true,
        origin: { kind: 'squad-job', familiar: 'pip', jobId: 'job-1' }
      }),
      { spaceId: ID_B }
    )
    expect(chat.permissionModeFor(chatId)).toBe('auto')
    expect(useSettingsStore().get('chat.permissionMode')).not.toBe('auto')

    // The turn runs in the worktree main cut, not a fresh one of its own.
    await vi.waitFor(() => expect(h.api.claudeStreamStart).toHaveBeenCalled())
    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: chatId, cwd: wt.path })
    )
    expect(h.api.worktreeCreate).not.toHaveBeenCalled()
  })

  it('refuses a model nobody here runs, naming the ones that do', async () => {
    dispatch(request({ agent: 'claude', model: 'no-such-model' }))
    const answer = await reply()
    expect(answer.ok).toBe(false)
    expect((answer as { error: string }).error).toContain('No claude model "no-such-model"')
    expect(h.api.chatCreateConversation).not.toHaveBeenCalled()
    expect(useAppStore().liveSpaceIds).toEqual([ID_A])
  })
})

describe('pickDispatchAgent', () => {
  const agent = (id: string, brand: AgentConfig['brand'], model?: string): AgentConfig =>
    ({ id, label: id, brand, model }) as AgentConfig
  const agents = [
    agent('claude-sonnet', 'claude', 'sonnet'),
    agent('claude-opus', 'claude', 'opus'),
    agent('codex-5', 'openai', 'gpt-5.3-codex')
  ]
  const forBrand = (brand: string): AgentConfig | null =>
    agents.find((a) => a.brand === brand) ?? null

  it('leaves the default to the space when nothing is named', () => {
    expect(pickDispatchAgent(agents, {}, forBrand)).toEqual({ agent: null })
  })

  it("takes a brand's own default", () => {
    expect(pickDispatchAgent(agents, { agent: 'openai' }, forBrand)).toEqual({
      agent: agents[2]
    })
  })

  it('matches a model by its id or model alias, in or without a brand', () => {
    expect(pickDispatchAgent(agents, { agent: 'claude', model: 'opus' }, forBrand)).toEqual({
      agent: agents[1]
    })
    expect(pickDispatchAgent(agents, { model: 'gpt-5.3-codex' }, forBrand)).toEqual({
      agent: agents[2]
    })
    expect(pickDispatchAgent(agents, { model: 'Claude-Sonnet' }, forBrand)).toEqual({
      agent: agents[0]
    })
  })

  it('names the brands, or the models, when nothing matches', () => {
    expect(pickDispatchAgent(agents, { agent: 'kiro' }, forBrand)).toEqual({
      error: 'No runnable agent of brand "kiro". The brands here are: claude, openai.'
    })
    expect(pickDispatchAgent(agents, { agent: 'claude', model: 'haiku' }, forBrand)).toEqual({
      error: 'No claude model "haiku" is available. Pass one of: sonnet, opus.'
    })
  })
})
