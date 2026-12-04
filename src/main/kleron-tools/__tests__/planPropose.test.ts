import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

// WS43-8 / spec-spec-to-ship K10, K43, K44: a planner hands its plan over with
// kleron_plan_propose. Kleron writes the section, records the pending plan and
// raises the approval, a chat event or a squad `plan` ask.

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/windowBroadcast', () => ({
  broadcast: () => {},
  onBroadcast: () => () => {}
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key.startsWith('archive.') ? false : undefined),
    getMode: () => 'advanced'
  }
}))
// better-sqlite3 is built for Electron's ABI, so chat.db runs on node:sqlite
// here, with the pending-plans migration.
vi.mock('../../services/ChatDatabase', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const fs = await import('fs')
  const path = await import('path')
  const dbs = new Map<string, InstanceType<typeof DatabaseSync>>()
  const sql = fs.readFileSync(
    path.join(__dirname, '../../services/migrations/sql/023_pending_plans.sql'),
    'utf8'
  )
  return {
    getChatDatabase: (projectPath: string) => {
      let db = dbs.get(projectPath)
      if (!db) {
        db = new DatabaseSync(':memory:')
        db.exec(sql)
        dbs.set(projectPath, db)
      }
      return db
    },
    searchMessages: () => [],
    hashProjectPath: (projectPath: string) => projectPath
  }
})

import type { Job, SquadAskRecord } from '../../../shared/familiar/squad'
import type { StreamEvent } from '../../../shared/streamEvents'
import { KanbanService } from '../../services/KanbanService'
import { WikiService } from '../../services/WikiService'
import { pendingPlansFor } from '../../services/plans/planStore'
import type { JobAskInput } from '../../familiar/squad/SquadHost'
import type { KleronToolContext } from '../core'
import { planPropose } from '../plan'
import { setSquadAsksBackend, type SquadAsksBackend } from '../squad'

let root: string
let kanban: KanbanService
let wiki: WikiService
let seq = 0

const SPEC = [
  '# Reports',
  '',
  '## Export',
  '',
  'Streams to disk.',
  '',
  '## Later',
  '',
  'Tail.'
].join('\n')

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'kleron-plan-'))
  kanban = new KanbanService(() => root)
  await kanban.init()
  wiki = new WikiService(() => root)
})
afterAll(() => rmSync(root, { recursive: true, force: true }))
afterEach(() => setSquadAsksBackend(null))

function ctx(emitted: Array<Partial<StreamEvent>> = []): KleronToolContext {
  return {
    conversationId: `conv-${++seq}`,
    brand: 'claude',
    projectRoot: root,
    emit: (e) => emitted.push(e),
    requestDecision: async () => ({ requestId: 'test', behavior: 'allow' })
  }
}

async function freshSpec(): Promise<string> {
  const name = `spec-${++seq}`
  await wiki.create({ title: 'Reports', name, body: SPEC })
  return name
}

const cards = [
  { title: 'Writer', body: 'Write the CSV writer.', lane: 'agent-todo', anchor: 'Writer' },
  { title: 'Wire it', body: 'Hook it up.', lane: 'todo', dependsOn: [1] }
]

const args = (
  taskId: string,
  spec: string,
  over: Record<string, unknown> = {}
): Record<string, unknown> => ({
  taskId,
  spec,
  title: 'CSV plan',
  markdown: 'Two steps.\n\n## Writer\n\nA streaming writer.',
  cards,
  ...over
})

