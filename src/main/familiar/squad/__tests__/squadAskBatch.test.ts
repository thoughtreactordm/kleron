// squadAskBatch.test.ts — WS52-5 (SH8): shared ask grouping helpers, open-ask
// deduplication (delete, handoff, memory), multi-target fileAsks, sequential
// actOnAsks with partial failures, and thread AskLineCoalescer.

import { DatabaseSync } from 'node:sqlite'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Familiar, Job, SquadAskRecord } from '../../../../shared/familiar/squad'
import {
  askItemTargetLabel,
  askSubKind,
  batchSummary,
  deleteTargetInfo,
  groupAsks
} from '../../../../shared/familiar/squadAskBatch'
import type { SquadJobLine } from '../../../../shared/familiar/squadThread'
import type { SpaceEntry } from '../../../../shared/spaces'
import { applyMigrations } from '../../../services/migrations/MigrationRunner'
import { SquadAboutYou } from '../aboutYou'
import { SquadHost } from '../SquadHost'
import { SquadRoster } from '../SquadRoster'
import { SquadStore, type FamiliarDb } from '../SquadStore'
import { ASK_LINE_COALESCE_MS, AskLineCoalescer } from '../squadThreads'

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

const PIP: Familiar = {
  id: 'pip',
  name: 'Pip',
  avatar: { species: 'frog', color: 'orange' },
  outcome: 'Pip keeps the build green.',
  on: true,
  triggers: ['agent-todo'],
  agent: null,
  playbook: ''
}

const SPACE_A = {
  id: 'space-a',
  name: 'Alpha',
  kind: 'project',
  location: { type: 'local', path: '/projects/alpha' }
} as SpaceEntry

const SPACE_B = {
  id: 'space-b',
  name: 'Beta',
  kind: 'project',
  location: { type: 'local', path: '/projects/beta' }
} as SpaceEntry

