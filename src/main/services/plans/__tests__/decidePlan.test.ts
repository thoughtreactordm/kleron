// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// WS43-10 / spec-spec-to-ship K41, K47: approving a plan cuts the ticked cards
// in one batch and closes the planning card; rejecting keeps the section,
// marked, and sends the card back to Backlog with the note.

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))
vi.mock('../../SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key.startsWith('archive.') ? false : undefined),
    getMode: () => 'advanced'
  }
}))

import type { PendingPlan } from '../../../../shared/plans'
import { KanbanService } from '../../KanbanService'
import { WikiService } from '../../WikiService'
import { SqlitePendingPlanStore } from '../planStore'
import { approvePlan, planApprovalView, rejectPlan, type PlanDecisionDeps } from '../decidePlan'

const SPEC = ['# Reports', '', '## Export plan ^export-plan', '', 'Do it in two cards.'].join('\n')

let root: string
let deps: PlanDecisionDeps
let seq = 0

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'kleron-decide-'))
  const kanban = new KanbanService(() => root)
  kanban.init()
  deps = { kanban, wiki: new WikiService(() => root), store: undefined! }
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

beforeEach(() => {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(join(__dirname, '../../migrations/sql/023_pending_plans.sql'), 'utf8'))
  deps.store = new SqlitePendingPlanStore(db as unknown as Database.Database)
})

function propose(over: Partial<PendingPlan> = {}): PendingPlan {
  const spec = `spec-${++seq}`
  deps.wiki.create({ title: 'Reports', name: spec, body: SPEC })
  const planning = deps.kanban.createCard({ title: 'Plan exports', status: 'agent-planning' })
  const plan: PendingPlan = {
    id: `plan-${seq}`,
    taskId: planning.taskId,
    spec,
    createdDoc: false,
    anchor: `${spec}#^export-plan`,
    title: 'Export plan',
    markdown: 'Do it in two cards.',
    cards: [
      {
        title: 'Writer',
        body: 'Write rows.',
        specRef: `${spec}#^export-plan`,
        lane: 'agent-todo',
        dependsOn: []
      },
      {
        title: 'Button',
        body: 'Add it.',
        specRef: `${spec}#^export-plan`,
        lane: 'todo',
        dependsOn: [0]
      },
      {
        title: 'Docs',
        body: 'Say so.',
        specRef: `${spec}#^export-plan`,
        lane: 'todo',
        dependsOn: [1]
      }
    ],
    raisedIn: { kind: 'chat', conversationId: 'conv-1' },
    proposedAt: Date.now(),
    ...over
  }
  deps.store.put(plan)
  return plan
}

describe('approvePlan', () => {
  it('cuts the ticked cards with their links and closes the planning card', () => {
    const plan = propose()
    const { created } = approvePlan(deps, {
      taskId: plan.taskId,
      planId: plan.id,
      picks: [
        { index: 0, lane: 'agent-todo' },
        { index: 1, lane: 'agent-todo' }
      ]
    })
    expect(created.map((c) => c.title)).toEqual(['Writer', 'Button'])
    expect(created[1].status).toBe('agent-todo')
    expect(created[1].dependsOn).toEqual([created[0].taskId])
    for (const c of created) {
      expect(c.plannedFrom).toBe(plan.taskId)
      expect(c.specRef).toBe(plan.anchor)
    }
    const planning = deps.kanban.getCard(plan.taskId)!
    expect(planning.status).toBe('done')
    expect(planning.planned).toEqual(created.map((c) => c.taskId))
    expect(deps.store.get(plan.taskId)).toBeNull()
    expect(planApprovalView(deps, plan.taskId, plan.id)).toEqual({
      state: 'approved',
      planned: created.map((c) => c.taskId)
    })
  })

  it('drops a wait on an unticked card', () => {
    const plan = propose()
    const { created } = approvePlan(deps, {
      taskId: plan.taskId,
      planId: plan.id,
      picks: [{ index: 2, lane: 'todo' }]
    })
    expect(created[0].dependsOn ?? []).toEqual([])
  })

  it('refuses a stale plan, no picks, and a second answer', () => {
    const plan = propose()
    const base = { taskId: plan.taskId, planId: plan.id }
    expect(() => approvePlan(deps, { ...base, picks: [] })).toThrow(/at least one/)
    expect(() =>
      approvePlan(deps, { ...base, planId: 'old', picks: [{ index: 0, lane: 'todo' }] })
    ).toThrow(/newer plan/)
    expect(planApprovalView(deps, plan.taskId, 'old')).toEqual({ state: 'replaced' })
    approvePlan(deps, { ...base, picks: [{ index: 0, lane: 'todo' }] })
    expect(() => approvePlan(deps, { ...base, picks: [{ index: 0, lane: 'todo' }] })).toThrow(
      /already answered/
    )
  })

  it('rolls the batch back and keeps the plan pending when a card fails', () => {
    const plan = propose()
    const before = deps.kanban.listCards().length
    const create = deps.kanban.createCard.bind(deps.kanban)
    let n = 0
    const spy = vi.spyOn(deps.kanban, 'createCard').mockImplementation((input) => {
      if (++n === 2) throw new Error('disk full')
      return create(input)
    })
    try {
      expect(() =>
        approvePlan(deps, {
          taskId: plan.taskId,
          planId: plan.id,
          picks: [0, 1, 2].map((index) => ({ index, lane: 'todo' as const }))
        })
      ).toThrow(/disk full/)
    } finally {
      spy.mockRestore()
    }
    expect(deps.kanban.listCards().length).toBe(before)
    expect(deps.kanban.getCard(plan.taskId)!.status).toBe('agent-planning')
    expect(deps.store.get(plan.taskId)?.id).toBe(plan.id)
  })
})

describe('rejectPlan', () => {
  it('marks the section rejected and returns the card to Backlog with the note', () => {
    const plan = propose()
    rejectPlan(deps, { taskId: plan.taskId, planId: plan.id, note: 'Too big.\nSplit it.' })
    const body = deps.wiki.read(plan.spec)!.body
    expect(body).toContain('## Export plan (rejected) ^export-plan')
    expect(body).toContain('> **Rejected.** Too big.\n> Split it.')
    expect(body).toContain('Do it in two cards.')
    const card = deps.kanban.getCard(plan.taskId)!
    expect(card.status).toBe('backlog')
    expect(card.body).toContain('**Plan rejected**')
    expect(card.body).toContain('Too big.')
    expect(deps.store.get(plan.taskId)).toBeNull()
    expect(planApprovalView(deps, plan.taskId, plan.id)).toEqual({ state: 'closed' })
  })

  it('needs a note', () => {
    const plan = propose()
    expect(() => rejectPlan(deps, { taskId: plan.taskId, planId: plan.id, note: ' ' })).toThrow(
      /Say why/
    )
    expect(deps.store.get(plan.taskId)).not.toBeNull()
  })
})