describe('kleron_plan_propose in a chat', () => {
  it('writes the section, records the plan and emits the approval event', async () => {
    const planner = await kanban.createCard({ title: 'Plan CSV export' })
    const spec = await freshSpec()
    const emitted: Array<Partial<StreamEvent>> = []
    const res = await planPropose.handler(
      args(planner.taskId, spec, { anchor: 'Export' }),
      ctx(emitted)
    )
    expect(res.isError, res.content).toBe(false)
    const out = JSON.parse(res.content)
    expect(out).toMatchObject({ spec, anchor: `${spec}#^csv-plan`, createdDoc: false })

    const body = (await wiki.read(spec))!.body
    expect(body).toContain('## Export ^export')
    expect(body).toContain('### CSV plan ^csv-plan')
    expect(body).toContain('#### Writer ^writer')

    const pending = pendingPlansFor(root).get(planner.taskId)!
    expect(pending).toMatchObject({
      id: out.planId,
      under: `${spec}#^export`,
      raisedIn: { kind: 'chat' }
    })
    expect(pending.cards).toEqual([
      expect.objectContaining({ specRef: `${spec}#^writer`, lane: 'agent-todo', dependsOn: [] }),
      expect.objectContaining({ specRef: `${spec}#^csv-plan`, lane: 'todo', dependsOn: [0] })
    ])
    expect(emitted).toEqual([
      expect.objectContaining({
        type: 'agent:plan',
        plan: expect.objectContaining({ planId: out.planId, taskId: planner.taskId, cardCount: 2 })
      })
    ])
    // Nothing is cut until approval.
    expect((await kanban.listCards()).filter((c) => c.title === 'Writer')).toEqual([])
  })

  it('replaces a pending plan: one section, one record', async () => {
    const planner = await kanban.createCard({ title: 'Plan again' })
    const spec = await freshSpec()
    const first = JSON.parse((await planPropose.handler(args(planner.taskId, spec), ctx())).content)
    const second = JSON.parse(
      (await planPropose.handler(args(planner.taskId, spec, { title: 'CSV plan v2' }), ctx()))
        .content
    )
    const body = (await wiki.read(spec))!.body
    expect(body).not.toContain('## CSV plan ^')
    expect(body).toContain('## CSV plan v2 ^csv-plan-v2')
    expect(pendingPlansFor(root).get(planner.taskId)?.id).toBe(second.planId)
    expect(second.planId).not.toBe(first.planId)
  })

  it('creates a plan-<slug> doc when the spec does not exist (K10)', async () => {
    const planner = await kanban.createCard({ title: 'Plan new' })
    const res = await planPropose.handler(
      args(planner.taskId, 'spec-not-there', { title: 'Brand new' }),
      ctx()
    )
    expect(res.isError, res.content).toBe(false)
    expect(JSON.parse(res.content)).toMatchObject({ spec: 'plan-brand-new', createdDoc: true })
    expect((await wiki.read('plan-brand-new'))!.body).toContain('## Brand new ^brand-new')
  })

  it('refuses a card not on this board, too many cards, and bad anchors, writing nothing', async () => {
    const spec = await freshSpec()
    const planner = await kanban.createCard({ title: 'Refusals' })
    const refusals: Array<[Record<string, unknown>, RegExp]> = [
      [args('01NOPE', spec), /no card "01NOPE" on this space's board/],
      [
        args(planner.taskId, spec, {
          cards: Array.from({ length: 13 }, (_, i) => ({ title: `C${i}`, body: '', lane: 'todo' }))
        }),
        /phases/
      ],
      [args(planner.taskId, spec, { anchor: 'Nowhere' }), /no section "Nowhere"/],
      [
        args(planner.taskId, spec, {
          cards: [{ title: 'X', body: '', lane: 'todo', anchor: 'elsewhere#^gone' }]
        }),
        /isn't in this space's wiki/
      ]
    ]
    for (const [input, why] of refusals) {
      const res = await planPropose.handler(input, ctx())
      expect(res.isError).toBe(true)
      expect(res.content).toMatch(why)
    }
    expect((await wiki.read(spec))!.body).toBe(SPEC)
    expect(pendingPlansFor(root).get(planner.taskId)).toBeNull()
  })
})

describe('kleron_plan_propose in a squad job', () => {
  function squad(job: Partial<Job>): {
    filed: Array<{ jobId: string; input: JobAskInput }>
    dismissed: string[]
  } {
    const filed: Array<{ jobId: string; input: JobAskInput }> = []
    const dismissed: string[] = []
    const backend = {
      jobFor: () => ({ id: 'job-1', familiar: 'cid', ...job }) as Job,
      fileAsk: (jobId: string, input: JobAskInput) => {
        filed.push({ jobId, input })
        return { id: `ask-${filed.length}` } as SquadAskRecord
      },
      actOnAsk: async (id: string) => {
        dismissed.push(id)
        return { id } as SquadAskRecord
      }
    } as unknown as SquadAsksBackend
    setSquadAsksBackend(backend)
    return { filed, dismissed }
  }

  it('files a plan ask, and a new proposal withdraws the old one', async () => {
    const planner = await kanban.createCard({ title: 'Squad plan' })
    const spec = await freshSpec()
    const { filed, dismissed } = squad({ cardId: planner.taskId })
    const emitted: Array<Partial<StreamEvent>> = []
    const res = await planPropose.handler(args(planner.taskId, spec), ctx(emitted))
    expect(res.isError, res.content).toBe(false)
    expect(emitted).toEqual([])
    expect(filed[0]).toMatchObject({
      jobId: 'job-1',
      input: {
        kind: 'plan',
        taskId: planner.taskId,
        spec,
        anchor: `${spec}#^csv-plan`,
        cards: [expect.objectContaining({ title: 'Writer' }), expect.anything()]
      }
    })
    expect(pendingPlansFor(root).get(planner.taskId)?.raisedIn).toEqual({
      kind: 'squad',
      jobId: 'job-1',
      askId: 'ask-1'
    })

    await planPropose.handler(args(planner.taskId, spec), ctx())
    expect(dismissed).toEqual(['ask-1'])
    expect(pendingPlansFor(root).get(planner.taskId)?.raisedIn).toMatchObject({ askId: 'ask-2' })
  })

  it("refuses to plan a card other than the job's own", async () => {
    const planner = await kanban.createCard({ title: 'Not mine' })
    squad({ cardId: 'OTHER' })
    const res = await planPropose.handler(args(planner.taskId, await freshSpec()), ctx())
    expect(res.isError).toBe(true)
    expect(res.content).toMatch(/this job plans card OTHER/)
  })

  it('takes the section back out when the ask cannot be filed', async () => {
    const planner = await kanban.createCard({ title: 'Ask fails' })
    const spec = await freshSpec()
    setSquadAsksBackend({
      jobFor: () => ({ id: 'job-1', familiar: 'cid' }) as Job,
      fileAsk: () => {
        throw new Error('No squad job "job-1".')
      }
    } as unknown as SquadAsksBackend)
    const res = await planPropose.handler(args(planner.taskId, spec), ctx())
    expect(res.isError).toBe(true)
    expect(res.content).toMatch(/approval couldn't be raised/)
    expect((await wiki.read(spec))!.body).toBe(SPEC)
    expect(pendingPlansFor(root).get(planner.taskId)).toBeNull()
  })
})