function makeHost(opts?: {
  remove?: (targetName: string) => Promise<void>
  aboutYou?: SquadAboutYou
  playbooks?: SquadRoster
}): {
  host: SquadHost
  store: SquadStore
  onChange: ReturnType<typeof vi.fn>
  onAsk: ReturnType<typeof vi.fn>
} {
  const store = openStore()
  const onChange = vi.fn()
  const onAsk = vi.fn()
  const host = new SquadHost({
    store,
    squad: () => ({ familiars: [PIP], broken: [], removedBuiltIns: [] }),
    caps: () => ({
      maxDomains: 10,
      maxConcurrent: 2,
      allowanceUsdPerWeek: 5,
      quotaReserve: 0.8,
      maxTries: 3
    }),
    space: (id) => (id === SPACE_A.id ? SPACE_A : id === SPACE_B.id ? SPACE_B : null),
    card: async (_spaceId, cardId) => ({ id: cardId, title: `Card ${cardId}`, body: '' }),
    fileCard: async (_spaceId, input) => ({
      id: 'card-filed',
      title: input.title,
      body: input.body
    }),
    dispatch: async () => ({ ok: false, error: 'unused' }),
    readChat: () => null,
    stopChat: () => {},
    aboutYou: opts?.aboutYou,
    playbooks: opts?.playbooks,
    act: {
      post: async () => {},
      remove: async (_job, target) => {
        if (opts?.remove) {
          const name =
            target.kind === 'branch'
              ? target.name
              : target.kind === 'card'
                ? target.id
                : target.kind === 'doc'
                  ? target.name
                  : target.path
          await opts.remove(name)
        }
      }
    },
    onChange,
    onAsk
  })
  return { host, store, onChange, onAsk }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('shared squadAskBatch grouping helpers', () => {
  it('groups >= 2 asks sharing (familiar, jobId, kind, subKind) while separating subKinds', () => {
    const mk = (id: string, target: string, jobId = 'j1'): SquadAskRecord => ({
      id,
      familiar: 'pip',
      raisedBy: 'job',
      state: 'open',
      createdAt: 1_000,
      ask: { kind: 'delete', jobId, what: 'Stale', target }
    })
    const items = [
      ...Array.from({ length: 23 }, (_, i) => mk(`b-${i}`, `branch origin/pip/old-${i}`)),
      mk('c-1', 'card 01ABC'),
      mk('c-2', 'card 01DEF'),
      mk('d-1', 'doc spec-old.md')
    ]
    const grouped = groupAsks(items, (r) => ({ familiar: r.familiar, ask: r.ask }))
    expect(grouped).toHaveLength(3)
    expect(grouped[0]).toMatchObject({
      kind: 'batch',
      askKind: 'delete',
      subKind: 'branch'
    })
    if (grouped[0].kind === 'batch') {
      expect(grouped[0].items).toHaveLength(23)
      expect(batchSummary('delete', grouped[0].subKind, grouped[0].items.length)).toBe(
        'Delete 23 remote branches'
      )
      expect(askItemTargetLabel(grouped[0].items[0].ask)).toBe('pip/old-0')
    }
    expect(grouped[1]).toMatchObject({ kind: 'batch', askKind: 'delete', subKind: 'card' })
    expect(grouped[2]).toMatchObject({ kind: 'single' })
    expect(deleteTargetInfo('branch refs/heads/feat/x')).toEqual({
      kind: 'branch',
      display: 'feat/x'
    })
    expect(askSubKind(items[0].ask)).toBe('branch')
  })

  it('never batches route asks or stuck asks for stuck jobs', () => {
    const route1: SquadAskRecord = {
      id: 'r1',
      familiar: null,
      raisedBy: 'host',
      state: 'open',
      createdAt: 1,
      ask: { kind: 'route', spaceId: 's1', cardId: 'c1', title: 'A', options: ['pip', 'orin'] }
    }
    const route2: SquadAskRecord = {
      ...route1,
      id: 'r2',
      ask: { kind: 'route', spaceId: 's1', cardId: 'c2', title: 'B', options: ['pip', 'orin'] }
    }
    const grouped = groupAsks([route1, route2], (r) => ({ familiar: r.familiar, ask: r.ask }))
    expect(grouped.every((g) => g.kind === 'single')).toBe(true)
  })
})

describe('open-ask deduplication (SH8)', () => {
  it('deduplicates open delete asks on (spaceId, canonical target) and allows re-filing after close', async () => {
    const { host, onChange, onAsk } = makeHost()
    const j1 = await host.startJob({ familiar: 'pip', spaceId: SPACE_A.id, message: 'Hygiene 1' })
    const j2 = await host.startJob({ familiar: 'pip', spaceId: SPACE_A.id, message: 'Hygiene 2' })
    const jOther = await host.startJob({
      familiar: 'pip',
      spaceId: SPACE_B.id,
      message: 'Hygiene B'
    })
    await host.pump()
    onChange.mockClear()
    onAsk.mockClear()

    const first = host.fileAsk(j1.id, {
      kind: 'delete',
      what: 'Stale branch',
      target: 'branch origin/pip/old-1'
    })
    const dup = host.fileAsk(j2.id, {
      kind: 'delete',
      what: 'Stale branch again',
      target: 'branch pip/old-1'
    })
    expect(dup.id).toBe(first.id)
    expect(host.asks()).toHaveLength(1)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onAsk).toHaveBeenCalledTimes(1)

    // Same branch name in a different space is NOT a duplicate.
    const otherSpace = host.fileAsk(jOther.id, {
      kind: 'delete',
      what: 'Stale branch in Beta',
      target: 'branch pip/old-1'
    })
    expect(otherSpace.id).not.toBe(first.id)
    expect(host.asks()).toHaveLength(2)

    // After closing, the same target in space A can be filed again.
    await host.actOnAsk(first.id, 'dismiss')
    const reopened = host.fileAsk(j2.id, {
      kind: 'delete',
      what: 'Still stale',
      target: 'branch pip/old-1'
    })
    expect(reopened.id).not.toBe(first.id)
  })

  it('deduplicates open handoff asks on (spaceId, title)', async () => {
    const { host, store } = makeHost()
    const j1 = await host.startJob({ familiar: 'pip', spaceId: SPACE_A.id, cardId: 'card-1' })
    // Seed a depth-1 handoff so j1 is past HANDOFF_MAX_DEPTH and files a handoff ask.
    store.insertHandoff({
      id: 'h-origin',
      spaceId: SPACE_A.id,
      cardId: 'card-1',
      familiar: 'orin',
      fromJobId: 'j0',
      from: 'ORIN-1',
      depth: 1,
      createdAt: 100
    })

    const out1 = await host.fileHandoff(j1.id, { title: 'Follow-up cleanup', body: 'Details 1' })
    const out2 = await host.fileHandoff(j1.id, { title: 'Follow-up cleanup', body: 'Details 2' })
    expect('asked' in out1 && 'asked' in out2).toBe(true)
    if ('asked' in out1 && 'asked' in out2) {
      expect(out2.asked.id).toBe(out1.asked.id)
    }
    expect(host.asks()).toHaveLength(1)
  })

  it('deduplicates open doc-edit asks on (familiar, target, op, section, content.trim())', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kleron-squad-doc-edit-dedupe-'))
    try {
      const aboutYou = new SquadAboutYou(dir)
      const { host } = makeHost({ aboutYou })
      const j = await host.startJob({ familiar: 'pip', spaceId: SPACE_A.id, message: 'Work' })

      const first = await host.proposeDocEdit(j.id, {
        target: 'you',
        op: 'append',
        summary: 'Prefer short PR descriptions',
        content: '- Prefer short PR descriptions'
      })
      const second = await host.proposeDocEdit(j.id, {
        target: 'you',
        op: 'append',
        summary: 'Short PR descriptions (re-proposed)',
        content: '  - Prefer short PR descriptions  '
      })
      expect(second.id).toBe(first.id)
      expect(host.asks()).toHaveLength(1)

      // Different content is distinct.
      const distinct = await host.proposeDocEdit(j.id, {
        target: 'you',
        op: 'append',
        summary: 'Prefer strict TypeScript',
        content: '- Prefer strict TypeScript'
      })
      expect(distinct.id).not.toBe(first.id)
      expect(host.asks()).toHaveLength(2)

      // Group doc-edit asks by target.
      const grouped = groupAsks(host.asks(), (r) => ({ familiar: r.familiar, ask: r.ask }))
      expect(grouped).toHaveLength(1)
      expect(grouped[0].kind).toBe('batch')
      if (grouped[0].kind === 'batch') {
        expect(grouped[0].askKind).toBe('doc-edit')
        expect(grouped[0].subKind).toBe('you')
        expect(batchSummary(grouped[0].askKind, grouped[0].subKind, grouped[0].items.length)).toBe(
          'Update About you (2 edits)'
        )
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})

describe('fileAsks & actOnAsks (SH8)', () => {
  it('files multiple targets atomically with a single onChange() and intra-batch dedupe', async () => {
    const { host, onChange } = makeHost()
    const j = await host.startJob({ familiar: 'pip', spaceId: SPACE_A.id, message: 'Hygiene' })
    onChange.mockClear()

    // Atomic validation: one invalid target rejects all inserts.
    expect(() =>
      host.fileAsks(j.id, [
        { kind: 'delete', what: 'Old', target: 'branch pip/ok' },
        { kind: 'delete', what: 'Bad', target: 'not-a-valid-target' }
      ])
    ).toThrow()
    expect(host.asks()).toHaveLength(0)
    expect(onChange).not.toHaveBeenCalled()

    const recs = host.fileAsks(j.id, [
      { kind: 'delete', what: 'Old', target: 'branch origin/pip/a' },
      { kind: 'delete', what: 'Old', target: 'branch pip/b' },
      { kind: 'delete', what: 'Old', target: 'branch pip/a' }
    ])
    expect(recs).toHaveLength(3)
    expect(recs[2].id).toBe(recs[0].id)
    expect(host.asks()).toHaveLength(2)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('executes actOnAsks sequentially, emits one onChange, and handles partial failures cleanly', async () => {
    let active = 0
    let maxActive = 0
    const order: string[] = []
    const { host, onChange } = makeHost({
      remove: async (name) => {
        active++
        maxActive = Math.max(maxActive, active)
        order.push(name)
        await new Promise((r) => setTimeout(r, 5))
        active--
        if (name === 'pip/b') throw new Error('remote ref protected')
      }
    })
    const j = await host.startJob({ familiar: 'pip', spaceId: SPACE_A.id, message: 'Hygiene' })
    await host.pump()
    const [a, b, c] = host.fileAsks(j.id, [
      { kind: 'delete', what: 'Old', target: 'branch pip/a' },
      { kind: 'delete', what: 'Old', target: 'branch pip/b' },
      { kind: 'delete', what: 'Old', target: 'branch pip/c' }
    ])
    onChange.mockClear()

    const result = await host.actOnAsks([a.id, b.id, c.id], 'do')
    expect(maxActive).toBe(1)
    expect(order).toEqual(['pip/a', 'pip/b', 'pip/c'])
    expect(result).toEqual({
      succeeded: [a.id, c.id],
      failed: [{ id: b.id, error: 'remote ref protected' }]
    })
    expect(onChange).toHaveBeenCalledTimes(1)

    // Only the failed ask stays open, carrying its error message.
    const remaining = host.asks()
    expect(remaining).toHaveLength(1)
    expect(remaining[0]).toMatchObject({ id: b.id, state: 'open', error: 'remote ref protected' })

    // Dismissing the remaining ask closes it cleanly.
    const dismissed = await host.actOnAsks([b.id], 'dismiss')
    expect(dismissed).toEqual({ succeeded: [b.id], failed: [] })
    expect(host.asks()).toHaveLength(0)
  })
})

describe('AskLineCoalescer (thread job lines)', () => {
  const JOB = {
    id: 'job-1',
    familiar: 'pip',
    spaceId: 'space-a',
    title: 'Monday hygiene',
    branch: 'pip/hygiene',
    chatId: 'chat-1',
    state: 'running'
  } as Job

  it('coalesces 23 rapid delete asks from one job into a single summary thread line', () => {
    vi.useFakeTimers()
    const lines: SquadJobLine[] = []
    const coalescer = new AskLineCoalescer((line) => lines.push(line))

    for (let i = 0; i < 23; i++) {
      coalescer.push(
        {
          id: `ask-${i}`,
          familiar: 'pip',
          raisedBy: 'job',
          state: 'open',
          createdAt: 1_000 + i,
          ask: { kind: 'delete', jobId: JOB.id, what: 'Stale', target: `branch pip/old-${i}` }
        },
        JOB
      )
    }

    vi.advanceTimersByTime(ASK_LINE_COALESCE_MS - 1)
    expect(lines).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      jobId: JOB.id,
      event: 'asked',
      note: 'Wants to delete 23 remote branches'
    })
    coalescer.dispose()
  })

  it('flushes immediately before job finish and preserves single-ask wording', () => {
    vi.useFakeTimers()
    const lines: SquadJobLine[] = []
    const coalescer = new AskLineCoalescer((line) => lines.push(line))

    coalescer.push(
      {
        id: 'ask-1',
        familiar: 'pip',
        raisedBy: 'job',
        state: 'open',
        createdAt: 1_000,
        ask: { kind: 'post', jobId: JOB.id, target: 'pr 42', draft: 'LGTM' }
      },
      JOB
    )
    expect(lines).toHaveLength(0)
    coalescer.flushJob(JOB.id)
    expect(lines).toHaveLength(1)
    expect(lines[0].note).toBe('Wants to post on pr 42')
    coalescer.dispose()
  })
})
