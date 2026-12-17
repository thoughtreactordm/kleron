// docEdit.test.ts — WS60-7 (FP5 §7.2): `kleron_squad_propose_edit` MCP tool,
// gate checks, proposal-time validation, dedup, apply, drift errors, and
// legacy `kind: 'memory'` display fallback.

import { DatabaseSync } from 'node:sqlite'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Familiar, SquadAsk, SquadAskRecord } from '../../../../shared/familiar/squad'
import {
  askItemTargetLabel,
  askSubKind,
  batchActionCopy,
  batchSummary
} from '../../../../shared/familiar/squadAskBatch'
import { askNote } from '../../../../shared/familiar/squadThread'
import type { SpaceEntry } from '../../../../shared/spaces'
import { gateSquadDocEdit, type KleronToolGateInput } from '../../../kleron-tools/gate'
import {
  setSquadAsksBackend,
  setSquadThreadToolsBackend,
  squadProposeEdit
} from '../../../kleron-tools/squad'
import { applyMigrations } from '../../../services/migrations/MigrationRunner'
import { SquadAboutYou } from '../aboutYou'
import { SquadHost } from '../SquadHost'
import { SquadRoster } from '../SquadRoster'
import { SquadStore, type FamiliarDb } from '../SquadStore'
import { askLabel } from '../squadStatus'
import { setSquadThreadsBackend } from '../squadThreads'

