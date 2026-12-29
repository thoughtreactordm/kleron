import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { WorkstreamService } from './WorkstreamService'
import {
  KANBAN_CARDS_DIR,
  KLERON_DIR,
  WORKSTREAMS_FILE,
  WORKSTREAM_STORE_VERSION,
  type GlobalWorkstreamConfig
} from '../../shared/kanban'

describe('WorkstreamService', () => {
  let tmp: string

  /** A service whose global config is a known fixture (not the real settings). */
  const make = (global?: Partial<GlobalWorkstreamConfig>): WorkstreamService => {
    const resolved: GlobalWorkstreamConfig = {
      typeName: 'Workstream',
      typeInitial: 'W',
      numberingModel: 'alpha',
      forceAssignment: false,
      allowProjectOverride: true,
      ...global
    }
    return new WorkstreamService(
      () => tmp,
      () => resolved
    )
  }

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-workstream-'))
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  const storeFile = (): string => path.join(tmp, KLERON_DIR, WORKSTREAMS_FILE)
  const readRaw = (): Record<string, unknown> => JSON.parse(fs.readFileSync(storeFile(), 'utf8'))

  describe('lazy-create', () => {
    it('returns an empty registry without writing the file', () => {
      const svc = make()
      const store = svc.readStore()
      expect(store).toEqual({ version: WORKSTREAM_STORE_VERSION, workstreams: [] })
      expect(svc.listWorkstreams()).toEqual([])
      expect(fs.existsSync(storeFile())).toBe(false)
    })

    it('reports a file it cannot read instead of treating it as missing', () => {
      fs.mkdirSync(storeFile(), { recursive: true })
      expect(() => make().readStore()).toThrow("Couldn't read .kleron/workstreams.json")
    })

    it('creates the file on the first mutation', () => {
      const svc = make()
      svc.createWorkstream({ name: 'Authentication' })
      expect(fs.existsSync(storeFile())).toBe(true)
      expect(readRaw().version).toBe(WORKSTREAM_STORE_VERSION)
    })

    it('throws when no project is open', () => {
      const orphan = new WorkstreamService(() => null)
      expect(() => orphan.createWorkstream({ name: 'X' })).toThrow(/No project is open/)
    })
  })

  describe('tag generation', () => {
    it('alpha — bijective base-26 with rollover (28th = WAB)', () => {
      const svc = make({ numberingModel: 'alpha' })
      const tags = Array.from({ length: 28 }, (_, i) => svc.createWorkstream({ name: `S${i}` }).tag)
      expect(tags[0]).toBe('WA')
      expect(tags[25]).toBe('WZ')
      expect(tags[26]).toBe('WAA')
      expect(tags[27]).toBe('WAB')
    })

    it('integer — W1, W2, …', () => {
      const svc = make({ numberingModel: 'integer' })
      expect(svc.createWorkstream({ name: 'A' }).tag).toBe('W1')
      expect(svc.createWorkstream({ name: 'B' }).tag).toBe('W2')
      expect(svc.createWorkstream({ name: 'C' }).tag).toBe('W3')
    })

    it('decimal — auto major increments; manual minor accepted', () => {
      const svc = make({ numberingModel: 'decimal' })
      expect(svc.createWorkstream({ name: 'A' }).tag).toBe('W1')
      expect(svc.createWorkstream({ name: 'B' }).tag).toBe('W2')
      // The user may pin a manual major.minor subsection.
      const minor = svc.createWorkstream({ name: 'B.4', tag: 'W2.4' })
      expect(minor.tag).toBe('W2.4')
    })

    it('honours a custom typeInitial', () => {
      const svc = make({ numberingModel: 'integer', typeInitial: 'P' })
      expect(svc.createWorkstream({ name: 'Phase one' }).tag).toBe('P1')
    })

    it('rejects a duplicate explicit tag', () => {
      const svc = make({ numberingModel: 'integer' })
      svc.createWorkstream({ name: 'A', tag: 'W1' })
      expect(() => svc.createWorkstream({ name: 'B', tag: 'W1' })).toThrow(/already exists/)
    })

    it('advances monotonically past explicit tags and gaps without backfilling (WS53-13)', () => {
      const svc = make({ numberingModel: 'integer', typeInitial: 'WS' })
      svc.createWorkstream({ name: 'Forty Nine', tag: 'WS49' })
      svc.createWorkstream({ name: 'Fifty Two', tag: 'WS52' })
      // Never backfills WS50 or WS3; advances monotonically to WS53.
      expect(svc.createWorkstream({ name: 'Next' }).tag).toBe('WS53')
    })

    it('never reuses the tag of a deleted latest workstream across alpha, integer, and decimal', () => {
      const intSvc = make({ numberingModel: 'integer', typeInitial: 'WS' })
      const ws1 = intSvc.createWorkstream({ name: 'One' })
      const ws2 = intSvc.createWorkstream({ name: 'Two' })
      expect(ws1.tag).toBe('WS1')
      expect(ws2.tag).toBe('WS2')
      expect(intSvc.removeWorkstream('WS2').removed).toBe(true)
      expect(intSvc.createWorkstream({ name: 'Three' }).tag).toBe('WS3')

      fs.rmSync(storeFile(), { force: true })
      const alphaSvc = make({ numberingModel: 'alpha', typeInitial: 'KLR' })
      expect(alphaSvc.createWorkstream({ name: 'A' }).tag).toBe('KLRA')
      expect(alphaSvc.createWorkstream({ name: 'B' }).tag).toBe('KLRB')
      expect(alphaSvc.removeWorkstream('KLRB').removed).toBe(true)
      expect(alphaSvc.createWorkstream({ name: 'C' }).tag).toBe('KLRC')

      // Decimal numbering respects the major part of a manual minor, like KLR2.4.
      fs.rmSync(storeFile(), { force: true })
      const decSvc = make({ numberingModel: 'decimal', typeInitial: 'KLR' })
      decSvc.createWorkstream({ name: 'One', tag: 'KLR1' })
      decSvc.createWorkstream({ name: 'Two Four', tag: 'KLR2.4' })
      expect(decSvc.createWorkstream({ name: 'Next' }).tag).toBe('KLR3')
    })

    it('guards auto-generated and explicit tags against orphaned board cards referencing deleted tags', () => {
      const boardDir = path.join(tmp, KLERON_DIR, KANBAN_CARDS_DIR)
      fs.mkdirSync(boardDir, { recursive: true })
      fs.writeFileSync(
        path.join(boardDir, '01CARD-orphaned.md'),
        [
          '---',
          'taskId: 01CARD',
          'title: Orphaned card',
          'status: todo',
          'workstream: WS50',
          'workstreamId: WS50-4',
          'order: 0',
          '---',
          ''
        ].join('\n')
      )

      const svc = make({ numberingModel: 'integer', typeInitial: 'WS' })
      svc.createWorkstream({ name: 'Forty Nine', tag: 'WS49' })

      // Auto-gen sees WS50 on board cards and jumps to WS51.
      expect(svc.createWorkstream({ name: 'After Orphan' }).tag).toBe('WS51')

      // Explicit reuse of WS50 is rejected while a board card references it.
      expect(() => svc.createWorkstream({ name: 'Collide', tag: 'WS50' })).toThrow(
        /still referenced by 1 existing board card/
      )
    })

    it('refuses to delete a workstream that still has cards on the board, and scrubs dependsOn on empty delete', () => {
      const svc = make({ numberingModel: 'integer', typeInitial: 'WS' })
      svc.createWorkstream({ name: 'First', tag: 'WS1' })
      svc.createWorkstream({ name: 'Second', tag: 'WS2', dependsOn: ['WS1'] })

      const boardDir = path.join(tmp, KLERON_DIR, KANBAN_CARDS_DIR)
      fs.mkdirSync(boardDir, { recursive: true })
      const cardFile = path.join(boardDir, '01ATTACHED-card.md')
      fs.writeFileSync(
        cardFile,
        '---\ntaskId: 01ATTACHED\ntitle: Attached\nstatus: todo\nworkstream: WS1\norder: 0\n---\n'
      )

      expect(() => svc.removeWorkstream('WS1')).toThrow(/still assigned/)
      expect(svc.hasWorkstream('WS1')).toBe(true)

      // Once cards are removed, delete succeeds, scrubs dependsOn, and preserves nextOrdinal.
      fs.unlinkSync(cardFile)
      expect(svc.removeWorkstream('WS1').removed).toBe(true)
      expect(svc.getWorkstream('WS2')?.dependsOn).toBeUndefined()
      expect(svc.createWorkstream({ name: 'Third' }).tag).toBe('WS3')
    })
  })

  describe('counter allocation', () => {
    it('mints sequential static ids and persists the counter', () => {
      const svc = make({ numberingModel: 'integer' })
      svc.createWorkstream({ name: 'A', tag: 'W1' })
      expect(svc.allocateCardId('W1')).toBe('W1-1')
      expect(svc.allocateCardId('W1')).toBe('W1-2')
      expect(svc.getWorkstream('W1')?.cardCounter).toBe(2)
    })

    it('re-sequences on reassign without reusing the source counter', () => {
      const svc = make({ numberingModel: 'integer' })
      svc.createWorkstream({ name: 'A', tag: 'W1' })
      svc.createWorkstream({ name: 'B', tag: 'W2' })
      expect(svc.allocateCardId('W1')).toBe('W1-1')
      expect(svc.allocateCardId('W1')).toBe('W1-2')
      // Reassign a card to W2 — pulls W2's next counter.
      expect(svc.allocateCardId('W2')).toBe('W2-1')
      // W1's counter is untouched; its next allocation is W1-3 (never reuses 1/2).
      expect(svc.allocateCardId('W1')).toBe('W1-3')
      expect(svc.getWorkstream('W1')?.cardCounter).toBe(3)
      expect(svc.getWorkstream('W2')?.cardCounter).toBe(1)
    })

    it('throws when allocating against an unknown workstream', () => {
      const svc = make()
      expect(() => svc.allocateCardId('WZ')).toThrow(/No workstream found/)
    })
  })

  describe('config resolution', () => {
    const projectConfig = {
      typeName: 'Phase',
      typeInitial: 'P',
      numberingModel: 'integer' as const,
      forceAssignment: true
    }

    it('project config wins when override is allowed and present', () => {
      const svc = make({ allowProjectOverride: true })
      svc.setProjectConfig(projectConfig)
      expect(svc.getSnapshot().config).toEqual(projectConfig)
      expect(svc.getSnapshot().projectOverrideActive).toBe(true)
    })

    it('global defaults win when override is locked, even with a stored config', () => {
      const svc = make({ allowProjectOverride: false, typeInitial: 'W', numberingModel: 'alpha' })
      svc.setProjectConfig(projectConfig)
      const cfg = svc.getSnapshot().config
      expect(cfg.typeInitial).toBe('W')
      expect(cfg.numberingModel).toBe('alpha')
      expect(Object.prototype.hasOwnProperty.call(cfg, 'allowProjectOverride')).toBe(false)
      expect(svc.getSnapshot().projectOverrideActive).toBe(false)
    })

    it('global defaults apply when no project config is stored', () => {
      const svc = make({ typeInitial: 'W', numberingModel: 'alpha' })
      expect(svc.getSnapshot().config.typeInitial).toBe('W')
      expect(svc.getSnapshot().projectOverrideActive).toBe(false)
    })

    it('clearing the project config falls back to global defaults', () => {
      const svc = make({ allowProjectOverride: true })
      svc.setProjectConfig(projectConfig)
      svc.setProjectConfig(null)
      expect(Object.prototype.hasOwnProperty.call(readRaw(), 'config')).toBe(false)
      expect(svc.getSnapshot().config.typeInitial).toBe('W')
      expect(svc.getSnapshot().projectOverrideActive).toBe(false)
    })

    it('merges a partial project config over global defaults and follows global changes for unset fields', () => {
      const global: GlobalWorkstreamConfig = {
        typeName: 'Workstream',
        typeInitial: 'W',
        numberingModel: 'alpha',
        forceAssignment: false,
        allowProjectOverride: true
      }
      const svc = new WorkstreamService(
        () => tmp,
        () => ({ ...global })
      )

      svc.setProjectConfig({ typeInitial: 'WS', numberingModel: 'integer' })
      expect(readRaw().config).toEqual({ typeInitial: 'WS', numberingModel: 'integer' })
      expect(svc.getSnapshot().config).toEqual({
        typeName: 'Workstream',
        typeInitial: 'WS',
        numberingModel: 'integer',
        forceAssignment: false
      })
      expect(svc.getSnapshot().projectConfig).toEqual({
        typeInitial: 'WS',
        numberingModel: 'integer'
      })
      expect(svc.getSnapshot().projectOverrideActive).toBe(true)
      expect(svc.createWorkstream({ name: 'Auth' }).tag).toBe('WS1')

      // Updating a non-overridden global field flows through immediately.
      global.typeName = 'Epic'
      global.forceAssignment = true
      expect(svc.getSnapshot().config).toEqual({
        typeName: 'Epic',
        typeInitial: 'WS',
        numberingModel: 'integer',
        forceAssignment: true
      })
    })

    it('drops fields matching global and resets empty/whitespace text fields on write', () => {
      const svc = make({
        typeName: 'Workstream',
        typeInitial: 'W',
        numberingModel: 'alpha',
        forceAssignment: false
      })

      svc.setProjectConfig({
        typeName: 'Workstream',
        typeInitial: '  WS  ',
        numberingModel: 'alpha',
        forceAssignment: false
      })
      expect(readRaw().config).toEqual({ typeInitial: 'WS' })
      expect(svc.getSnapshot().projectOverrideActive).toBe(true)

      // Empty/whitespace initial resets and removes config completely when nothing else is set.
      svc.setProjectConfig({ typeInitial: '   ', typeName: '  ' })
      expect(Object.prototype.hasOwnProperty.call(readRaw(), 'config')).toBe(false)
      expect(svc.getSnapshot().projectOverrideActive).toBe(false)
      expect(svc.getSnapshot().projectConfig).toBeUndefined()
    })

    it('migrates a legacy v1 full-config file by dropping fields equal to global while keeping effective values', () => {
      fs.mkdirSync(path.dirname(storeFile()), { recursive: true })
      fs.writeFileSync(
        storeFile(),
        JSON.stringify(
          {
            version: 1,
            config: {
              typeName: 'Workstream',
              typeInitial: 'WS',
              numberingModel: 'integer',
              forceAssignment: false
            },
            workstreams: [{ tag: 'WS1', name: 'First', order: 0, cardCounter: 2 }]
          },
          null,
          2
        )
      )

      const svc = make({
        typeName: 'Workstream',
        typeInitial: 'W',
        numberingModel: 'alpha',
        forceAssignment: false
      })

      const snap = svc.getSnapshot()
      expect(snap.version).toBe(WORKSTREAM_STORE_VERSION)
      expect(snap.config).toEqual({
        typeName: 'Workstream',
        typeInitial: 'WS',
        numberingModel: 'integer',
        forceAssignment: false
      })
      expect(snap.projectConfig).toEqual({ typeInitial: 'WS', numberingModel: 'integer' })
      expect(snap.projectOverrideActive).toBe(true)

      // Migrated file on disk only keeps the fields that differed from global.
      expect(readRaw().version).toBe(WORKSTREAM_STORE_VERSION)
      expect(readRaw().config).toEqual({ typeInitial: 'WS', numberingModel: 'integer' })
    })

    it('migrates a legacy v1 full-config file whose fields all equal global to no override', () => {
      fs.mkdirSync(path.dirname(storeFile()), { recursive: true })
      fs.writeFileSync(
        storeFile(),
        JSON.stringify(
          {
            version: 1,
            config: {
              typeName: 'Workstream',
              typeInitial: 'W',
              numberingModel: 'alpha',
              forceAssignment: false
            },
            workstreams: []
          },
          null,
          2
        )
      )

      const svc = make()
      const snap = svc.getSnapshot()
      expect(snap.version).toBe(WORKSTREAM_STORE_VERSION)
      expect(snap.projectOverrideActive).toBe(false)
      expect(snap.projectConfig).toBeUndefined()
      expect(Object.prototype.hasOwnProperty.call(readRaw(), 'config')).toBe(false)
    })

    it('rejects invalid partial config fields in setProjectConfig', () => {
      const svc = make()
      expect(() => svc.setProjectConfig({ numberingModel: 'bogus' as 'alpha' })).toThrow(
        /Invalid workstream config/
      )
    })

    it('derives default typeInitial from space display name, falling back to folder basename then W (WS53-13)', () => {
      const namedDir = path.join(tmp, 'kleron-site')
      fs.mkdirSync(namedDir, { recursive: true })

      // 1. Space display name wins over folder basename when global typeInitial is blank (auto).
      const withSpaceName = new WorkstreamService(
        () => namedDir,
        () => ({
          typeName: 'Workstream',
          typeInitial: '',
          numberingModel: 'integer',
          forceAssignment: false,
          allowProjectOverride: true
        }),
        () => 'North Star Core'
      )
      expect(withSpaceName.getSnapshot().config.typeInitial).toBe('NSC')
      expect(withSpaceName.createWorkstream({ name: 'Init' }).tag).toBe('NSC1')

      // 2. Folder basename used when no space display name is registered.
      const fromFolder = new WorkstreamService(
        () => namedDir,
        () => ({
          typeName: 'Workstream',
          typeInitial: '',
          numberingModel: 'integer',
          forceAssignment: false,
          allowProjectOverride: true
        })
      )
      expect(fromFolder.getSnapshot().config.typeInitial).toBe('KS')

      // 3. Explicit project override still wins over auto-derived default.
      fromFolder.setProjectConfig({ typeInitial: 'SITE' })
      expect(fromFolder.getSnapshot().config.typeInitial).toBe('SITE')
      // Setting override equal to the derived default drops the override.
      fromFolder.setProjectConfig({ typeInitial: 'KS' })
      expect(fromFolder.getSnapshot().projectConfig).toBeUndefined()
      expect(fromFolder.getSnapshot().config.typeInitial).toBe('KS')

      // 4. Symbol/numeric-only folder name falls back to 'W'.
      const numericDir = path.join(tmp, '12345')
      fs.mkdirSync(numericDir, { recursive: true })
      const fallbackSvc = new WorkstreamService(
        () => numericDir,
        () => ({
          typeName: 'Workstream',
          typeInitial: '',
          numberingModel: 'alpha',
          forceAssignment: false,
          allowProjectOverride: true
        })
      )
      expect(fallbackSvc.getSnapshot().config.typeInitial).toBe('W')
    })
  })

  describe('CRUD + round-trip', () => {
    it('round-trips a created workstream through disk', () => {
      const svc = make({ numberingModel: 'integer' })
      const created = svc.createWorkstream({
        name: 'Authentication',
        description: 'Login + sessions',
        color: 'blue',
        dependsOn: ['W9', 'W9', '  '] // de-duped + trimmed
      })
      // A fresh service instance re-reads the same file.
      const fresh = make({ numberingModel: 'integer' })
      const fetched = fresh.getWorkstream(created.tag)
      expect(fetched).toEqual({
        tag: 'W1',
        name: 'Authentication',
        description: 'Login + sessions',
        color: 'blue',
        order: 0,
        cardCounter: 0,
        dependsOn: ['W9']
      })
    })

    it('keeps an integration branch through disk, and an empty one clears it', () => {
      const svc = make({ numberingModel: 'integer' })
      const ws = svc.createWorkstream({ name: 'A', integrationBranch: ' ws1/integration ' })
      expect(make({ numberingModel: 'integer' }).getWorkstream(ws.tag)?.integrationBranch).toBe(
        'ws1/integration'
      )
      svc.updateWorkstream(ws.tag, { integrationBranch: '0-28-0/integration' })
      expect(svc.getWorkstream(ws.tag)?.integrationBranch).toBe('0-28-0/integration')
      svc.updateWorkstream(ws.tag, { integrationBranch: '' })
      expect(svc.getWorkstream(ws.tag)).not.toHaveProperty('integrationBranch')
    })

    it('keeps a spec doc name through disk, and an empty one clears it', () => {
      const svc = make({ numberingModel: 'integer' })
      const ws = svc.createWorkstream({ name: 'A', spec: ' spec-spec-to-ship ' })
      expect(make({ numberingModel: 'integer' }).getWorkstream(ws.tag)?.spec).toBe(
        'spec-spec-to-ship'
      )
      svc.updateWorkstream(ws.tag, { spec: 'spec-hub' })
      expect(svc.getWorkstream(ws.tag)?.spec).toBe('spec-hub')
      svc.updateWorkstream(ws.tag, { spec: '' })
      expect(make({ numberingModel: 'integer' }).getWorkstream(ws.tag)).not.toHaveProperty('spec')
    })

    it('keeps a ticketKey through disk, and an empty one clears it', () => {
      const svc = make({ numberingModel: 'integer' })
      const ws = svc.createWorkstream({ name: 'Story', ticketKey: ' PROJ-123 ' })
      expect(make({ numberingModel: 'integer' }).getWorkstream(ws.tag)?.ticketKey).toBe('PROJ-123')
      svc.updateWorkstream(ws.tag, { ticketKey: 'PROJ-456' })
      expect(svc.getWorkstream(ws.tag)?.ticketKey).toBe('PROJ-456')
      svc.updateWorkstream(ws.tag, { ticketKey: '' })
      expect(make({ numberingModel: 'integer' }).getWorkstream(ws.tag)).not.toHaveProperty(
        'ticketKey'
      )
    })

    it('assigns ascending order to new workstreams', () => {
      const svc = make({ numberingModel: 'integer' })
      expect(svc.createWorkstream({ name: 'A' }).order).toBe(0)
      expect(svc.createWorkstream({ name: 'B' }).order).toBe(1)
    })

    it('patches mutable fields and clears removable ones', () => {
      const svc = make({ numberingModel: 'integer' })
      const ws = svc.createWorkstream({ name: 'A', description: 'old', color: 'red' })
      const updated = svc.updateWorkstream(ws.tag, {
        name: 'Renamed',
        description: '',
        color: 'green',
        order: 5
      })
      expect(updated.name).toBe('Renamed')
      expect(updated.color).toBe('green')
      expect(updated.order).toBe(5)
      expect(Object.prototype.hasOwnProperty.call(updated, 'description')).toBe(false)
    })

    it('throws when updating a missing workstream', () => {
      const svc = make()
      expect(() => svc.updateWorkstream('WZ', { name: 'X' })).toThrow(/No workstream found/)
    })

    it('deletes a workstream and reports missing ones', () => {
      const svc = make({ numberingModel: 'integer' })
      const ws = svc.createWorkstream({ name: 'A' })
      expect(svc.removeWorkstream(ws.tag).removed).toBe(true)
      expect(svc.getWorkstream(ws.tag)).toBeNull()
      expect(svc.removeWorkstream('nope').removed).toBe(false)
    })

    it('sorts workstreams by order on read', () => {
      const svc = make({ numberingModel: 'integer' })
      const a = svc.createWorkstream({ name: 'A' }) // order 0
      const b = svc.createWorkstream({ name: 'B' }) // order 1
      svc.updateWorkstream(a.tag, { order: 10 })
      expect(svc.listWorkstreams().map((w) => w.tag)).toEqual([b.tag, a.tag])
    })

    it('throws on invalid JSON', () => {
      fs.mkdirSync(path.dirname(storeFile()), { recursive: true })
      fs.writeFileSync(storeFile(), '{ not json')
      expect(() => make().readStore()).toThrow(/not valid JSON/)
    })
  })

  describe('ticket binding & ticketKey sync', () => {
    it('persists Workstream.ticket through disk, syncs ticketKey, and strips extra snapshot fields', () => {
      const svc = make({ numberingModel: 'integer' })
      const rawTicketWithExtras = {
        provider: 'jira' as const,
        key: ' PROJ-123 ',
        url: ' https://acme.atlassian.net/browse/PROJ-123 ',
        lastFetchedAt: ' 2026-12-05T10:00:00.000Z ',
        hasDrift: true,
        // Extra snapshot fields must never be written into workstreams.json
        description: 'Huge markdown snapshot body',
        subtasks: [{ key: 'PROJ-124', title: 'Child', statusCategory: 'todo' }]
      }
      const created = svc.createWorkstream({
        name: 'Pagination',
        ticket: rawTicketWithExtras
      })

      expect(created.ticketKey).toBe('PROJ-123')
      expect(created.ticket).toEqual({
        provider: 'jira',
        key: 'PROJ-123',
        url: 'https://acme.atlassian.net/browse/PROJ-123',
        lastFetchedAt: '2026-12-05T10:00:00.000Z',
        hasDrift: true
      })

      // Verify disk JSON contains no snapshot fields and round-trips identically
      const onDisk = (readRaw().workstreams as Array<Record<string, unknown>>)[0]
      expect(onDisk.ticket).toEqual(created.ticket)
      expect(onDisk.ticket).not.toHaveProperty('description')
      expect(onDisk.ticket).not.toHaveProperty('subtasks')
      expect(make({ numberingModel: 'integer' }).getWorkstream(created.tag)).toEqual(created)
    })

    it('syncs ticketKey on bind/rebind and clears ticketKey on unbind only when it matches', () => {
      const svc = make({ numberingModel: 'integer' })
      const ws = svc.createWorkstream({ name: 'Checkout' })

      // Binding sets ticketKey automatically
      const bound = svc.updateWorkstream(ws.tag, {
        ticket: {
          provider: 'github',
          key: 'acme/app#42',
          url: 'https://github.com/acme/app/issues/42'
        }
      })
      expect(bound.ticketKey).toBe('acme/app#42')

      // Unbinding clears ticketKey when it matched the bound ticket's key
      const unbound = svc.updateWorkstream(ws.tag, { ticket: null })
      expect(unbound).not.toHaveProperty('ticket')
      expect(unbound).not.toHaveProperty('ticketKey')

      // Bind again, then customize ticketKey manually
      svc.updateWorkstream(ws.tag, {
        ticket: {
          provider: 'linear',
          key: 'ENG-88',
          url: 'https://linear.app/acme/issue/ENG-88'
        }
      })
      svc.updateWorkstream(ws.tag, { ticketKey: 'CUSTOM-9' })

      // Refreshing the same ticket preserves the custom ticketKey
      const refreshed = svc.updateWorkstream(ws.tag, {
        ticket: {
          provider: 'linear',
          key: 'ENG-88',
          url: 'https://linear.app/acme/issue/ENG-88',
          lastFetchedAt: '2026-12-05T12:00:00.000Z',
          hasDrift: false
        }
      })
      expect(refreshed.ticketKey).toBe('CUSTOM-9')
      expect(refreshed.ticket).not.toHaveProperty('hasDrift')

      // Unbinding preserves custom ticketKey because it didn't match ENG-88
      const unboundCustom = svc.updateWorkstream(ws.tag, { ticket: null })
      expect(unboundCustom).not.toHaveProperty('ticket')
      expect(unboundCustom.ticketKey).toBe('CUSTOM-9')
    })

    it('rejects invalid ticket bindings on create and update', () => {
      const svc = make({ numberingModel: 'integer' })
      expect(() =>
        svc.createWorkstream({
          name: 'Bad',
          ticket: { provider: 'jira', key: '', url: 'https://acme.atlassian.net/browse/X-1' }
        })
      ).toThrow(/Invalid workstream ticket binding/)

      const ws = svc.createWorkstream({ name: 'Good' })
      expect(() =>
        svc.updateWorkstream(ws.tag, {
          ticket: {
            provider: 'bogus' as 'jira',
            key: 'X-1',
            url: 'https://example.com/X-1'
          }
        })
      ).toThrow(/Invalid workstream ticket binding/)
    })
  })
})
