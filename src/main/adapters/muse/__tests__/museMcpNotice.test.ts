import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../../shared/streamEvents'
import type { FixtureEntry } from '../../kiro/__tests__/fixtures'
import type { MuseSessionDeps } from '../museChat'
import {
  CWD,
  SESSION_ID,
  createMuseHarness,
  entry,
  initializeEntries,
  openExchange,
  promptExchange,
  sessionNewResult,
  until,
  update
} from './sessionHarness'

const attachMcp: NonNullable<MuseSessionDeps['attachMcp']> = async () => ({
  server: {
    type: 'http' as const,
    name: 'kleron',
    url: 'http://127.0.0.1:1/mcp/tok',
    headers: []
  },
  release: () => {}
})

function entries(open: 'session/new' | 'session/load' = 'session/new'): FixtureEntry[] {
  return [
    ...initializeEntries(),
    ...openExchange(open),
    ...promptExchange(3, [
      update(SESSION_ID, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'hi' }
      })
    ]),
    ...promptExchange(4, [
      update(SESSION_ID, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'again' }
      })
    ])
  ]
}

const warningsOf = (events: StreamEvent[]): string[] =>
  events
    .filter((e) => e.type === 'agent:warning')
    .map((e) => (e as { message?: string }).message ?? '')

describe('Muse MCP notice timing', () => {
  it('warns at the end of the first turn, not when the session opens', async () => {
    const noticeText = vi.fn(() => 'CAUSE-TEXT: update Muse')
    const h = createMuseHarness(entries(), {
      attachMcp,
      mcpContacted: () => false,
      mcpNoticeText: noticeText
    })
    await h.session.start({ conversationId: 'c1', cwd: CWD })
    expect(warningsOf(h.events)).toEqual([])

    expect(h.session.sendUser('c1', 'ping')).toBe(true)
    await until(() => h.turnEnds('c1') === 1)
    expect(warningsOf(h.events)).toEqual(['CAUSE-TEXT: update Muse'])
    expect(noticeText).toHaveBeenCalledTimes(1)
  })

  it('stays silent when Muse connected late, during the first turn', async () => {
    const noticeText = vi.fn(() => 'CAUSE-TEXT')
    const h = createMuseHarness(entries(), {
      attachMcp,
      mcpContacted: () => true,
      mcpNoticeText: noticeText
    })
    await h.session.start({ conversationId: 'c2', cwd: CWD })
    expect(h.session.sendUser('c2', 'ping')).toBe(true)
    await until(() => h.turnEnds('c2') === 1)
    expect(warningsOf(h.events)).toEqual([])
    expect(noticeText).not.toHaveBeenCalled()
  })

  it('warns exactly once across later turns when Muse never connects', async () => {
    const h = createMuseHarness(entries(), {
      attachMcp,
      mcpContacted: () => false,
      mcpNoticeText: () => 'CAUSE-TEXT: trust the folder'
    })
    await h.session.start({ conversationId: 'c3', cwd: CWD })
    expect(h.session.sendUser('c3', 'ping')).toBe(true)
    await until(() => h.turnEnds('c3') === 1)
    expect(h.session.sendUser('c3', 'ping again')).toBe(true)
    await until(() => h.turnEnds('c3') === 2)
    expect(warningsOf(h.events)).toEqual(['CAUSE-TEXT: trust the folder'])
  })

  it('carries what the user can do about the cause, and nothing extra for plain text', async () => {
    const warningAction = { kind: 'trust-muse-folder' as const, folder: CWD }
    const h = createMuseHarness(entries(), {
      attachMcp,
      mcpContacted: () => false,
      mcpNoticeText: () => ({ message: 'Trust it', warningAction })
    })
    await h.session.start({ conversationId: 'c7', cwd: CWD })
    h.session.sendUser('c7', 'ping')
    await until(() => h.turnEnds('c7') === 1)
    expect(h.warnings('c7')).toMatchObject([{ message: 'Trust it', warningAction }])
  })

  it('restarts an idle process in the folder, and leaves a busy or unrelated one alone', async () => {
    const h = createMuseHarness(entries(), {
      attachMcp,
      mcpContacted: () => false,
      mcpNoticeText: () => 'CAUSE-TEXT'
    })
    await h.session.start({ conversationId: 'c8', cwd: CWD })
    expect(h.session.cwdOf('c8')).toBe(CWD)
    h.session.sendUser('c8', 'ping')
    expect(h.session.isBusy('c8')).toBe(true)
    h.session.restartIdle(() => true)
    expect(h.spawned[0].alive).toBe(true)
    await until(() => h.turnEnds('c8') === 1)
    h.session.restartIdle((cwd) => cwd !== CWD)
    expect(h.spawned[0].alive).toBe(true)
    h.session.restartIdle((cwd) => cwd === CWD)
    expect(h.spawned[0].alive).toBe(false)
    expect(h.session.isAlive('c8')).toBe(true)
    h.session.sendUser('c8', 'again')
    await until(() => h.spawned.length === 2)
    h.session.stop('c8', 'user-stop')
  })

  it('defers the same way for a resumed (loaded) chat', async () => {
    const loaded = sessionNewResult(SESSION_ID)
    delete loaded.sessionId
    const loadEntries: FixtureEntry[] = [
      ...initializeEntries(),
      entry(
        'client',
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'session/load',
          params: { sessionId: SESSION_ID, cwd: CWD, mcpServers: [] }
        },
        0
      ),
      update(SESSION_ID, {
        sessionUpdate: 'user_message_chunk',
        messageId: 'msg-0',
        content: { type: 'text', text: 'previous prompt' }
      }),
      entry('agent', { id: 2, jsonrpc: '2.0', result: loaded }, 0),
      ...promptExchange(3, [
        update(SESSION_ID, {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'hi' }
        })
      ])
    ]
    const h = createMuseHarness(loadEntries, {
      attachMcp,
      mcpContacted: () => false,
      mcpNoticeText: () => 'CAUSE-TEXT: resumed'
    })
    await h.session.start({ conversationId: 'c4', cwd: CWD, resumeSessionId: SESSION_ID })
    expect(warningsOf(h.events)).toEqual([])
    expect(h.session.sendUser('c4', 'ping')).toBe(true)
    await until(() => h.turnEnds('c4') === 1)
    expect(warningsOf(h.events)).toEqual(['CAUSE-TEXT: resumed'])
  })

  it('stays silent when the session is stopped before a turn could show a connection', async () => {
    const h = createMuseHarness(entries(), {
      attachMcp,
      mcpContacted: () => false,
      mcpNoticeText: () => 'CAUSE-TEXT: closed early'
    })
    await h.session.start({ conversationId: 'c6', cwd: CWD })
    h.session.stop('c6', 'user-stop')
    expect(warningsOf(h.events)).toEqual([])
  })

  it('stays silent when no bridge was declared (MCP off)', async () => {
    const h = createMuseHarness(entries(), { mcpContacted: () => false })
    await h.session.start({ conversationId: 'c5', cwd: CWD })
    expect(h.session.sendUser('c5', 'ping')).toBe(true)
    await until(() => h.turnEnds('c5') === 1)
    expect(warningsOf(h.events)).toEqual([])
  })
})