const squadSql = import.meta.glob('../sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

function openStore(): SquadStore {
  const db = new DatabaseSync(':memory:')
  const shim = {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => db.prepare(sql),
    transaction: (fn: () => void) => () => fn()
  }
  applyMigrations(shim as unknown as Database.Database, squadSql)
  return new SquadStore(db as unknown as FamiliarDb)
}

const SPACE: SpaceEntry = {
  id: 'space-1',
  name: 'Kleron',
  kind: 'project',
  location: { type: 'local', path: '/projects/kleron' }
} as SpaceEntry

const PIP_FILE = [
  '---',
  'id: pip',
  'name: Pip',
  'avatar: { species: frog, color: orange }',
  'outcome: Pip keeps main green.',
  'on: true',
  'triggers: [agent-todo]',
  'agent: null',
  '---',
  '',
  '## Checks',
  '',
  '- Run unit tests.',
  '- Run unit tests.',
  '- Check types.',
  ''
].join('\n')

describe('kleron_squad_propose_edit tool & doc-edit flow (WS60-7)', () => {
  let dir: string
  let roster: SquadRoster
  let aboutYou: SquadAboutYou
  let host: SquadHost
  let pip: Familiar

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kleron-propose-edit-'))
    await fs.writeFile(path.join(dir, 'pip.md'), PIP_FILE)
    roster = new SquadRoster(dir)
    await roster.reload()
    pip = roster.squad.familiars[0]
    aboutYou = new SquadAboutYou(dir)

    host = new SquadHost({
      store: openStore(),
      squad: () => roster.squad,
      caps: () => ({
        maxDomains: 10,
        maxConcurrent: 2,
        allowanceUsdPerWeek: 5,
        quotaReserve: 0.8,
        maxTries: 3
      }),
      space: (id) => (id === SPACE.id ? SPACE : null),
      card: async (_spaceId, cardId) => ({ id: cardId, title: `Card ${cardId}`, body: '' }),
      fileCard: async (_spaceId, input) => ({ id: 'c1', title: input.title, body: input.body }),
      dispatch: async () => ({
        ok: true,
        chatId: 'job-chat-1',
        agent: 'Claude Sonnet',
        brand: 'claude',
        worktree: true,
        woke: false
      }),
      readChat: () => null,
      stopChat: () => {},
      aboutYou,
      playbooks: roster
    })

    setSquadAsksBackend(host)
    setSquadThreadsBackend({
      familiarOf: (cid) => (cid === 'thread-pip' ? pip : null),
      steer: () => null
    })
    setSquadThreadToolsBackend({
      startThreadJob: async () => {
        throw new Error('unused')
      },
      deliver: async () => ({ error: 'unused' }),
      proposeEdit: ({ input }) => host.threadProposeDocEdit('pip', input)
    })
  })

  afterEach(async () => {
    setSquadAsksBackend(null)
    setSquadThreadsBackend(null)
    setSquadThreadToolsBackend(null)
    roster.stop()
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('gates kleron_squad_propose_edit to squad jobs and Familiar threads only', () => {
    const base = {
      hub: false,
      kanbanEnabled: true,
      workstreamsEnabled: true,
      wikiEnabled: true,
      familiarEnabled: true,
      nativeInteractionTools: false,
      transport: 'mcp'
    } as unknown as KleronToolGateInput

    expect(gateSquadDocEdit({ ...base, squadJob: false, squadThread: false })).toBe(false)
    expect(gateSquadDocEdit({ ...base, squadJob: true, squadThread: false })).toBe(true)
    expect(gateSquadDocEdit({ ...base, squadJob: false, squadThread: true })).toBe(true)
  })

  it('validates replace find at proposal time (missing, not-found, multi-match)', async () => {
    const ctx = {
      conversationId: 'thread-pip',
      brand: 'claude' as const,
      emit: () => {},
      requestDecision: async () => ({ requestId: 'r1', behavior: 'allow' as const })
    }

    const missingFind = await squadProposeEdit.handler(
      { target: 'playbook', op: 'replace', summary: 'Update rule', content: '- New rule.' },
      ctx
    )
    expect(missingFind.isError).toBe(true)
    expect(missingFind.content).toMatch(/find/i)

    const noMatch = await squadProposeEdit.handler(
      {
        target: 'playbook',
        op: 'replace',
        summary: 'Update missing rule',
        find: '- Does not exist.',
        content: '- New.'
      },
      ctx
    )
    expect(noMatch.isError).toBe(true)
    expect(noMatch.content).toMatch(/Could not find/i)

    const multiMatch = await squadProposeEdit.handler(
      {
        target: 'playbook',
        op: 'replace',
        summary: 'Ambiguous rule',
        find: '- Run unit tests.',
        content: '- Run vitest.'
      },
      ctx
    )
    expect(multiMatch.isError).toBe(true)
    expect(multiMatch.content).toMatch(/Found 2 matches/i)
    expect(host.asks()).toHaveLength(0)
  })

  it('files approval-gated asks from jobs and threads, deduplicates, and applies on accept', async () => {
    const queued = await host.startJob({ familiar: 'pip', spaceId: SPACE.id, message: 'Work' })
    await host.pump()
    const job = host.jobsOf('pip').find((j) => j.id === queued.id)!
    expect(job.chatId).toBeTruthy()
    const jobCtx = {
      conversationId: job.chatId!,
      brand: 'claude' as const,
      emit: () => {},
      requestDecision: async () => ({ requestId: 'r1', behavior: 'allow' as const })
    }
    const threadCtx = {
      conversationId: 'thread-pip',
      brand: 'claude' as const,
      emit: () => {},
      requestDecision: async () => ({ requestId: 'r2', behavior: 'allow' as const })
    }

    const res1 = await squadProposeEdit.handler(
      {
        target: 'playbook',
        op: 'replace',
        summary: 'Run vue-tsc for type checking',
        find: '- Check types.',
        content: '- Run vue-tsc.'
      },
      jobCtx
    )
    expect(res1.isError).toBe(false)
    const payload1 = JSON.parse(res1.content) as { askId: string; target: string }
    expect(payload1.target).toBe('playbook')

    // Re-proposing the same edit from the thread deduplicates against the open ask.
    const res2 = await squadProposeEdit.handler(
      {
        target: 'playbook',
        op: 'replace',
        summary: 'Same edit',
        find: '- Check types.',
        content: '  - Run vue-tsc.  '
      },
      threadCtx
    )
    expect(res2.isError).toBe(false)
    const payload2 = JSON.parse(res2.content) as { askId: string }
    expect(payload2.askId).toBe(payload1.askId)
    expect(host.asks()).toHaveLength(1)

    // File has not changed until accepted.
    expect(await roster.readPlaybookBody('pip')).toContain('- Check types.')

    await host.actOnAsk(payload1.askId, 'do')
    expect(await roster.readPlaybookBody('pip')).toContain('- Run vue-tsc.')
  })

  it('supports doc-edit labels, batch copy, and legacy closed kind: "memory" display fallback', () => {
    const docEditPlaybook: SquadAsk = {
      kind: 'doc-edit',
      target: 'playbook',
      op: 'append',
      summary: 'Run lint first',
      section: 'Checks',
      content: '- Run lint first.',
      after: '- Run lint first.'
    }
    const docEditYou: SquadAsk = {
      kind: 'doc-edit',
      target: 'you',
      op: 'append',
      summary: 'Keep answers short',
      content: '- Keep answers short.',
      after: '- Keep answers short.'
    }
    expect(askLabel(docEditPlaybook)).toBe('Update playbook: Run lint first')
    expect(askLabel(docEditYou)).toBe('Update About you: Keep answers short')
    expect(askNote(docEditPlaybook)).toBe('Wants to update its playbook: Run lint first')
    expect(askNote(docEditYou)).toBe('Wants to update About you: Keep answers short')
    expect(askSubKind(docEditPlaybook)).toBe('playbook')
    expect(askSubKind(docEditYou)).toBe('you')
    expect(askItemTargetLabel(docEditPlaybook)).toBe('Run lint first')
    expect(batchSummary('doc-edit', 'playbook', 2)).toBe('Update playbook (2 edits)')
    expect(batchSummary('doc-edit', 'you', 2)).toBe('Update About you (2 edits)')
    expect(batchActionCopy('doc-edit', 'playbook').doAll(3)).toBe('Apply all (3)')

    // Legacy read-only `kind: 'memory'` row in squad.db still formats cleanly.
    const legacyMemory: SquadAsk = {
      kind: 'memory',
      op: 'add',
      entry: {
        id: 'old-1',
        type: 'preference',
        scope: { kind: 'you' },
        summary: 'Legacy note',
        createdAt: 100
      }
    }
    const legacyRec: SquadAskRecord = {
      id: 'ask-legacy',
      familiar: 'pip',
      raisedBy: 'job',
      state: 'done',
      createdAt: 100,
      ask: legacyMemory
    }
    expect(askLabel(legacyRec.ask)).toBe('Remember: Legacy note')
    expect(askItemTargetLabel(legacyRec.ask)).toBe('Legacy note')
    expect(batchSummary('memory', 'add', 2)).toBe('Remember 2 notes about you')
  })
})
