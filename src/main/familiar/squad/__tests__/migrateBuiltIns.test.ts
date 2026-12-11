import fs from 'fs'
import os from 'os'
import path from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { migrateBuiltInFamiliars, migrateBuiltInFileContent } from '../migrateBuiltIns'
import { SquadRoster } from '../SquadRoster'
import { SquadStore, type FamiliarDb } from '../SquadStore'

const squadSql = import.meta.glob('../sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

const OLD_VIVI = `---
id: vivi
name: Vivi
avatar: { species: frog, color: orange, accent: amber }
outcome: Keeps main green and your open PRs moving.
on: true
triggers:
  - agent-todo
  - schedule: 'mon 09:00'
    section: Monday hygiene
agent: null
---
# Playbook

Vivi looks after Development: the code, its branches and its pull requests.

## Agent To Do cards

Take the cards that are code. Read the card and the docs it links before
touching anything, keep the change to what the card asks for, and run the
project's checks before you finish. If the card is unclear or the work grows
past it, hand it back rather than guess.

## Hand back when

- A fix needs a design decision.
- A check fails twice for the same reason.
- The work would touch something outside the card.
`

const OLD_CID = `---
id: cid
name: Cid
avatar: { species: owl, color: slate }
outcome: Keeps the board honest and tells you each morning where things stand.
on: true
triggers:
  - agent-todo
  - schedule: 'weekdays 08:00'
    section: Morning pass
agent: null
---
# Playbook

Cid looks after Project management: the board, the specs and the plan.

## Agent To Do cards

Take the cards that are project management: writing or tidying specs,
splitting cards, planning a phase. Leave code to Vivi.
`

const OLD_RYDIA = `---
id: rydia
name: Rydia
avatar: { species: fox, color: emerald }
outcome: Keeps you fluent in your own codebase, as it changes under you.
on: false
code: false
triggers:
  - schedule: 'fri 16:00'
    section: Weekly digest
agent: null
---
# Playbook

Rydia is the Professor. The owner hands more and more of their code to
agents, and Rydia makes sure they still understand it: what changed, and why.
Everything Rydia writes is for the owner to read.

- Write the full digest as a wiki doc named \`rydia-digest-<YYYY-MM-DD>\`.
- Keep the record in a wiki doc named \`personal/rydia-quiz-log\`.
`

function applySqlUpTo(db: DatabaseSync, maxPrefix: string): void {
  const entries = Object.entries(squadSql)
    .map(([k, sql]) => ({ name: k.split('/').pop() ?? k, sql }))
    .sort((a, b) => a.name.localeCompare(b.name))
  for (const { name, sql } of entries) {
    if (name <= maxPrefix) db.exec(sql)
  }
}

describe('migrateBuiltInFamiliars (filesystem)', () => {
  let dir: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-migrate-builtins-'))
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('renames old domain files, updates frontmatter & playbooks, strips Pip check lines, and migrates .seeded.json and memory', async () => {
    fs.writeFileSync(path.join(dir, 'vivi.md'), OLD_VIVI)
    fs.writeFileSync(path.join(dir, 'cid.md'), OLD_CID)
    fs.writeFileSync(path.join(dir, 'rydia.md'), OLD_RYDIA)
    fs.writeFileSync(
      path.join(dir, '.seeded.json'),
      JSON.stringify({ seeded: ['vivi', 'cid', 'eiko', 'cecil', 'rydia'] })
    )

    const oldMemDir = path.join(dir, 'memory', 'vivi')
    fs.mkdirSync(oldMemDir, { recursive: true })
    fs.writeFileSync(
      path.join(oldMemDir, 'note-1.md'),
      `---\ntype: fact\nscope: vivi\nsummary: Main is green\ncreatedAt: 2026-10-01T00:00:00.000Z\n---\nDetails.\n`
    )

    await migrateBuiltInFamiliars(dir)

    // Old files removed, new files created
    expect(fs.existsSync(path.join(dir, 'vivi.md'))).toBe(false)
    expect(fs.existsSync(path.join(dir, 'cid.md'))).toBe(false)
    expect(fs.existsSync(path.join(dir, 'rydia.md'))).toBe(false)

    const pipRaw = fs.readFileSync(path.join(dir, 'pip.md'), 'utf8')
    expect(pipRaw).toContain('id: pip')
    expect(pipRaw).toContain('name: Pip')
    expect(pipRaw).toContain('Pip looks after Development:')
    expect(pipRaw).not.toContain("run the\nproject's checks before you finish")
    expect(pipRaw).not.toContain('A check fails twice for the same reason.')

    const orinRaw = fs.readFileSync(path.join(dir, 'orin.md'), 'utf8')
    expect(orinRaw).toContain('id: orin')
    expect(orinRaw).toContain('name: Orin')
    expect(orinRaw).toContain('Orin looks after Project management:')
    expect(orinRaw).toContain('Leave code to Pip.')

    const sageRaw = fs.readFileSync(path.join(dir, 'sage.md'), 'utf8')
    expect(sageRaw).toContain('id: sage')
    expect(sageRaw).toContain('name: Sage')
    expect(sageRaw).toContain('Sage is the Professor.')
    expect(sageRaw).toContain('sage-digest-<YYYY-MM-DD>')
    expect(sageRaw).toContain('personal/sage-quiz-log')
    expect(sageRaw).not.toContain('rydia')

    // .seeded.json migrated with marker
    const seeded = JSON.parse(fs.readFileSync(path.join(dir, '.seeded.json'), 'utf8'))
    expect(seeded.seeded).toEqual(['pip', 'orin', 'nora', 'maren', 'sage'])
    expect(seeded.builtInsRenamed).toBe(true)

    // Memory folder and note scope migrated
    expect(fs.existsSync(oldMemDir)).toBe(false)
    const migratedNote = fs.readFileSync(path.join(dir, 'memory', 'pip', 'note-1.md'), 'utf8')
    expect(migratedNote).toContain('scope: pip')
    expect(migratedNote).not.toContain('scope: vivi')

    // SquadRoster.prepare() loads cleanly without duplicating or re-seeding removed built-ins
    const roster = new SquadRoster(dir)
    const snap = await roster.prepare()
    expect(snap.familiars.map((f) => f.id)).toEqual(['pip', 'orin', 'sage'])
    expect(snap.removedBuiltIns).toEqual(['nora', 'maren'])

    // Running migration a second time is an idempotent no-op
    await migrateBuiltInFamiliars(dir)
    expect(fs.readFileSync(path.join(dir, 'pip.md'), 'utf8')).toBe(pipRaw)
  })

  it('preserves custom user names, custom playbook edits, and existing destination files', async () => {
    const customVivi = OLD_VIVI.replace('name: Vivi', 'name: Frogbot').replace(
      "project's checks before you finish.",
      'custom smoke tests before pushing.'
    )
    fs.writeFileSync(path.join(dir, 'vivi.md'), customVivi)
    fs.writeFileSync(path.join(dir, 'orin.md'), '---\nid: orin\nname: Custom Orin\n---\nKeep me.\n')
    fs.writeFileSync(path.join(dir, 'cid.md'), OLD_CID)

    await migrateBuiltInFamiliars(dir)

    // Custom name & custom line preserved in migrated pip.md
    const pipRaw = fs.readFileSync(path.join(dir, 'pip.md'), 'utf8')
    expect(pipRaw).toContain('id: pip')
    expect(pipRaw).toContain('name: Frogbot')
    expect(pipRaw).toContain('custom smoke tests before pushing.')

    // Existing destination orin.md was not overwritten
    expect(fs.readFileSync(path.join(dir, 'orin.md'), 'utf8')).toContain('Keep me.')
    expect(fs.existsSync(path.join(dir, 'cid.md'))).toBe(true)
  })

  it('strips both single-line and wrapped check phrases in migrateBuiltInFileContent', () => {
    const singleLine = `---\nid: vivi\nname: Vivi\n---\nKeep the change small, and run the project's checks before you finish. Done.\n`
    const out = migrateBuiltInFileContent('vivi', singleLine)
    expect(out).toContain('Keep the change small. Done.')
    expect(out).not.toContain("project's checks")
  })
})

describe('013_rename_builtin_familiars.sql', () => {
  it('migrates all squad.db tables cleanly and handles primary-key conflicts idempotently', () => {
    const db = new DatabaseSync(':memory:')
    applySqlUpTo(db, '012_')

    // Seed pre-migration rows with old built-in IDs
    db.prepare(
      `INSERT INTO squad_jobs (id, familiar, space_id, trigger, title, brief, branch, state, created_at)
       VALUES ('j1', 'vivi', 's1', '"agent-todo"', 'Fix', 'b', 'vivi/fix', 'done', 1),
              ('j2', 'cid', 's1', '"agent-todo"', 'Plan', 'b', 'cid/plan', 'done', 2),
              ('j3', 'custom', 's1', '"agent-todo"', 'Other', 'b', 'custom/x', 'done', 3)`
    ).run()

    db.prepare(
      `INSERT INTO squad_asks (id, job_id, familiar, kind, ask, raised_by, state, created_at)
       VALUES ('a1', 'j1', 'vivi', 'stuck', '{"kind":"stuck","jobId":"j1","note":"x"}', 'job', 'open', 1),
              ('a2', NULL, NULL, 'route', '{"kind":"route","spaceId":"s1","cardId":"c1","title":"T","options":["vivi","cid"]}', 'host', 'open', 2)`
    ).run()

    db.prepare(
      `INSERT INTO squad_routes (id, space_id, card_id, title, state, familiar, options, created_at, updated_at)
       VALUES ('r1', 's1', 'c1', 'T', 'asked', 'eiko', '["cecil","rydia"]', 1, 1)`
    ).run()

    db.prepare(
      `INSERT INTO squad_pauses (target, at) VALUES ('*', 1), ('vivi', 2), ('pip', 3), ('cid', 4)`
    ).run()

    db.prepare(
      `INSERT INTO squad_handoffs (id, space_id, card_id, familiar, from_job_id, from_label, depth, created_at)
       VALUES ('h1', 's1', 'c1', 'vivi', 'j1', 'WS1-1', 1, 1)`
    ).run()

    db.prepare(
      `INSERT INTO squad_briefs (job_id, familiar, body, at) VALUES ('j2', 'cid', 'Morning!', 1)`
    ).run()

    db.prepare(
      `INSERT INTO squad_schedules (source_id, label, last_slot_at)
       VALUES ('squad:vivi:mon 09:00', 'Monday hygiene', 100),
              ('squad:cid:weekdays 08:00', 'Morning pass', 200),
              ('squad:rydia:fri 16:00', 'Weekly digest', 300)`
    ).run()

    db.prepare(
      `INSERT INTO connector_webhooks (provider, channel_id, familiar, webhook_id, token)
       VALUES ('discord', 'ch1', 'vivi', 'w1', 'tok1'),
              ('discord', 'ch1', 'pip', 'w2', 'tok2'),
              ('discord', 'ch1', 'eiko', 'w3', 'tok3')`
    ).run()

    // Apply migration 013
    const mig013 = Object.entries(squadSql).find(([k]) =>
      k.endsWith('013_rename_builtin_familiars.sql')
    )![1]
    db.exec(mig013)

    const store = new SquadStore(db as unknown as FamiliarDb)
    expect(store.getJob('j1')?.familiar).toBe('pip')
    expect(store.getJob('j2')?.familiar).toBe('orin')
    expect(store.getJob('j3')?.familiar).toBe('custom')

    expect(store.getAsk('a1')?.familiar).toBe('pip')
    expect(store.getAsk('a2')?.ask).toMatchObject({ options: ['pip', 'orin'] })

    const route = store.listRoutes()[0]
    expect(route.familiar).toBe('nora')
    expect(route.options).toEqual(['maren', 'sage'])

    const pauses = store.pauses()
    expect(pauses.squad).toBe(true)
    expect([...pauses.familiars].sort()).toEqual(['orin', 'pip'])

    expect(store.handoffForCard('s1', 'c1')?.familiar).toBe('pip')
    expect(store.briefFor('j2')?.familiar).toBe('orin')

    expect(store.schedules.getScheduleState('squad:pip:mon 09:00')?.lastSlotAt).toBe(100)
    expect(store.schedules.getScheduleState('squad:orin:weekdays 08:00')?.lastSlotAt).toBe(200)
    expect(store.schedules.getScheduleState('squad:sage:fri 16:00')?.lastSlotAt).toBe(300)
    expect(store.schedules.getScheduleState('squad:vivi:mon 09:00')).toBeNull()

    const webhooks = db
      .prepare('SELECT familiar, webhook_id FROM connector_webhooks ORDER BY familiar')
      .all() as Array<{ familiar: string; webhook_id: string }>
    expect(webhooks).toEqual([
      { familiar: 'nora', webhook_id: 'w3' },
      { familiar: 'pip', webhook_id: 'w2' }
    ])

    // Re-running 013 is idempotent
    expect(() => db.exec(mig013)).not.toThrow()
    db.close()
  })
})
