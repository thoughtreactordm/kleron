// @vitest-environment node
import type { Conversation } from '../../../shared/chatDb'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const dir = mkdtempSync(join(tmpdir(), 'kleron-mcp-chat-peek-'))
const broadcasted: string[] = []

vi.mock('electron', () => ({ app: { getPath: () => dir } }))
vi.mock('../../services/windowBroadcast', () => ({
  broadcast: (channel: string) => {
    broadcasted.push(channel)
  }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: () => undefined,
    getMode: () => 'advanced'
  }
}))

vi.mock('module', async (importOriginal) => {
  const actual = await importOriginal<typeof import('module')>()
  class BetterSqliteShim {
    private db: DatabaseSync
    constructor(file: string) {
      this.db = new DatabaseSync(file)
    }
    pragma(sql: string): void {
      this.db.exec(`PRAGMA ${sql}`)
    }
    exec(sql: string): void {
      this.db.exec(sql)
    }
    prepare(sql: string): ReturnType<DatabaseSync['prepare']> {
      return this.db.prepare(sql)
    }
    private depth = 0
    transaction(fn: () => void): () => void {
      return () => {
        const name = `sp${this.depth}`
        this.db.exec(this.depth ? `SAVEPOINT ${name}` : 'BEGIN')
        this.depth++
        try {
          fn()
          this.depth--
          this.db.exec(this.depth ? `RELEASE ${name}` : 'COMMIT')
        } catch (err) {
          this.depth--
          this.db.exec(this.depth ? `ROLLBACK TO ${name}; RELEASE ${name}` : 'ROLLBACK')
          throw err
        }
      }
    }
    close(): void {
      this.db.close()
    }
  }
  const createRequire = (from: string): NodeJS.Require => {
    const real = actual.createRequire(from)
    return Object.assign(
      (id: string) => (id === 'better-sqlite3' ? BetterSqliteShim : real(id)),
      real
    ) as NodeJS.Require
  }
  return { ...actual, default: { ...actual, createRequire }, createRequire }
})

import { STOP_MARKER_PREFIX } from '../../../shared/chatStopMarker'
import {
  closeAllChatDatabases,
  createConversation,
  createGroup,
  createMessage,
  getChatDatabase,
  getConversation,
  upsertAgentRun
} from '../../services/ChatDatabase'
import { SCRATCH_PROJECT_KEY } from '../../services/chatDbRouting'
import {
  KLERON_TOOLS,
  dispatchKleronTool,
  exposesKleronTool,
  isConversationPeekable,
  kleronToolGateInput,
  type KleronToolContext
} from '../index'
import { chatPeek, peekRelation, type PeekTurn } from '../chatPeek'

const SPACE_A = '/projects/ws65-space-a'
const SPACE_B = '/projects/ws65-space-b'

function makeCtx(overrides: Partial<KleronToolContext> = {}): {
  ctx: KleronToolContext
  requestDecision: ReturnType<typeof vi.fn>
} {
  const requestDecision = vi.fn(async () => ({
    requestId: 'req-1',
    behavior: 'deny' as const,
    message: 'read-only tool must never prompt'
  }))
  const ctx: KleronToolContext = {
    conversationId: 'conv-self',
    brand: 'claude',
    spaceRoot: SPACE_A,
    hub: false,
    emit: () => {},
    requestDecision,
    ...overrides
  }
  return { ctx, requestDecision }
}

function parseJson<T>(result: { content: string; isError?: boolean }): T {
  return JSON.parse(result.content) as T
}

