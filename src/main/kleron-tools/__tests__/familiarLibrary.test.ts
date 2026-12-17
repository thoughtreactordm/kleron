import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { openSquadStore } from '../../familiar/__tests__/squadDbHarness'
import { FamiliarLibraryService } from '../../familiar/squad/FamiliarLibraryService'
import type { FamiliarDb } from '../../familiar/squad/SquadStore'
import { WikiService } from '../../services/WikiService'
import { dispatchKleronTool, gatedKleronToolNames, type KleronToolContext } from '../index'
import { setFamiliarLibraryBackend, type FamiliarLibraryCaller } from '../familiarLibrary'
import type { KleronToolGateInput } from '../gate'

function makeGateInput(overrides: Partial<KleronToolGateInput> = {}): KleronToolGateInput {
  return {
    modeSelected: true,
    nativeInteractionTools: false,
    transport: 'stream-session',
    planFlow: 'emulated',
    taskSource: 'mcp',
    planFlowEnabled: true,
    kanbanEnabled: true,
    workstreamsEnabled: true,
    wikiEnabled: true,
    delegatorEnabled: false,
    routerEnabled: false,
    routePreviewToolEnabled: false,
    artifactsEnabled: true,
    previewEnabled: true,
    previewControlEnabled: true,
    previewAllowEvaluate: true,
    previewAllowInput: true,
    ...overrides
  }
}

function makeCtx(
  overrides: Partial<KleronToolContext> = {},
  decision: { behavior: 'allow' | 'deny'; message?: string } = { behavior: 'allow' }
): { ctx: KleronToolContext; requestDecision: ReturnType<typeof vi.fn> } {
  const requestDecision = vi.fn().mockResolvedValue(decision)
  const ctx: KleronToolContext = {
    conversationId: 'conv-1',
    brand: 'claude',
    emit: vi.fn(),
    requestDecision,
    ...overrides
  }
  return { ctx, requestDecision }
}

