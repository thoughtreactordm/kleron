import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] },
  protocol: { registerSchemesAsPrivileged: () => {} }
}))
vi.mock('../windowBroadcast', () => ({
  broadcast: vi.fn(),
  onBroadcast: () => () => {}
}))

import { HubVaultService } from '../HubVaultService'
import {
  getExtraArtifactStores,
  registerExtraArtifactStoresProvider,
  setExtraArtifactStoresProvider
} from '../artifacts/artifactProtocol'
import { WikiService } from '../WikiService'
import { ArtifactStoreService } from '../artifacts/ArtifactStoreService'

describe('HubVaultService', () => {
  let tmp: string
  let vault: HubVaultService

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'kleron-hub-vault-'))
    vault = new HubVaultService(join(tmp, 'hub'))
  })

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true })
    registerExtraArtifactStoresProvider('test-hub', null)
    setExtraArtifactStoresProvider(null)
  })

  it('writes, lists, reads, and deletes loose files inside files/', () => {
    const entry = vault.writeFile('notes/todo.txt', 'hello hub')
    expect(entry.relPath).toBe('notes/todo.txt')
    expect(entry.name).toBe('todo.txt')

    const listed = vault.listFiles()
    expect(listed.map((f) => f.relPath)).toEqual(['notes/todo.txt'])

    const content = vault.readFile('notes/todo.txt')
    expect(content?.binary).toBe(false)
    expect(content?.content).toBe('hello hub')

    expect(vault.deleteFile('notes/todo.txt')).toBe(true)
    expect(vault.listFiles()).toEqual([])
  })

  it('rejects paths escaping the Hub files directory', () => {
    expect(() => vault.resolveFilePath('../escape.txt')).toThrow(/escapes/)
    expect(() => vault.resolveFilePath('../../etc/passwd')).toThrow(/escapes/)
  })

  it('imports external files with collision-safe names', () => {
    const srcDir = join(tmp, 'ext')
    mkdirSync(srcDir, { recursive: true })
    const fileA = join(srcDir, 'brief.md')
    writeFileSync(fileA, '# First')

    const first = vault.importFiles([fileA])
    expect(first).toHaveLength(1)
    expect(first[0].relPath).toBe('brief.md')

    writeFileSync(fileA, '# Second')
    const second = vault.importFiles([fileA])
    expect(second).toHaveLength(1)
    expect(second[0].relPath).toBe('brief (2).md')
  })

  it('manages Hub wiki notes and Hub artifacts via snapshot()', async () => {
    const doc = await vault.createWiki({ title: 'Hub Ideas', body: 'Cross-space plans' })
    expect(doc.name).toBe('hub-ideas')

    const srcHtml = join(tmp, 'demo.html')
    writeFileSync(srcHtml, '<h1>Hello Hub</h1>')
    const art = vault.artifacts.ingest({ type: 'html', title: 'Hub Demo', path: srcHtml })
    expect(vault.artifactVersionPath(art.id, 'latest')).toContain('v1.html')

    const snap = await vault.snapshot()
    expect(snap.wiki.map((w) => w.name)).toEqual(['hub-ideas'])
    expect(snap.artifacts.map((a) => a.id)).toEqual([art.id])
    expect(vault.readArtifact(art.id)?.content).toBe('<h1>Hello Hub</h1>')
  })

  it('lists a Space wiki and artifacts without mutating active singletons', async () => {
    const spaceRoot = join(tmp, 'space-one')
    mkdirSync(spaceRoot, { recursive: true })
    await new WikiService(() => spaceRoot).create({ title: 'Architecture', body: 'details' })
    const svgSrc = join(tmp, 'diagram.svg')
    writeFileSync(svgSrc, '<svg></svg>')
    const art = new ArtifactStoreService(() => spaceRoot).ingest({
      type: 'svg',
      title: 'Diagram',
      path: svgSrc
    })

    const sources = await vault.listSpaceSources(spaceRoot)
    expect(sources.wiki.map((w) => w.name)).toEqual(['architecture'])
    expect(sources.artifacts.map((a) => a.id)).toEqual([art.id])
    expect(vault.spaceArtifactVersionPath(spaceRoot, art.id, 'latest')).toContain('v1.svg')
  })

  it('supports multiple extra artifact store providers without overwriting each other', () => {
    const storeA = new ArtifactStoreService(() => join(tmp, 'a'), { directRoot: true })
    const storeB = new ArtifactStoreService(() => join(tmp, 'b'), { directRoot: true })
    setExtraArtifactStoresProvider(() => [storeA])
    registerExtraArtifactStoresProvider('test-hub', () => [storeB])
    expect(getExtraArtifactStores()).toEqual([storeA, storeB])
  })

  it('generates cached inline thumbnail URLs for small image files', () => {
    vault.writeFile(
      'preview.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"></svg>'
    )
    const listed = vault.listFiles()
    expect(listed).toHaveLength(1)
    expect(listed[0].mimeType).toBe('image/svg+xml')
    expect(listed[0].thumbnailUrl).toMatch(/^data:image\/svg\+xml;base64,/)
  })
})