describe('WS65-1: read-only kleron_chat_peek over related chats', () => {
  beforeEach(() => {
    broadcasted.length = 0
  })

  afterEach(() => {
    closeAllChatDatabases()
    rmSync(join(dir, 'chat'), { recursive: true, force: true })
  })

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('registers in KLERON_TOOLS and gates exposure on a group, a parent or a spin-off', () => {
    expect(KLERON_TOOLS).toContain(chatPeek)

    const group = createGroup(SPACE_A, { name: 'Backend' })
    createConversation(SPACE_A, { id: 'ungrouped', title: 'Solo' })
    createConversation(SPACE_A, { id: 'in-group', title: 'Group member', groupId: group.id })
    // Ungrouped parent that gets a spin-off, and the ungrouped spin-off itself.
    createConversation(SPACE_A, { id: 'parent', title: 'Parent' })
    createConversation(SPACE_A, {
      id: 'child',
      title: 'Spin-off',
      handoffFromId: 'parent',
      spinOffSource: {
        sourceConversationId: 'parent',
        sourceMessageId: 'm-1',
        elementKind: 'error',
        excerpt: 'TypeError: cannot read property'
      }
    })

    const gateFor = (
      conversationId: string
    ): { chatPeekable: boolean; gate: ReturnType<typeof kleronToolGateInput> } => {
      const chatPeekable = isConversationPeekable({
        conversationId,
        hub: false,
        root: SPACE_A
      })
      return {
        chatPeekable,
        gate: kleronToolGateInput({
          nativeInteractionTools: true,
          transport: 'stream-session',
          planFlow: 'native',
          taskSource: 'native-task-tools',
          hub: false,
          root: SPACE_A,
          conversationId,
          chatPeekable
        })
      }
    }

    // Ungrouped chat with no links: NOT exposed.
    const solo = gateFor('ungrouped')
    expect(solo.chatPeekable).toBe(false)
    expect(exposesKleronTool(chatPeek, solo.gate)).toBe(false)

    // Group member: exposed.
    const grouped = gateFor('in-group')
    expect(grouped.chatPeekable).toBe(true)
    expect(exposesKleronTool(chatPeek, grouped.gate)).toBe(true)

    // Ungrouped spin-off (has a parent): exposed.
    const child = gateFor('child')
    expect(child.chatPeekable).toBe(true)
    expect(exposesKleronTool(chatPeek, child.gate)).toBe(true)

    // Ungrouped parent that now has a spin-off: exposed.
    const parent = gateFor('parent')
    expect(parent.chatPeekable).toBe(true)
    expect(exposesKleronTool(chatPeek, parent.gate)).toBe(true)

    // Pre-mode (modeSelected: false): hidden even when related chats exist.
    expect(exposesKleronTool(chatPeek, { ...grouped.gate, modeSelected: false })).toBe(false)
  })

  it('lists group siblings, the parent and spin-offs with their relation, excluding self and unrelated chats', async () => {
    const group = createGroup(SPACE_A, { name: 'Backend' })
    const otherGroup = createGroup(SPACE_A, { name: 'Other' })

    // Ungrouped parent P that the caller A was spun off from.
    createConversation(SPACE_A, { id: 'chat-p', title: 'Parent P' })
    createConversation(SPACE_A, {
      id: 'chat-a',
      title: 'Caller A',
      groupId: group.id,
      handoffFromId: 'chat-p'
    })
    createConversation(SPACE_A, { id: 'chat-b', title: 'Sibling B', groupId: group.id })
    // Ungrouped spin-off S of A.
    createConversation(SPACE_A, {
      id: 'chat-s',
      title: 'Spin-off S',
      spinOffSource: {
        sourceConversationId: 'chat-a',
        sourceMessageId: 'm-1',
        elementKind: 'error',
        excerpt: 'TypeError: cannot read property'
      }
    })
    // Same space, unrelated: must NOT appear.
    createConversation(SPACE_A, { id: 'chat-u', title: 'Unrelated U' })
    createConversation(SPACE_A, { id: 'chat-h', title: 'Other group H', groupId: otherGroup.id })

    createMessage(SPACE_A, 'chat-b', {
      id: 'm-1',
      role: 'user',
      content: 'Expanded prompt with giant pinned context...',
      displayContent: 'Why did the SQLite migration fail?',
      timestamp: '2026-12-18T10:00:00Z',
      sortOrder: 0
    })
    createMessage(SPACE_A, 'chat-b', {
      id: 'm-2',
      role: 'agent',
      content: 'Because of a duplicate column name.',
      timestamp: '2026-12-18T10:00:05Z',
      sortOrder: 1
    })
    upsertAgentRun(SPACE_A, {
      conversationId: 'chat-b',
      model: 'claude:sonnet',
      agentLabel: 'Claude',
      branch: 'ws65/group-model-and-peek',
      status: 'done',
      costUsd: 0.01,
      turnCount: 1,
      filesChanged: 0,
      updatedAt: '2026-12-18T10:00:06Z'
    })

    const { ctx, requestDecision } = makeCtx({ conversationId: 'chat-a' })
    const res = await dispatchKleronTool('kleron_chat_peek', { action: 'list' }, ctx)
    expect(res.isError).toBeFalsy()
    expect(requestDecision).not.toHaveBeenCalled()
    expect(broadcasted).toHaveLength(0)

    const payload = parseJson<{
      groupId: string | null
      groupName: string | null
      conversations: Array<{
        id: string
        relation: string
        title: string
        firstUserPromptPreview: string | null
        messageCount: number
        status: string
        spinOffSource?: { sourceConversationId: string; elementKind: string }
      }>
      total: number
      truncated: boolean
    }>(res)

    expect(payload.groupId).toBe(group.id)
    expect(payload.groupName).toBe('Backend')
    expect(payload.total).toBe(3)
    expect(payload.truncated).toBe(false)

    const ids = payload.conversations.map((c) => c.id)
    expect(ids).not.toContain('chat-a')
    expect(ids).not.toContain('chat-u')
    expect(ids).not.toContain('chat-h')
    expect(ids.slice().sort()).toEqual(['chat-b', 'chat-p', 'chat-s'])

    const relationOf = (id: string): string | undefined =>
      payload.conversations.find((c) => c.id === id)?.relation
    expect(relationOf('chat-b')).toBe('group')
    expect(relationOf('chat-p')).toBe('parent')
    expect(relationOf('chat-s')).toBe('spin-off')

    const b = payload.conversations.find((c) => c.id === 'chat-b')!
    expect(b.firstUserPromptPreview).toBe('Why did the SQLite migration fail?')
    expect(b.messageCount).toBe(2)
    expect(b.status).toBe('done')

    const s = payload.conversations.find((c) => c.id === 'chat-s')!
    expect(s.status).toBe('idle')
    expect(s.spinOffSource?.sourceConversationId).toBe('chat-a')

    // Respects `limit` and sets `truncated: true`.
    const limitedRes = await dispatchKleronTool(
      'kleron_chat_peek',
      { action: 'list', limit: 1 },
      ctx
    )
    expect(limitedRes.isError).toBeFalsy()
    const limited = parseJson<{ conversations: unknown[]; total: number; truncated: boolean }>(
      limitedRes
    )
    expect(limited.conversations).toHaveLength(1)
    expect(limited.total).toBe(3)
    expect(limited.truncated).toBe(true)
  })

  it('reads bounded, token-efficient turns from a sibling chat while stripping raw tool blobs and base64 payloads', async () => {
    const group = createGroup(SPACE_A, { name: 'Debug' })
    createConversation(SPACE_A, { id: 'conv-self', title: 'Caller', groupId: group.id })
    createConversation(SPACE_A, { id: 'conv-sib', title: 'Sibling', groupId: group.id })

    // Seed 5 messages plus a stop marker (which must be skipped and excluded from totalMessages).
    createMessage(SPACE_A, 'conv-sib', {
      id: 'm0',
      role: 'user',
      content: 'Old question 0',
      timestamp: '2026-12-18T10:00:00Z',
      sortOrder: 0
    })
    createMessage(SPACE_A, 'conv-sib', {
      id: 'm1',
      role: 'agent',
      content: 'Old answer 1',
      timestamp: '2026-12-18T10:00:01Z',
      sortOrder: 1
    })
    createMessage(SPACE_A, 'conv-sib', {
      id: 'm-stop',
      role: 'system',
      content: `${STOP_MARKER_PREFIX}user stopped`,
      timestamp: '2026-12-18T10:00:02Z',
      sortOrder: 2
    })
    const giantBase64 = 'A'.repeat(2000)
    createMessage(SPACE_A, 'conv-sib', {
      id: 'm2',
      role: 'user',
      content: `Full expanded prompt with data:image/png;base64,${giantBase64}`,
      displayContent: 'Check this screenshot and pinned file',
      timestamp: '2026-12-18T10:01:00Z',
      sortOrder: 3,
      parts: [
        {
          type: 'image',
          dataUri: `data:image/png;base64,${giantBase64}`,
          filename: 'crash.png',
          mediaType: 'image/png'
        },
        {
          type: 'context-card',
          cardType: 'file',
          title: 'server.ts',
          filePath: 'src/server.ts',
          fullText: 'X'.repeat(5000)
        }
      ]
    })
    createMessage(SPACE_A, 'conv-sib', {
      id: 'm3',
      role: 'agent',
      content: 'Found the bug in server.ts.',
      timestamp: '2026-12-18T10:01:10Z',
      sortOrder: 4,
      parts: [
        { type: 'thinking', text: 'SUPER SECRET LONG INTERNAL REASONING '.repeat(100) },
        {
          type: 'tool-use',
          toolName: 'Read',
          callId: 'call-1',
          summary: 'Read src/server.ts',
          filePath: 'src/server.ts',
          toolInput: { giantPayload: 'Z'.repeat(10000) }
        },
        {
          type: 'tool-result',
          callId: 'call-1',
          content: `File contents: ${'Y'.repeat(5000)} data:image/webp;base64,${giantBase64}`,
          exitCode: 0
        },
        { type: 'text', text: 'Found the null dereference in `src/server.ts:42`.' }
      ]
    })

    const { ctx, requestDecision } = makeCtx({ conversationId: 'conv-self' })

    // Tail limit of 2 should return m2 & m3 and mark truncated=true (totalMessages=4).
    const res = await dispatchKleronTool(
      'kleron_chat_peek',
      { action: 'read', conversationId: 'conv-sib', tailMessages: 2 },
      ctx
    )
    expect(res.isError).toBeFalsy()
    expect(requestDecision).not.toHaveBeenCalled()

    const payload = parseJson<{
      conversation: { id: string; title: string; relation: string; groupId: string | null }
      turns: PeekTurn[]
      totalMessages: number
      returnedMessages: number
      truncated: boolean
    }>(res)

    expect(payload.conversation.id).toBe('conv-sib')
    expect(payload.conversation.relation).toBe('group')
    expect(payload.conversation.groupId).toBe(group.id)
    expect(payload.totalMessages).toBe(4)
    expect(payload.returnedMessages).toBe(2)
    expect(payload.truncated).toBe(true)
    expect(payload.turns.map((t) => t.id)).toEqual(['m2', 'm3'])

    // Verify user turn uses displayContent + concise part summaries without raw blobs.
    const userTurn = payload.turns[0]
    expect(userTurn.role).toBe('user')
    expect(userTurn.text).toContain('Check this screenshot and pinned file')
    expect(userTurn.text).toContain('[image: crash.png]')
    expect(userTurn.text).toContain('[pinned file: server.ts (src/server.ts)]')
    expect(res.content).not.toContain(giantBase64)
    expect(res.content).not.toContain('XXXXX')
    expect(res.content).not.toContain('ZZZZZ')
    expect(res.content).not.toContain('SUPER SECRET LONG INTERNAL REASONING')

    // Verify assistant turn reconciled tool-use + tool-result and capped outputPreview.
    const assistantTurn = payload.turns[1]
    expect(assistantTurn.role).toBe('assistant')
    expect(assistantTurn.text).toBe('Found the null dereference in `src/server.ts:42`.')
    expect(assistantTurn.tools).toHaveLength(1)
    expect(assistantTurn.tools![0].toolName).toBe('Read')
    expect(assistantTurn.tools![0].filePath).toBe('src/server.ts')
    expect(assistantTurn.tools![0].outputPreview!.length).toBeLessThanOrEqual(400)

    // Verify maxChars truncation keeps the newest turn within budget and sets truncated=true.
    const tinyRes = await dispatchKleronTool(
      'kleron_chat_peek',
      { action: 'read', conversationId: 'conv-sib', tailMessages: 10, maxChars: 220 },
      ctx
    )
    expect(tinyRes.isError).toBeFalsy()
    const tiny = parseJson<{ turns: PeekTurn[]; truncated: boolean; returnedMessages: number }>(
      tinyRes
    )
    expect(tiny.truncated).toBe(true)
    expect(tiny.returnedMessages).toBe(1)
    expect(tiny.turns[0].id).toBe('m3')
  })

  it('rejects unrelated, cross-group, cross-space, and cross-Hub/space reads', async () => {
    const groupA = createGroup(SPACE_A, { name: 'Group A' })
    const groupB = createGroup(SPACE_A, { name: 'Group B' })

    createConversation(SPACE_A, { id: 'caller-a', title: 'Caller A', groupId: groupA.id })
    createConversation(SPACE_A, { id: 'other-group-b', title: 'Secret B', groupId: groupB.id })
    createConversation(SPACE_A, { id: 'ungrouped-a', title: 'Ungrouped A' })

    // Seed Space B with a conversation that even has the EXACT SAME groupId UUID as Space A!
    const dbB = getChatDatabase(SPACE_B)
    const now = Date.now()
    dbB
      .prepare(
        `INSERT INTO chat_groups (id, name, icon_kind, icon_value, color, sort_order, collapsed, created_at, updated_at)
         VALUES (?, ?, 'tabler', 'i-tabler-folder', NULL, 0, 0, ?, ?)`
      )
      .run(groupA.id, 'Group A Clone In Space B', now, now)
    createConversation(SPACE_B, {
      id: 'space-b-conv',
      title: 'Top Secret Space B',
      groupId: groupA.id
    })
    createMessage(SPACE_B, 'space-b-conv', {
      id: 'sb-m1',
      role: 'user',
      content: 'CONFIDENTIAL SPACE B PAYLOAD',
      timestamp: '2026-12-18T10:00:00Z',
      sortOrder: 0
    })

    // Seed a Hub Chat Group as well.
    const hubGroup = createGroup(SCRATCH_PROJECT_KEY, { name: 'Hub Group' })
    createConversation(SCRATCH_PROJECT_KEY, {
      id: 'hub-conv-1',
      title: 'Hub Chat 1',
      groupId: hubGroup.id
    })
    createConversation(SCRATCH_PROJECT_KEY, {
      id: 'hub-conv-2',
      title: 'Hub Chat 2',
      groupId: hubGroup.id
    })
    createMessage(SCRATCH_PROJECT_KEY, 'hub-conv-2', {
      id: 'hub-m1',
      role: 'user',
      content: 'Hub sibling message',
      timestamp: '2026-12-18T10:00:00Z',
      sortOrder: 0
    })

    const { ctx: ctxA } = makeCtx({ conversationId: 'caller-a', spaceRoot: SPACE_A, hub: false })

    // 1. Cross-group read in the same space -> rejected without leaking title/content.
    const crossGroup = await dispatchKleronTool(
      'kleron_chat_peek',
      { action: 'read', conversationId: 'other-group-b' },
      ctxA
    )
    expect(crossGroup.isError).toBe(true)
    expect(crossGroup.content).toMatch(/Access denied/i)
    expect(crossGroup.content).not.toContain('Secret B')

    // 2. Ungrouped target in the same space -> rejected.
    const ungroupedTarget = await dispatchKleronTool(
      'kleron_chat_peek',
      { action: 'read', conversationId: 'ungrouped-a' },
      ctxA
    )
    expect(ungroupedTarget.isError).toBe(true)
    expect(ungroupedTarget.content).toMatch(/Access denied/i)

    // 3. Cross-space read (even with colliding groupId!) -> rejected.
    const crossSpace = await dispatchKleronTool(
      'kleron_chat_peek',
      { action: 'read', conversationId: 'space-b-conv' },
      ctxA
    )
    expect(crossSpace.isError).toBe(true)
    expect(crossSpace.content).toMatch(/Access denied/i)
    expect(crossSpace.content).not.toContain('CONFIDENTIAL')

    // 4. Space caller attempting to read Hub chat -> rejected.
    const spaceToHub = await dispatchKleronTool(
      'kleron_chat_peek',
      { action: 'read', conversationId: 'hub-conv-2' },
      ctxA
    )
    expect(spaceToHub.isError).toBe(true)
    expect(spaceToHub.content).toMatch(/Access denied/i)

    // 5. Hub caller can read its own Hub group sibling, but NOT a space chat.
    const { ctx: ctxHub } = makeCtx({
      conversationId: 'hub-conv-1',
      spaceRoot: undefined,
      projectRoot: undefined,
      hub: true
    })
    const hubOk = await dispatchKleronTool(
      'kleron_chat_peek',
      { action: 'read', conversationId: 'hub-conv-2' },
      ctxHub
    )
    expect(hubOk.isError).toBeFalsy()
    expect(hubOk.content).toContain('Hub sibling message')

    const hubToSpace = await dispatchKleronTool(
      'kleron_chat_peek',
      { action: 'read', conversationId: 'caller-a' },
      ctxHub
    )
    expect(hubToSpace.isError).toBe(true)
    expect(hubToSpace.content).toMatch(/Access denied/i)

    // 6. Ungrouped caller with no parent or spin-offs: lists nothing, reads nothing.
    const { ctx: ctxUngrouped } = makeCtx({
      conversationId: 'ungrouped-a',
      spaceRoot: SPACE_A,
      hub: false
    })
    const ungroupedList = await dispatchKleronTool(
      'kleron_chat_peek',
      { action: 'list' },
      ctxUngrouped
    )
    expect(ungroupedList.isError).toBeFalsy()
    expect(parseJson<{ total: number; conversations: unknown[] }>(ungroupedList)).toMatchObject({
      total: 0,
      conversations: []
    })
    for (const target of ['caller-a', 'other-group-b']) {
      const denied = await dispatchKleronTool(
        'kleron_chat_peek',
        { action: 'read', conversationId: target },
        ctxUngrouped
      )
      expect(denied.isError).toBe(true)
      expect(denied.content).toContain('Access denied')
    }

    // 7. Missing conversationId for action='read' -> rejected.
    const missingId = await dispatchKleronTool('kleron_chat_peek', { action: 'read' }, ctxA)
    expect(missingId.isError).toBe(true)
    expect(missingId.content).toMatch(/conversationId is required/i)

    // 8. Ungrouped spin-off and its ungrouped parent can read each other.
    createConversation(SPACE_A, { id: 'solo-parent', title: 'Solo parent' })
    createMessage(SPACE_A, 'solo-parent', {
      id: 'sp-m1',
      role: 'user',
      content: 'Parent message',
      timestamp: '2026-12-18T10:00:00Z',
      sortOrder: 0
    })
    createConversation(SPACE_A, {
      id: 'solo-child',
      title: 'Solo spin-off',
      spinOffSource: {
        sourceConversationId: 'solo-parent',
        sourceMessageId: 'sp-m1',
        elementKind: 'assistant-block',
        excerpt: 'Parent message'
      }
    })
    createMessage(SPACE_A, 'solo-child', {
      id: 'sc-m1',
      role: 'user',
      content: 'Child message',
      timestamp: '2026-12-18T10:01:00Z',
      sortOrder: 0
    })

    const { ctx: ctxChild } = makeCtx({ conversationId: 'solo-child' })
    const childReadsParent = await dispatchKleronTool(
      'kleron_chat_peek',
      { action: 'read', conversationId: 'solo-parent' },
      ctxChild
    )
    expect(childReadsParent.isError).toBeFalsy()
    expect(childReadsParent.content).toContain('Parent message')
    expect(
      parseJson<{ conversation: { relation: string; groupId: string | null } }>(childReadsParent)
        .conversation
    ).toMatchObject({ relation: 'parent', groupId: null })

    const { ctx: ctxParent } = makeCtx({ conversationId: 'solo-parent' })
    const parentReadsChild = await dispatchKleronTool(
      'kleron_chat_peek',
      { action: 'read', conversationId: 'solo-child' },
      ctxParent
    )
    expect(parentReadsChild.isError).toBeFalsy()
    expect(parentReadsChild.content).toContain('Child message')
    expect(
      parseJson<{ conversation: { relation: string } }>(parentReadsChild).conversation.relation
    ).toBe('spin-off')
  })

  it('peekRelation classifies parent, spin-off, group, self and unrelated chats', () => {
    const group = createGroup(SPACE_A, { name: 'Rel' })
    createConversation(SPACE_A, { id: 'rel-parent', title: 'Parent' })
    createConversation(SPACE_A, {
      id: 'rel-caller',
      title: 'Caller',
      groupId: group.id,
      handoffFromId: 'rel-parent'
    })
    createConversation(SPACE_A, {
      id: 'rel-child',
      title: 'Child',
      handoffFromId: 'rel-caller'
    })
    createConversation(SPACE_A, { id: 'rel-sibling', title: 'Sibling', groupId: group.id })
    createConversation(SPACE_A, { id: 'rel-unrelated', title: 'Unrelated' })

    const load = (id: string): Conversation => getConversation(SPACE_A, id)!
    const caller = load('rel-caller')

    expect(peekRelation(caller, load('rel-parent'))).toBe('parent')
    expect(peekRelation(caller, load('rel-child'))).toBe('spin-off')
    expect(peekRelation(caller, load('rel-sibling'))).toBe('group')
    expect(peekRelation(caller, caller)).toBeNull()
    expect(peekRelation(caller, load('rel-unrelated'))).toBeNull()
    // Symmetric from the other side: the parent sees the caller as its spin-off.
    expect(peekRelation(load('rel-parent'), caller)).toBe('spin-off')
  })
})
