// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessagePart } from '../../../shared/chat'
import { formatHandoffMessage } from '../chatHandoffFormat'

const dir = mkdtempSync(join(tmpdir(), 'kleron-handoff-e2e-'))
vi.mock('electron', () => ({ app: { getPath: () => dir } }))

// better-sqlite3 is built for Electron's ABI; shim its minimal API over node:sqlite
// so real SQLite migrations and persistence run in Vitest's Node runtime.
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
  createMessage,
  getConversation,
  getLatestCompactionCheckpoint,
  getMessagesByConversation,
  insertCompactionCheckpoint,
  updateConversation
} from '../ChatDatabase'
import { loadForResume } from '../../adapters/http-agentic/checkpointStore'
import { hydrateHistory } from '../../adapters/http-agentic/compaction'
import { chatDbRouter } from '../chatDbRouting'
import {
  buildHandoffContext,
  DEFAULT_HANDOFF_KEEP_RECENT_TURNS,
  DEFAULT_HANDOFF_VERBATIM_TOKEN_BUDGET,
  type HandoffBuilderDeps
} from '../chatHandoff'

const PROJECT = 'C:/projects/handoff-e2e'
let convSeq = 0

function makeDbDeps(): HandoffBuilderDeps {
  return {
    getMessages: (projectPath, convId) => getMessagesByConversation(projectPath, convId),
    getLatestCheckpoint: (projectPath, convId) =>
      getLatestCompactionCheckpoint(projectPath, convId),
    summarize: async () => ({ text: '## Goal\nCondensed brief', model: 'cheap' }),
    getSettings: () => ({
      mode: 'auto',
      verbatimTokenBudget: DEFAULT_HANDOFF_VERBATIM_TOKEN_BUDGET,
      keepRecentTurns: DEFAULT_HANDOFF_KEEP_RECENT_TURNS
    }),
    recordDiag: () => {}
  }
}

