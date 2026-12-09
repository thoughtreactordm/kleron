import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { KanbanService } from './KanbanService'
import { WikiService } from './WikiService'
import { WorkstreamService } from './WorkstreamService'
import { WorkstreamLifecycleService } from './workstreamLifecycle'
import { KANBAN_CARDS_DIR, KLERON_DIR } from '../../shared/kanban'
import { WIKI_DIR } from '../../shared/wiki'

describe('WorkstreamLifecycleService (WS53-16)', () => {
  let tmp: string
  let workstreams: WorkstreamService
  let kanban: KanbanService
  let wiki: WikiService
  let deleteTrackerSnapshot: ReturnType<typeof vi.fn<(tag: string) => void>>
  let pruneCollapsedStream: ReturnType<typeof vi.fn<(tag: string) => void>>
  let lifecycle: WorkstreamLifecycleService

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-ws-lifecycle-'))
    workstreams = new WorkstreamService(
      () => tmp,
      () => ({
        typeName: 'Workstream',
        typeInitial: 'WS',
        numberingModel: 'integer',
        forceAssignment: false,
        allowProjectOverride: true
      })
    )
    kanban = new KanbanService(() => tmp, workstreams)
    wiki = new WikiService(() => tmp)
    deleteTrackerSnapshot = vi.fn<(tag: string) => void>()
    pruneCollapsedStream = vi.fn<(tag: string) => void>()
    lifecycle = new WorkstreamLifecycleService({
      workstreams,
      kanban,
      wiki,
      deleteTrackerSnapshot,
      pruneCollapsedStream
    })
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  const boardArchDir = (): string => path.join(tmp, KLERON_DIR, KANBAN_CARDS_DIR, '.arch')
  const wikiArchDir = (): string => path.join(tmp, WIKI_DIR, '.arch')

  describe('retireWorkstream', () => {
    it('archives done cards to .arch/, scrubs dependsOn & workstreamDependsOn, cleans side state, and preserves monotonic numbering', async () => {
      const ws1 = workstreams.createWorkstream({ name: 'Old Release' }) // WS1
      const ws2 = workstreams.createWorkstream({ name: 'Next Release', dependsOn: [ws1.tag] }) // WS2
      expect(ws1.tag).toBe('WS1')
      expect(ws2.tag).toBe('WS2')

      const doneA = await kanban.createCard({ title: 'Ship A', status: 'done', workstream: 'WS1' })
      const doneB = await kanban.createCard({ title: 'Ship B', status: 'done', workstream: 'WS1' })
      const dependentCard = await kanban.createCard({
        title: 'Follow-up',
        status: 'todo',
        workstream: 'WS2',
        workstreamDependsOn: ['WS1', 'WS2']
      })

      const result = await lifecycle.retireWorkstream('WS1')

      expect(result).toEqual({
        tag: 'WS1',
        archivedDoneCards: 2,
        handledOpenCards: 0,
        specArchived: false,
        scrubbedWorkstreams: 1,
        scrubbedCards: 1
      })

      // Done cards moved to .kleron/board/.arch/ and gone from active board listings.
      expect(await kanban.getCard(doneA.taskId)).toBeNull()
      expect(await kanban.getCard(doneB.taskId)).toBeNull()
      expect(fs.readdirSync(boardArchDir())).toHaveLength(2)

      // Workstream removed from active registry and scrubbed from remaining dependsOn[].
      expect(workstreams.listWorkstreams().map((w) => w.tag)).toEqual(['WS2'])
      expect(workstreams.getWorkstream('WS2')?.dependsOn).toBeUndefined()

      // Remaining card's workstreamDependsOn scrubbed without touching other deps.
      expect((await kanban.getCard(dependentCard.taskId))?.workstreamDependsOn).toEqual(['WS2'])

      // Tracker snapshot + collapsed stream cleaned up.
      expect(deleteTrackerSnapshot).toHaveBeenCalledWith('WS1')
      expect(pruneCollapsedStream).toHaveBeenCalledWith('WS1')

      // Retiring the highest stream also never recycles its tag.
      const doneNext = await kanban.createCard({
        title: 'Finish WS2',
        status: 'done',
        workstream: 'WS2'
      })
      await kanban.updateCard(dependentCard.taskId, { status: 'done' })
      await lifecycle.retireWorkstream('WS2')
      expect(await kanban.getCard(doneNext.taskId)).toBeNull()
      expect(workstreams.createWorkstream({ name: 'Fresh' }).tag).toBe('WS3')
    })

    it('rejects retiring a stream with open cards when no openCards strategy is provided', async () => {
      workstreams.createWorkstream({ name: 'Active' }) // WS1
      const open = await kanban.createCard({
        title: 'WIP',
        status: 'in-progress',
        workstream: 'WS1'
      })
      const done = await kanban.createCard({ title: 'Done', status: 'done', workstream: 'WS1' })

      await expect(lifecycle.retireWorkstream('WS1')).rejects.toThrow(/open card remains/)

      // Nothing was mutated on failure.
      expect(workstreams.hasWorkstream('WS1')).toBe(true)
      expect(await kanban.getCard(open.taskId)).not.toBeNull()
      expect(await kanban.getCard(done.taskId)).not.toBeNull()
      expect(fs.existsSync(boardArchDir())).toBe(false)
    })

    it('honors reassign strategy for open cards while archiving done cards', async () => {
      workstreams.createWorkstream({ name: 'Source' }) // WS1
      workstreams.createWorkstream({ name: 'Target' }) // WS2
      const done = await kanban.createCard({ title: 'Finished', status: 'done', workstream: 'WS1' })
      const open = await kanban.createCard({
        title: 'Still Open',
        status: 'todo',
        workstream: 'WS1'
      })

      const res = await lifecycle.retireWorkstream('WS1', {
        openCards: 'reassign',
        reassignTo: 'WS2'
      })

      expect(res.archivedDoneCards).toBe(1)
      expect(res.handledOpenCards).toBe(1)
      expect(res.openCardsStrategy).toBe('reassign')
      expect(res.reassignedTo).toBe('WS2')

      expect(await kanban.getCard(done.taskId)).toBeNull()
      const moved = await kanban.getCard(open.taskId)
      expect(moved?.workstream).toBe('WS2')
      expect(moved?.workstreamId).toBe('WS2-1')
    })

    it('honors unassign strategy for open cards while archiving done cards', async () => {
      workstreams.createWorkstream({ name: 'Source' }) // WS1
      const done = await kanban.createCard({ title: 'Finished', status: 'done', workstream: 'WS1' })
      const open = await kanban.createCard({
        title: 'Backlog',
        status: 'backlog',
        workstream: 'WS1'
      })

      const res = await lifecycle.retireWorkstream('WS1', { openCards: 'unassign' })

      expect(res.archivedDoneCards).toBe(1)
      expect(res.handledOpenCards).toBe(1)
      expect(res.openCardsStrategy).toBe('unassign')
      expect(await kanban.getCard(done.taskId)).toBeNull()

      const unassigned = await kanban.getCard(open.taskId)
      expect(unassigned?.workstream).toBeUndefined()
      expect(unassigned?.workstreamId).toBeUndefined()
    })

    it('honors archive strategy for open cards, moving both done and open cards to .arch/', async () => {
      workstreams.createWorkstream({ name: 'Source' }) // WS1
      const done = await kanban.createCard({ title: 'Finished', status: 'done', workstream: 'WS1' })
      const open = await kanban.createCard({ title: 'Dropped', status: 'todo', workstream: 'WS1' })

      const res = await lifecycle.retireWorkstream('WS1', { openCards: 'archive' })

      expect(res.archivedDoneCards).toBe(1)
      expect(res.handledOpenCards).toBe(1)
      expect(res.openCardsStrategy).toBe('archive')
      expect(await kanban.getCard(done.taskId)).toBeNull()
      expect(await kanban.getCard(open.taskId)).toBeNull()
      expect(fs.readdirSync(boardArchDir())).toHaveLength(2)
    })

    it('archives an unshared linked spec when archiveSpec is true, and skips archiving a shared spec', async () => {
      await wiki.create({ name: 'spec-solo', title: 'Solo Spec', body: '# Solo' })
      await wiki.create({ name: 'spec-shared', title: 'Shared Spec', body: '# Shared' })

      workstreams.createWorkstream({ name: 'Solo Stream', spec: 'spec-solo' }) // WS1
      workstreams.createWorkstream({ name: 'Shared A', spec: 'spec-shared' }) // WS2
      workstreams.createWorkstream({ name: 'Shared B', spec: 'spec-shared' }) // WS3

      // Unshared spec archived to .kleron/wiki/.arch/.
      const soloRes = await lifecycle.retireWorkstream('WS1', { archiveSpec: true })
      expect(soloRes.specArchived).toBe(true)
      expect(await wiki.read('spec-solo')).toBeNull()
      expect(fs.readdirSync(wikiArchDir())).toContain('spec-solo.md')

      // Shared spec is skipped and remains active in the wiki.
      const sharedRes = await lifecycle.retireWorkstream('WS2', { archiveSpec: true })
      expect(sharedRes.specArchived).toBe(false)
      expect(sharedRes.specSkippedReason).toBe('shared')
      expect(await wiki.read('spec-shared')).not.toBeNull()
      expect(fs.readdirSync(wikiArchDir())).not.toContain('spec-shared.md')
    })
  })

  describe('guarded deleteWorkstream', () => {
    it('deletes an empty workstream cleanly, scrubs references, and never recycles its tag', async () => {
      workstreams.createWorkstream({ name: 'Empty' }) // WS1
      workstreams.createWorkstream({ name: 'Keeper', dependsOn: ['WS1'] }) // WS2
      const card = await kanban.createCard({
        title: 'Depends on empty',
        workstream: 'WS2',
        workstreamDependsOn: ['WS1']
      })

      expect(await lifecycle.deleteWorkstream('WS1')).toBe(true)
      expect(workstreams.hasWorkstream('WS1')).toBe(false)
      expect(workstreams.getWorkstream('WS2')?.dependsOn).toBeUndefined()
      expect((await kanban.getCard(card.taskId))?.workstreamDependsOn).toBeUndefined()
      expect(deleteTrackerSnapshot).toHaveBeenCalledWith('WS1')
      expect(pruneCollapsedStream).toHaveBeenCalledWith('WS1')

      // Delete the highest stream too — next stream advances to WS3, never reuses WS2.
      await kanban.updateCard(card.taskId, { workstream: '' })
      expect(await lifecycle.deleteWorkstream('WS2')).toBe(true)
      expect(workstreams.createWorkstream({ name: 'New' }).tag).toBe('WS3')
    })

    it('refuses silent orphaning when a stream has cards unless a card strategy is provided', async () => {
      workstreams.createWorkstream({ name: 'NonEmpty' }) // WS1
      const card = await kanban.createCard({ title: 'Attached', workstream: 'WS1' })

      await expect(lifecycle.deleteWorkstream('WS1')).rejects.toThrow(/still assigned/)
      expect(workstreams.hasWorkstream('WS1')).toBe(true)
      expect((await kanban.getCard(card.taskId))?.workstream).toBe('WS1')
    })

    it('honors unassign, reassign, archive, and delete strategies on non-empty workstreams', async () => {
      workstreams.createWorkstream({ name: 'Target' }) // WS1
      workstreams.createWorkstream({ name: 'UnassignMe' }) // WS2
      workstreams.createWorkstream({ name: 'ReassignMe' }) // WS3
      workstreams.createWorkstream({ name: 'ArchiveMe' }) // WS4
      workstreams.createWorkstream({ name: 'DeleteMe' }) // WS5

      const c2 = await kanban.createCard({ title: 'C2', workstream: 'WS2' })
      const c3 = await kanban.createCard({ title: 'C3', workstream: 'WS3' })
      const c4 = await kanban.createCard({ title: 'C4', workstream: 'WS4' })
      const c5 = await kanban.createCard({ title: 'C5', workstream: 'WS5' })

      expect(await lifecycle.deleteWorkstream('WS2', { cards: 'unassign' })).toBe(true)
      expect((await kanban.getCard(c2.taskId))?.workstream).toBeUndefined()

      expect(
        await lifecycle.deleteWorkstream('WS3', { cards: 'reassign', reassignTo: 'WS1' })
      ).toBe(true)
      expect((await kanban.getCard(c3.taskId))?.workstream).toBe('WS1')
      expect((await kanban.getCard(c3.taskId))?.workstreamId).toBe('WS1-1')

      expect(await lifecycle.deleteWorkstream('WS4', { cards: 'archive' })).toBe(true)
      expect(await kanban.getCard(c4.taskId)).toBeNull()
      expect(fs.readdirSync(boardArchDir())).toHaveLength(1)

      expect(await lifecycle.deleteWorkstream('WS5', { cards: 'delete' })).toBe(true)
      expect(await kanban.getCard(c5.taskId)).toBeNull()
      // Hard delete did not add a second file to .arch/.
      expect(fs.readdirSync(boardArchDir())).toHaveLength(1)
    })
  })
})