describe('Familiar Library MCP tools (FP4)', () => {
  let tmpDir: string
  let spaceDir: string
  let opened: ReturnType<typeof openSquadStore>
  let library: FamiliarLibraryService
  let caller: FamiliarLibraryCaller | null

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-lib-tools-'))
    spaceDir = path.join(tmpDir, 'space-alpha')
    fs.mkdirSync(spaceDir, { recursive: true })

    opened = openSquadStore()
    library = new FamiliarLibraryService({
      db: opened.db as unknown as FamiliarDb,
      personalBaseDir: path.join(tmpDir, 'personal-lib'),
      spaceRoot: (id) => (id === 'space-alpha' ? spaceDir : null)
    })

    caller = { familiarId: 'vivi', spaceId: 'space-alpha' }
    setFamiliarLibraryBackend({
      library,
      resolveCaller: () => caller,
      resolveSpace: (space) =>
        space === 'Alpha' || space === 'space-alpha'
          ? { id: 'space-alpha' }
          : { error: `Unknown space "${space}"` }
    })
  })

  afterEach(() => {
    setFamiliarLibraryBackend(null)
    opened.db.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('exposes library tools only to Familiar jobs and threads', () => {
    const libTools = [
      'kleron_familiar_library_list',
      'kleron_familiar_library_save',
      'kleron_familiar_library_claim',
      'kleron_familiar_library_remove'
    ]

    const regular = gatedKleronToolNames(makeGateInput())
    const hubPlain = gatedKleronToolNames(makeGateInput({ hub: true }))
    const job = gatedKleronToolNames(makeGateInput({ squadJob: true }))
    const thread = gatedKleronToolNames(makeGateInput({ hub: true, squadThread: true }))

    for (const name of libTools) {
      expect(regular).not.toContain(name)
      expect(hubPlain).not.toContain(name)
      expect(job).toContain(name)
      expect(thread).toContain(name)
    }
  })

  it('auto-allows personal saves and reads, and updates in place on matching refKey', async () => {
    const { ctx, requestDecision } = makeCtx()

    const first = await dispatchKleronTool(
      'kleron_familiar_library_save',
      {
        scope: 'personal',
        kind: 'wiki',
        refKey: 'release-playbook',
        title: 'Release Playbook',
        body: 'Step 1: Tag',
        summary: 'How we cut releases',
        tags: ['release']
      },
      ctx
    )
    expect(first.isError).toBe(false)
    expect(requestDecision).not.toHaveBeenCalled()
    const firstJson = JSON.parse(first.content)
    expect(firstJson.created).toBe(true)
    expect(firstJson.refKey).toBe('release-playbook')

    const second = await dispatchKleronTool(
      'kleron_familiar_library_save',
      {
        scope: 'personal',
        kind: 'wiki',
        refKey: 'release-playbook',
        title: 'Release Playbook (2026)',
        body: 'Step 1: Tag\nStep 2: Publish'
      },
      ctx
    )
    expect(second.isError).toBe(false)
    const secondJson = JSON.parse(second.content)
    expect(secondJson.created).toBe(false)
    expect(secondJson.id).toBe(firstJson.id)

    const listed = await dispatchKleronTool(
      'kleron_familiar_library_list',
      { scope: 'personal', query: 'playbook' },
      ctx
    )
    expect(listed.isError).toBe(false)
    expect(requestDecision).not.toHaveBeenCalled()
    const items = JSON.parse(listed.content)
    expect(items).toHaveLength(1)
    expect(items[0].title).toBe('Release Playbook (2026)')
  })

  it('gates space saves and claims via requestDecision and respects declines', async () => {
    const declined = makeCtx({}, { behavior: 'deny', message: 'Not now' })
    const deniedRes = await dispatchKleronTool(
      'kleron_familiar_library_save',
      {
        scope: 'space',
        kind: 'wiki',
        title: 'Design Doc',
        body: 'Draft'
      },
      declined.ctx
    )
    expect(declined.requestDecision).toHaveBeenCalledOnce()
    expect(deniedRes.isError).toBe(true)
    expect(deniedRes.content).toContain('Not now')

    // Approved save writes to the job's space.
    const approved = makeCtx({}, { behavior: 'allow' })
    const okRes = await dispatchKleronTool(
      'kleron_familiar_library_save',
      {
        scope: 'space',
        kind: 'wiki',
        refKey: 'design-doc',
        title: 'Design Doc',
        body: 'Approved body'
      },
      approved.ctx
    )
    expect(okRes.isError).toBe(false)
    expect(approved.requestDecision).toHaveBeenCalledOnce()
    const saved = JSON.parse(okRes.content)
    expect(saved.spaceId).toBe('space-alpha')
    expect(fs.existsSync(path.join(spaceDir, '.kleron', 'wiki', 'design-doc.md'))).toBe(true)

    // Claim an existing space wiki from a Hub thread by passing `space: 'Alpha'`.
    await new WikiService(() => spaceDir).create({
      name: 'existing-guide',
      title: 'Existing Guide',
      body: 'Hello'
    })
    caller = { familiarId: 'vivi', spaceId: null }

    // Missing `space` fails cleanly.
    const noSpace = await dispatchKleronTool(
      'kleron_familiar_library_claim',
      { scope: 'space', kind: 'wiki', refKey: 'existing-guide' },
      approved.ctx
    )
    expect(noSpace.isError).toBe(true)
    expect(noSpace.content).toContain('Pass `space`')

    const claimed = await dispatchKleronTool(
      'kleron_familiar_library_claim',
      { scope: 'space', kind: 'wiki', refKey: 'existing-guide', space: 'Alpha' },
      approved.ctx
    )
    expect(claimed.isError).toBe(false)
    const claimedJson = JSON.parse(claimed.content)
    expect(claimedJson.refKey).toBe('existing-guide')
    expect(claimedJson.spaceId).toBe('space-alpha')
  })

  it('enforces ownership on remove and never deletes space repo files', async () => {
    const { ctx } = makeCtx()
    const spaceSaved = await library.save({
      familiarId: 'vivi',
      scope: 'space',
      spaceId: 'space-alpha',
      kind: 'wiki',
      refKey: 'repo-doc',
      title: 'Repo Doc',
      body: 'Tracked in git'
    })
    const personalSaved = await library.save({
      familiarId: 'vivi',
      scope: 'personal',
      kind: 'wiki',
      refKey: 'scratch-note',
      title: 'Scratch',
      body: 'Personal only'
    })

    // Another Familiar cannot remove vivi's item.
    caller = { familiarId: 'orin', spaceId: null }
    const forbidden = await dispatchKleronTool(
      'kleron_familiar_library_remove',
      { id: spaceSaved.item.id },
      ctx
    )
    expect(forbidden.isError).toBe(true)
    expect(forbidden.content).toContain('does not belong')

    // Vivi unregisters space item with deleteFile: true -> repo file stays intact.
    caller = { familiarId: 'vivi', spaceId: 'space-alpha' }
    const rmSpace = await dispatchKleronTool(
      'kleron_familiar_library_remove',
      { id: spaceSaved.item.id, deleteFile: true },
      ctx
    )
    expect(rmSpace.isError).toBe(false)
    const rmSpaceJson = JSON.parse(rmSpace.content)
    expect(rmSpaceJson.removed).toBe(true)
    expect(rmSpaceJson.deletedFile).toBe(false)
    expect(rmSpaceJson.note).toContain('never deleted')
    expect(fs.existsSync(path.join(spaceDir, '.kleron', 'wiki', 'repo-doc.md'))).toBe(true)

    // Vivi removes personal item with deleteFile: true -> personal file is deleted.
    const rmPersonal = await dispatchKleronTool(
      'kleron_familiar_library_remove',
      { id: personalSaved.item.id, deleteFile: true },
      ctx
    )
    expect(rmPersonal.isError).toBe(false)
    const rmPersonalJson = JSON.parse(rmPersonal.content)
    expect(rmPersonalJson.removed).toBe(true)
    expect(rmPersonalJson.deletedFile).toBe(true)
    expect(
      fs.existsSync(path.join(tmpDir, 'personal-lib', 'vivi', 'wiki', 'scratch-note.md'))
    ).toBe(false)
  })
})
