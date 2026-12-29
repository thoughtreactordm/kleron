import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  protocol: {
    registerSchemesAsPrivileged: vi.fn(),
    isProtocolHandled: vi.fn(() => false),
    handle: vi.fn()
  }
}))

import { setDiagnosticsSink } from '../../../diagnostics/record'
import { openSquadStore } from '../../__tests__/squadDbHarness'
import { FamiliarLibraryService } from '../FamiliarLibraryService'
import type { FamiliarDb } from '../SquadStore'
import { WikiService } from '../../../services/WikiService'
import { ArtifactStoreService } from '../../../services/artifacts/ArtifactStoreService'
import {
  serveArtifactRequest,
  setExtraArtifactStoresProvider
} from '../../../services/artifacts/artifactProtocol'
import { jobBrief, libraryIndexSection, withSection } from '../jobBrief'
import { threadSteer } from '../squadThreads'
import type { Familiar } from '../../../../shared/familiar/squad'

function makeFamiliar(id = 'vivi'): Familiar {
  return {
    id,
    name: 'Vivi',
    avatar: { species: 'cat', color: 'slate' },
    outcome: 'Ship clean fixes',
    triggers: [],
    on: true,
    agent: null,
    playbook: 'Be concise.'
  }
}

describe('FamiliarLibraryService & migration 017', () => {
  let tmpDir: string
  let personalBaseDir: string
  let spaceADir: string
  let spaceBDir: string
  let opened: ReturnType<typeof openSquadStore>
  let nowMs: number
  let service: FamiliarLibraryService

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-fam-lib-'))
    personalBaseDir = path.join(tmpDir, 'userData', 'squad', 'library')
    spaceADir = path.join(tmpDir, 'space-a')
    spaceBDir = path.join(tmpDir, 'space-b')
    fs.mkdirSync(spaceADir, { recursive: true })
    fs.mkdirSync(spaceBDir, { recursive: true })

    opened = openSquadStore()
    nowMs = 1_700_000_000_000
    service = new FamiliarLibraryService({
      db: opened.db as unknown as FamiliarDb,
      personalBaseDir,
      spaceRoot: (spaceId) =>
        spaceId === 'space-a' ? spaceADir : spaceId === 'space-b' ? spaceBDir : null,
      now: () => ++nowMs
    })
  })

  afterEach(() => {
    setExtraArtifactStoresProvider(null)
    opened.db.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('enforces uniqueness for NULL space_id (personal scope) via idx_familiar_library_unique', () => {
    const insert = opened.db.prepare(
      `INSERT INTO familiar_library_items
         (id, familiar_id, scope, space_id, kind, ref_key, title, summary, tags_json, pinned, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '', '[]', 0, 1, 1)`
    )

    insert.run('id-1', 'vivi', 'personal', null, 'wiki', 'release-notes', 'Release Notes')

    // Duplicate personal item (NULL space_id) for same familiar/kind/ref_key MUST fail.
    expect(() =>
      insert.run('id-2', 'vivi', 'personal', null, 'wiki', 'release-notes', 'Duplicate')
    ).toThrow(/UNIQUE/i)

    // Different familiar, different kind, or space-scoped with same ref_key are allowed.
    expect(() =>
      insert.run('id-3', 'orin', 'personal', null, 'wiki', 'release-notes', 'Orin Copy')
    ).not.toThrow()
    expect(() =>
      insert.run('id-4', 'vivi', 'space', 'space-a', 'wiki', 'release-notes', 'Space A Copy')
    ).not.toThrow()
    expect(() =>
      insert.run('id-5', 'vivi', 'space', 'space-b', 'wiki', 'release-notes', 'Space B Copy')
    ).not.toThrow()
  })

  it('stores personal wikis and artifacts under <personalBaseDir>/<familiarId>/{wiki,artifacts} and serves kleron-artifact://', async () => {
    const wikiSaved = await service.save({
      familiarId: 'vivi',
      scope: 'personal',
      kind: 'wiki',
      refKey: 'triage-checklist',
      title: 'Triage Checklist',
      body: '# Steps\n- Reproduce\n- Fix',
      summary: 'Weekly bug triage guide',
      tags: ['triage', 'process']
    })

    expect(wikiSaved.created).toBe(true)
    expect(wikiSaved.item.spaceId).toBeNull()
    expect(wikiSaved.item.refKey).toBe('triage-checklist')

    const wikiFile = path.join(personalBaseDir, 'vivi', 'wiki', 'triage-checklist.md')
    expect(fs.existsSync(wikiFile)).toBe(true)
    const rawWiki = fs.readFileSync(wikiFile, 'utf8')
    expect(rawWiki).toContain('title: Triage Checklist')
    expect(rawWiki).toContain('managedBy: vivi')

    const artSaved = await service.save({
      familiarId: 'vivi',
      scope: 'personal',
      kind: 'artifact',
      title: 'Latency Chart',
      body: '<html><body><h1>Latency</h1></body></html>',
      artifactType: 'html',
      summary: 'Interactive chart'
    })

    expect(artSaved.created).toBe(true)
    expect(artSaved.version).toBe(1)
    const artDir = path.join(personalBaseDir, 'vivi', 'artifacts', artSaved.item.refKey)
    expect(fs.existsSync(path.join(artDir, 'meta.json'))).toBe(true)
    expect(fs.existsSync(path.join(artDir, 'v1.html'))).toBe(true)

    setExtraArtifactStoresProvider(() => service.personalArtifactStores())
    const emptyPrimary = new ArtifactStoreService(() => null)
    const res = serveArtifactRequest(
      `kleron-artifact://${artSaved.item.refKey}/latest`,
      emptyPrimary
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/html')
    expect(await res.text()).toContain('<h1>Latency</h1>')
  })

  it('lists no personal stores, without a warning, before the first personal save', () => {
    const sink = vi.fn(() => true)
    setDiagnosticsSink(sink)
    expect(service.personalArtifactStores()).toEqual([])
    expect(sink).not.toHaveBeenCalled()

    fs.mkdirSync(path.dirname(personalBaseDir), { recursive: true })
    fs.writeFileSync(personalBaseDir, 'not a folder')
    expect(service.personalArtifactStores()).toEqual([])
    expect(sink).toHaveBeenCalledTimes(1)
    setDiagnosticsSink(null)
  })

  it('updates wikis and artifacts in place when refKey matches', async () => {
    const first = await service.save({
      familiarId: 'vivi',
      scope: 'personal',
      kind: 'wiki',
      refKey: 'architecture-notes',
      title: 'Architecture Notes v1',
      body: 'Initial body',
      summary: 'First pass',
      tags: ['arch']
    })

    const second = await service.save({
      familiarId: 'vivi',
      scope: 'personal',
      kind: 'wiki',
      refKey: 'architecture-notes',
      title: 'Architecture Notes v2',
      body: 'Updated body',
      summary: 'Refined pass',
      tags: ['arch', 'v2']
    })

    expect(second.created).toBe(false)
    expect(second.item.id).toBe(first.item.id)
    expect(second.item.refKey).toBe('architecture-notes')
    expect(second.item.title).toBe('Architecture Notes v2')
    expect(second.item.summary).toBe('Refined pass')
    expect(second.item.tags).toEqual(['arch', 'v2'])

    const allWikis = await service.list({ familiarId: 'vivi', kind: 'wiki' })
    expect(allWikis).toHaveLength(1)

    const loaded = await service.read(first.item.id)
    expect(loaded?.body).toBe('Updated body')

    // Artifact in-place update appends v2 to the same artifact id.
    const art1 = await service.save({
      familiarId: 'vivi',
      scope: 'space',
      spaceId: 'space-a',
      kind: 'artifact',
      title: 'Diagram',
      body: 'graph TD; A-->B;',
      artifactType: 'mermaid'
    })
    const art2 = await service.save({
      familiarId: 'vivi',
      scope: 'space',
      spaceId: 'space-a',
      kind: 'artifact',
      refKey: art1.item.refKey,
      title: 'Diagram (Revised)',
      body: 'graph TD; A-->B; B-->C;'
    })
    expect(art2.created).toBe(false)
    expect(art2.item.id).toBe(art1.item.id)
    expect(art2.item.refKey).toBe(art1.item.refKey)
    expect(art2.version).toBe(2)

    const spaceArtifacts = await service.list({
      familiarId: 'vivi',
      scope: 'space',
      kind: 'artifact'
    })
    expect(spaceArtifacts).toHaveLength(1)
    expect(spaceArtifacts[0].title).toBe('Diagram (Revised)')
  })

  it('claims existing space wikis and artifacts and stamps managedBy metadata', async () => {
    const spaceWiki = new WikiService(() => spaceADir)
    await spaceWiki.create({
      name: 'deploy-runbook',
      title: 'Deploy Runbook',
      body: 'Run deploy script.'
    })

    const spaceStore = new ArtifactStoreService(() => spaceADir)
    const art = spaceStore.ingestContent({
      type: 'svg',
      title: 'System Map',
      content: '<svg></svg>'
    })

    const claimedWiki = await service.claim({
      familiarId: 'orin',
      scope: 'space',
      spaceId: 'space-a',
      kind: 'wiki',
      refKey: 'deploy-runbook',
      summary: 'Production deploy steps'
    })
    expect(claimedWiki.refKey).toBe('deploy-runbook')
    expect(claimedWiki.title).toBe('Deploy Runbook')
    expect((await spaceWiki.read('deploy-runbook'))?.extra.managedBy).toBe('orin')

    const claimedArt = await service.claim({
      familiarId: 'orin',
      scope: 'space',
      spaceId: 'space-a',
      kind: 'artifact',
      refKey: art.id,
      tags: ['architecture']
    })
    expect(claimedArt.refKey).toBe(art.id)
    expect(spaceStore.get(art.id)?.managedBy).toBe('orin')

    // Re-claiming updates metadata instead of creating a duplicate row.
    const reclaimed = await service.claim({
      familiarId: 'orin',
      scope: 'space',
      spaceId: 'space-a',
      kind: 'wiki',
      refKey: 'deploy-runbook',
      summary: 'Updated summary'
    })
    expect(reclaimed.id).toBe(claimedWiki.id)
    expect(reclaimed.summary).toBe('Updated summary')
  })

  it('lazily reconciles title edits and flags missing space docs/artifacts on list and read', async () => {
    const savedWiki = await service.save({
      familiarId: 'vivi',
      scope: 'space',
      spaceId: 'space-a',
      kind: 'wiki',
      refKey: 'living-spec',
      title: 'Original Title',
      body: 'Body text'
    })
    const savedArt = await service.save({
      familiarId: 'vivi',
      scope: 'space',
      spaceId: 'space-a',
      kind: 'artifact',
      title: 'Mockup',
      body: '<h1>Hi</h1>',
      artifactType: 'html'
    })

    const spaceWiki = new WikiService(() => spaceADir)
    await spaceWiki.update('living-spec', { title: 'Renamed By User' })

    fs.rmSync(path.join(spaceADir, '.kleron', 'artifacts', savedArt.item.refKey), {
      recursive: true,
      force: true
    })

    const listed = await service.list({ familiarId: 'vivi' })
    const wikiItem = listed.find((i) => i.id === savedWiki.item.id)
    const artItem = listed.find((i) => i.id === savedArt.item.id)

    expect(wikiItem?.title).toBe('Renamed By User')
    expect(wikiItem?.missing).toBeUndefined()
    expect(artItem?.missing).toBe(true)

    const readMissing = await service.read(savedArt.item.id)
    expect(readMissing?.item.missing).toBe(true)
    expect(readMissing?.body).toBeNull()

    await spaceWiki.delete('living-spec')
    const readDeletedWiki = await service.read(savedWiki.item.id)
    expect(readDeletedWiki?.item.missing).toBe(true)
    expect(readDeletedWiki?.body).toBeNull()
  })

  it('supports pin ordering, promote-to-space, and safe remove (never deletes repo files)', async () => {
    const a = await service.save({
      familiarId: 'vivi',
      scope: 'personal',
      kind: 'wiki',
      refKey: 'guide',
      title: 'Guide',
      body: 'Personal guide content',
      tags: ['docs']
    })
    const b = await service.save({
      familiarId: 'vivi',
      scope: 'personal',
      kind: 'wiki',
      refKey: 'recent-note',
      title: 'Recent Note',
      body: 'Newer note'
    })

    service.pin(a.item.id, true)
    const ordered = await service.list({ familiarId: 'vivi' })
    expect(ordered.map((i) => i.id)).toEqual([a.item.id, b.item.id])
    expect(ordered[0].pinned).toBe(true)

    const promoted1 = await service.promoteToSpace({ id: a.item.id, spaceId: 'space-a' })
    expect(promoted1.scope).toBe('space')
    expect(promoted1.spaceId).toBe('space-a')
    expect(promoted1.refKey).toBe('guide')
    expect(fs.existsSync(path.join(spaceADir, '.kleron', 'wiki', 'guide.md'))).toBe(true)

    const promoted2 = await service.promoteToSpace({ id: a.item.id, spaceId: 'space-a' })
    expect(promoted2.refKey).toBe('guide-2')

    // Removing a space item with deleteFile: true unregisters it but NEVER deletes the repo file.
    const rmSpace = await service.remove({ id: promoted1.id, deleteFile: true })
    expect(rmSpace).toEqual({ removed: true, deletedFile: false })
    expect(fs.existsSync(path.join(spaceADir, '.kleron', 'wiki', 'guide.md'))).toBe(true)

    // Removing a personal item with deleteFile: true deletes its personal file on disk.
    const personalPath = path.join(personalBaseDir, 'vivi', 'wiki', 'recent-note.md')
    expect(fs.existsSync(personalPath)).toBe(true)
    const rmPersonal = await service.remove({ id: b.item.id, deleteFile: true })
    expect(rmPersonal).toEqual({ removed: true, deletedFile: true })
    expect(fs.existsSync(personalPath)).toBe(false)
  })

  it('injects top-15 pinned/recent ## Your Library (N items) index into jobBrief and threadSteer', async () => {
    const createdIds: string[] = []
    for (let i = 1; i <= 17; i++) {
      const saved = await service.save({
        familiarId: 'vivi',
        scope: i % 2 === 0 ? 'space' : 'personal',
        spaceId: i % 2 === 0 ? 'space-a' : null,
        kind: 'wiki',
        refKey: `doc-${i}`,
        title: `Doc ${i}`,
        body: `Body ${i}`
      })
      createdIds.push(saved.item.id)
    }
    // Pin the very oldest doc so it must appear first despite being oldest.
    service.pin(createdIds[0], true)

    const index = service.listIndex('vivi')
    expect(index.total).toBe(17)
    expect(index.items).toHaveLength(15)
    expect(index.items[0].refKey).toBe('doc-1')
    expect(index.items[0].pinned).toBe(true)

    const fam = makeFamiliar('vivi')
    const baseBrief = jobBrief(fam, { kind: 'message', text: 'Check docs' })
    const brief = withSection(
      baseBrief,
      libraryIndexSection(index, (id) => (id === 'space-a' ? 'Kleron' : id))
    )

    expect(brief).toContain('## Your Library (17 items)')
    expect(brief).toContain('- ★ Doc 1 (`doc-1` · personal · wiki)')
    expect(brief).toContain('- Doc 16 (`doc-16` · Kleron · wiki)')
    expect(brief).toContain('(+2 more — call `kleron_familiar_library_list` to browse all)')
    expect(brief.indexOf('## Your Library (17 items)')).toBeLessThan(
      brief.indexOf('## How this job runs')
    )

    const steer = threadSteer(fam, [], '', (id) => (id === 'space-a' ? 'Kleron' : id), index)
    expect(steer).toContain('## Your Library (17 items)')
    expect(steer).toContain('- ★ Doc 1 (`doc-1` · personal · wiki)')
    expect(steer).toContain('(+2 more — call `kleron_familiar_library_list` to browse all)')
  })
})
