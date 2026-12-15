// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const dir = mkdtempSync(join(tmpdir(), 'kleron-mcp-chat-groups-'))
const broadcasted: string[] = []

vi.mock('electron', () => ({ app: { getPath: () => dir } }))
vi.mock('../../services/windowBroadcast', () => ({
  broadcast: (channel: string) => {
    broadcasted.push(channel)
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

import {
  closeAllChatDatabases,
  createConversation,
  getConversation,
  listGroups
} from '../../services/ChatDatabase'
import { SCRATCH_PROJECT_KEY } from '../../services/chatDbRouting'
import { KLERON_TOOLS, dispatchKleronTool, type KleronToolContext } from '../index'
import { chatGroupAssign, chatGroupCreate, chatGroupList } from '../chatGroups'

const SPACE_A = '/projects/ws57-space-a'

function makeCtx(overrides: Partial<KleronToolContext> = {}): {
  ctx: KleronToolContext
  requestDecision: ReturnType<typeof vi.fn>
} {
  const requestDecision = vi.fn(async () => ({
    requestId: 'req-1',
    behavior: 'deny' as const,
    message: 'should not prompt'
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

function parseJson(result: { content: string; isError?: boolean }): unknown {
  return JSON.parse(result.content)
}

function seedConv(projectPath: string, id: string, title: string): void {
  createConversation(projectPath, { id, title })
}

describe('WS57-3: kleron_chat_group_* self-grouping MCP tools', () => {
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

  it('exports all three tools in KLERON_TOOLS and auto-allows without prompting', async () => {
    expect(KLERON_TOOLS).toContain(chatGroupList)
    expect(KLERON_TOOLS).toContain(chatGroupCreate)
    expect(KLERON_TOOLS).toContain(chatGroupAssign)

    seedConv(SPACE_A, 'conv-self', 'Self chat')
    const { ctx, requestDecision } = makeCtx({ conversationId: 'conv-self' })

    const createdRes = await dispatchKleronTool(
      'kleron_chat_group_create',
      { name: 'Backend', iconKind: 'emoji', iconValue: '🚀', assignSelf: true },
      ctx
    )
    expect(createdRes.isError).toBeFalsy()
    const created = parseJson(createdRes) as {
      group: { id: string; name: string; iconKind: string; iconValue: string }
      reused: boolean
      assignedSelf: boolean
    }
    expect(created.reused).toBe(false)
    expect(created.assignedSelf).toBe(true)
    expect(created.group.name).toBe('Backend')
    expect(created.group.iconKind).toBe('emoji')
    expect(created.group.iconValue).toBe('🚀')

    const listRes = await dispatchKleronTool('kleron_chat_group_list', {}, ctx)
    expect(listRes.isError).toBeFalsy()
    const listed = parseJson(listRes) as {
      groups: Array<{ id: string; name: string; chatCount: number }>
      currentGroupId: string | null
    }
    expect(listed.currentGroupId).toBe(created.group.id)
    expect(listed.groups).toHaveLength(1)
    expect(listed.groups[0].chatCount).toBe(1)

    const unassignRes = await dispatchKleronTool('kleron_chat_group_assign', { groupId: null }, ctx)
    expect(unassignRes.isError).toBeFalsy()
    expect(requestDecision).not.toHaveBeenCalled()
  })

  it('reuses an existing group on case-insensitive name match and emits chat:groups-changed only on mutations', async () => {
    seedConv(SPACE_A, 'conv-self', 'Self chat')
    const { ctx } = makeCtx({ conversationId: 'conv-self' })

    // Read-only list emits nothing.
    await dispatchKleronTool('kleron_chat_group_list', {}, ctx)
    expect(broadcasted).toEqual([])

    // First create creates & broadcasts.
    const r1 = await dispatchKleronTool('kleron_chat_group_create', { name: 'Release Prep' }, ctx)
    const g1 = (parseJson(r1) as { group: { id: string }; reused: boolean }).group
    expect(broadcasted).toEqual(['chat:groups-changed'])

    // Case-insensitive duplicate without assignSelf reuses and does not broadcast.
    broadcasted.length = 0
    const r2 = await dispatchKleronTool(
      'kleron_chat_group_create',
      { name: '  release prep  ' },
      ctx
    )
    const p2 = parseJson(r2) as { group: { id: string }; reused: boolean; assignedSelf: boolean }
    expect(p2.reused).toBe(true)
    expect(p2.assignedSelf).toBe(false)
    expect(p2.group.id).toBe(g1.id)
    expect(listGroups(SPACE_A)).toHaveLength(1)
    expect(broadcasted).toEqual([])

    // Case-insensitive duplicate WITH assignSelf reuses group, assigns self, and broadcasts.
    const r3 = await dispatchKleronTool(
      'kleron_chat_group_create',
      { name: 'RELEASE PREP', assignSelf: true },
      ctx
    )
    const p3 = parseJson(r3) as { group: { id: string }; reused: boolean; assignedSelf: boolean }
    expect(p3.reused).toBe(true)
    expect(p3.assignedSelf).toBe(true)
    expect(p3.group.id).toBe(g1.id)
    expect(getConversation(SPACE_A, 'conv-self')?.groupId).toBe(g1.id)
    expect(broadcasted).toEqual(['chat:groups-changed'])
  })

  it('enforces self-scope in kleron_chat_group_assign and rejects unknown groupId', async () => {
    seedConv(SPACE_A, 'conv-self', 'Self')
    seedConv(SPACE_A, 'conv-other', 'Other')
    const { ctx } = makeCtx({ conversationId: 'conv-self' })

    const createRes = await dispatchKleronTool(
      'kleron_chat_group_create',
      { name: 'Frontend' },
      ctx
    )
    const groupId = (parseJson(createRes) as { group: { id: string } }).group.id
    broadcasted.length = 0

    // Attempt to smuggle another conversationId in input — Zod strips it and only ctx.conversationId moves.
    const assignRes = await dispatchKleronTool(
      'kleron_chat_group_assign',
      { groupId, conversationId: 'conv-other' },
      ctx
    )
    expect(assignRes.isError).toBeFalsy()
    expect(getConversation(SPACE_A, 'conv-self')?.groupId).toBe(groupId)
    expect(getConversation(SPACE_A, 'conv-other')?.groupId).toBeNull()
    expect(broadcasted).toEqual(['chat:groups-changed'])

    // Unknown groupId fails cleanly without broadcasting.
    broadcasted.length = 0
    const badRes = await dispatchKleronTool(
      'kleron_chat_group_assign',
      { groupId: 'non-existent-group' },
      ctx
    )
    expect(badRes.isError).toBe(true)
    expect(broadcasted).toEqual([])
  })

  it('routes Hub chats to the Hub DB (SCRATCH_PROJECT_KEY) isolated from space DBs', async () => {
    seedConv(SPACE_A, 'space-conv', 'Space chat')
    seedConv(SCRATCH_PROJECT_KEY, 'hub-conv', 'Hub chat')

    const { ctx: spaceCtx } = makeCtx({
      conversationId: 'space-conv',
      spaceRoot: SPACE_A,
      hub: false
    })
    const { ctx: hubCtx } = makeCtx({
      conversationId: 'hub-conv',
      spaceRoot: undefined,
      hub: true
    })

    await dispatchKleronTool(
      'kleron_chat_group_create',
      { name: 'Space Only', assignSelf: true },
      spaceCtx
    )
    await dispatchKleronTool(
      'kleron_chat_group_create',
      { name: 'Hub Only', assignSelf: true },
      hubCtx
    )

    const spaceList = parseJson(
      await dispatchKleronTool('kleron_chat_group_list', {}, spaceCtx)
    ) as { groups: Array<{ name: string; chatCount: number }>; currentGroupId: string | null }
    const hubList = parseJson(await dispatchKleronTool('kleron_chat_group_list', {}, hubCtx)) as {
      groups: Array<{ name: string; chatCount: number }>
      currentGroupId: string | null
    }

    expect(spaceList.groups.map((g) => g.name)).toEqual(['Space Only'])
    expect(spaceList.groups[0].chatCount).toBe(1)
    expect(spaceList.currentGroupId).not.toBeNull()

    expect(hubList.groups.map((g) => g.name)).toEqual(['Hub Only'])
    expect(hubList.groups[0].chatCount).toBe(1)
    expect(hubList.currentGroupId).not.toBeNull()
  })
})