describe('mid-chat handoff E2E persistence & multi-brand flows (WS73-5)', () => {
  let convId: string

  beforeEach(() => {
    convId = `conv-${++convSeq}`
    createConversation(PROJECT, { id: convId, title: 'Multi-brand E2E' })
  })

  afterEach(() => {
    closeAllChatDatabases()
  })

  afterAll(() => {
    closeAllChatDatabases()
    rmSync(dir, { recursive: true, force: true })
  })

  it('Claude -> Codex -> Claude: full handoff, divider persistence, delta catch-up, and survival across DB restart', async () => {
    // Turn 1: Claude Haiku
    createMessage(PROJECT, convId, {
      id: 'u1',
      role: 'user',
      content: 'Refactor module ORION-101.',
      timestamp: '2026-12-26T17:00:00Z'
    })
    createMessage(PROJECT, convId, {
      id: 'a1',
      role: 'agent',
      content: 'Audited ORION-101 router entrypoints.',
      timestamp: '2026-12-26T17:00:05Z',
      agentLabel: 'Claude Haiku',
      agentBrand: 'claude',
      agentModel: 'claude-haiku-5-5',
      parts: [
        { type: 'text', text: 'Audited ORION-101 router entrypoints.' },
        {
          type: 'tool-use',
          callId: 't1',
          toolName: 'Read',
          summary: 'Read src/orion/router.ts',
          toolInput: { path: 'src/orion/router.ts' }
        },
        { type: 'tool-result', callId: 't1', content: 'file contents', isError: false }
      ]
    })
    updateConversation(PROJECT, convId, {
      sessionIds: {
        claude: 'claude-sess-1',
        claudeAgentId: 'claude-haiku',
        claudeSyncedMsgId: 'a1'
      }
    })

    // Switch to Codex: full handoff payload
    const toCodex = await buildHandoffContext(
      PROJECT,
      { conversationId: convId, targetBrand: 'openai', targetAgentLabel: 'Codex' },
      makeDbDeps()
    )
    expect(toCodex.mode).toBe('verbatim')
    expect(toCodex.turnsIncluded).toBe(1)
    expect(toCodex.fromBrand).toBe('claude')
    expect(toCodex.fromAgentLabel).toBe('Claude Haiku')
    expect(toCodex.prefix).toContain('<conversation_handoff')
    expect(toCodex.prefix).toContain('ORION-101')
    expect(toCodex.prefix).toContain('[tool: Read src/orion/router.ts]')

    // Persist divider + Turn 2 (Codex edits a file)
    const dividerPart: ChatMessagePart = {
      type: 'handoff-divider',
      fromAgentLabel: 'Claude Haiku',
      fromBrand: 'claude',
      toAgentLabel: 'Codex',
      toBrand: 'openai',
      mode: 'verbatim',
      turnsIncluded: toCodex.turnsIncluded,
      estimatedTokens: toCodex.estimatedTokens,
      payloadPreview: toCodex.prefix
    }
    createMessage(PROJECT, convId, {
      id: 'div-1',
      role: 'system',
      content: '',
      timestamp: '2026-12-26T17:01:00Z',
      parts: [dividerPart]
    })
    createMessage(PROJECT, convId, {
      id: 'u2',
      role: 'user',
      content: 'Patch src/orion/router.ts with CODEX-PATCH-202.',
      timestamp: '2026-12-26T17:01:01Z'
    })
    createMessage(PROJECT, convId, {
      id: 'a2',
      role: 'agent',
      content: 'Applied CODEX-PATCH-202 to src/orion/router.ts.',
      timestamp: '2026-12-26T17:01:10Z',
      agentLabel: 'Codex',
      agentBrand: 'openai',
      agentModel: 'gpt-6.3-astra',
      parts: [
        { type: 'text', text: 'Applied CODEX-PATCH-202 to src/orion/router.ts.' },
        {
          type: 'diff-card',
          baselineSha: 'abc1234',
          cwd: PROJECT,
          files: [{ filePath: 'src/orion/router.ts', patch: '', additions: 12, deletions: 4 }]
        }
      ]
    })
    updateConversation(PROJECT, convId, {
      sessionIds: {
        claude: 'claude-sess-1',
        claudeAgentId: 'claude-haiku',
        claudeSyncedMsgId: 'a1',
        openai: 'codex-thread-1',
        openaiAgentId: 'codex-gpt-6.3-astra',
        openaiSyncedMsgId: 'a2'
      }
    })

    // Simulate full app restart mid-thread: close and reopen SQLite from disk
    closeAllChatDatabases()

    const reloadedConv = getConversation(PROJECT, convId)
    expect(reloadedConv?.sessionIds).toEqual({
      claude: 'claude-sess-1',
      claudeAgentId: 'claude-haiku',
      claudeSyncedMsgId: 'a1',
      openai: 'codex-thread-1',
      openaiAgentId: 'codex-gpt-6.3-astra',
      openaiSyncedMsgId: 'a2'
    })

    const reloadedMsgs = getMessagesByConversation(PROJECT, convId)
    const msgA1 = reloadedMsgs.find((m) => m.id === 'a1')
    const msgA2 = reloadedMsgs.find((m) => m.id === 'a2')
    const msgDiv = reloadedMsgs.find((m) => m.id === 'div-1')
    expect(msgA1?.agentBrand).toBe('claude')
    expect(msgA1?.agentModel).toBe('claude-haiku-5-5')
    expect(msgA2?.agentBrand).toBe('openai')
    expect(msgA2?.agentModel).toBe('gpt-6.3-astra')
    expect(msgDiv?.parts).toEqual([dividerPart])

    // Return to Claude after restart: delta catch-up only includes Codex's intervening turn
    const backToClaude = await buildHandoffContext(
      PROJECT,
      {
        conversationId: convId,
        targetBrand: 'claude',
        targetAgentLabel: 'Claude Haiku',
        sinceMessageId: reloadedConv!.sessionIds!.claudeSyncedMsgId
      },
      makeDbDeps()
    )
    expect(backToClaude.mode).toBe('delta')
    expect(backToClaude.turnsIncluded).toBe(1)
    expect(backToClaude.prefix).toContain('<intervening_turns')
    expect(backToClaude.prefix).toContain('CODEX-PATCH-202')
    expect(backToClaude.prefix).toContain('[diff: modified src/orion/router.ts (+12/-4)]')
    expect(backToClaude.prefix).not.toContain('Audited ORION-101 router entrypoints.')
  })

  it('CLI -> Ollama (HTTP) -> CLI preserves tool and artifact context in both directions', async () => {
    createMessage(PROJECT, convId, {
      id: 'o-u1',
      role: 'user',
      content: 'Write the Vega design artifact and edit src/vega/index.ts.',
      timestamp: '2026-12-26T17:05:00Z'
    })
    createMessage(PROJECT, convId, {
      id: 'o-a1',
      role: 'agent',
      content: 'Created the Vega plan artifact and updated the entrypoint.',
      timestamp: '2026-12-26T17:05:10Z',
      agentLabel: 'Claude Haiku',
      agentBrand: 'claude',
      agentModel: 'claude-haiku-5-5',
      parts: [
        { type: 'text', text: 'Created the Vega plan artifact and updated the entrypoint.' },
        {
          type: 'artifact',
          artifactId: 'vega-plan',
          title: 'Vega Plan',
          artifactType: 'markdown',
          version: 1
        },
        {
          type: 'tool-use',
          callId: 't2',
          toolName: 'Edit',
          summary: 'Edit src/vega/index.ts',
          toolInput: { file_path: 'src/vega/index.ts' }
        },
        { type: 'tool-result', callId: 't2', content: 'ok', isError: false }
      ]
    })
    updateConversation(PROJECT, convId, {
      sessionIds: {
        claude: 'claude-sess-2',
        claudeAgentId: 'claude-haiku',
        claudeSyncedMsgId: 'o-a1'
      }
    })

    // HTTP hydration (AH6) reads persisted parts via shared formatter
    const storedA1 = getMessagesByConversation(PROJECT, convId).find((m) => m.id === 'o-a1')!
    const hydratedSummary = formatHandoffMessage(storedA1)
    expect(hydratedSummary).toContain('[artifact: Vega Plan at .kleron/artifacts/vega-plan/v1.md]')
    expect(hydratedSummary).toContain('[tool: Edit src/vega/index.ts → ok]')

    // Ollama replies with review notes
    createMessage(PROJECT, convId, {
      id: 'o-u2',
      role: 'user',
      content: 'Review the artifact and edited entrypoint.',
      timestamp: '2026-12-26T17:06:00Z'
    })
    createMessage(PROJECT, convId, {
      id: 'o-a2',
      role: 'agent',
      content: 'Reviewed .kleron/artifacts/vega-plan.md and src/vega/index.ts — OLLAMA-REVIEW-404.',
      timestamp: '2026-12-26T17:06:10Z',
      agentLabel: 'gemma4:latest',
      agentBrand: 'ollama',
      agentModel: 'gemma4:latest',
      parts: [
        {
          type: 'text',
          text: 'Reviewed .kleron/artifacts/vega-plan.md and src/vega/index.ts — OLLAMA-REVIEW-404.'
        }
      ]
    })

    // Return to Claude: delta carries Ollama's turn back cleanly
    const backToClaude = await buildHandoffContext(
      PROJECT,
      {
        conversationId: convId,
        targetBrand: 'claude',
        targetAgentLabel: 'Claude Haiku',
        sinceMessageId: 'o-a1'
      },
      makeDbDeps()
    )
    expect(backToClaude.mode).toBe('delta')
    expect(backToClaude.turnsIncluded).toBe(1)
    expect(backToClaude.prefix).toContain('OLLAMA-REVIEW-404')
    expect(backToClaude.prefix).toContain('gemma4:latest')
  })
})

describe('the history a retry gets, right after a compaction', () => {
  const PROJECT = '/projects/retry'
  const CONV = 'retry-1'
  const summaryOf = (upToMessageId: string, summary: string): void => {
    insertCompactionCheckpoint(PROJECT, { conversationId: CONV, upToMessageId, summary })
  }
  /** What a CLI agent is told, and what an HTTP agent starts with. */
  const histories = async (): Promise<string[]> => {
    const { prefix } = await buildHandoffContext(PROJECT, {
      conversationId: CONV,
      targetBrand: 'claude',
      targetAgentLabel: 'Claude',
      excludeFromMessageId: 'u2'
    })
    const loaded = loadForResume(CONV, 'u2')!
    return [prefix, JSON.stringify(hydrateHistory(loaded.stored, loaded.checkpoint).messages)]
  }

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(chatDbRouter, 'projectFor').mockReturnValue(PROJECT)
    createConversation(PROJECT, { id: CONV, title: 'Chat' })
    for (const [id, role, content] of [
      ['u1', 'user', 'EARLIER ASK'],
      ['a1', 'agent', 'EARLIER ANSWER'],
      ['u2', 'user', 'RETRIED ASK'],
      ['a2', 'agent', 'OLD ANSWER']
    ] as const) {
      createMessage(PROJECT, CONV, { id, role, content, timestamp: '2026-12-26T00:00:00Z' })
    }
  })

  afterEach(() => {
    closeAllChatDatabases()
    rmSync(join(dir, 'chat'), { recursive: true, force: true })
  })

  it('uses a summary that ends before the retried question', async () => {
    summaryOf('a1', 'SUMMARY OF THE START')
    for (const text of await histories()) {
      expect(text).toContain('SUMMARY OF THE START')
      expect(text).not.toMatch(/RETRIED ASK|OLD ANSWER/)
    }
  })

  it('leaves out a summary that covers the retried turn, and gives the messages instead', async () => {
    summaryOf('a2', 'SUMMARY WITH THE OLD ANSWER')
    for (const text of await histories()) {
      expect(text).toContain('EARLIER ANSWER')
      expect(text).not.toMatch(/SUMMARY WITH|RETRIED ASK|OLD ANSWER/)
    }
  })
})
