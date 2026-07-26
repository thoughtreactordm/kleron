import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { ArtifactStoreService, parseVersionRef } from './ArtifactStoreService'
import { KLERON_DIR } from '../../../shared/kanban'
import { ARTIFACTS_DIR, ARTIFACT_META_FILE, artifactUrl } from '../../../shared/artifacts'

describe('ArtifactStoreService', () => {
  let tmp: string
  let svc: ArtifactStoreService

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-artifacts-'))
    svc = new ArtifactStoreService(() => tmp)
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  /** Write `content` to a source file the store can ingest. */
  const source = (name: string, content: string): string => {
    const abs = path.join(tmp, name)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content, 'utf8')
    return abs
  }

  const artifactsRoot = (): string => path.join(tmp, KLERON_DIR, ARTIFACTS_DIR)
  const dirFiles = (id: string): string[] => fs.readdirSync(path.join(artifactsRoot(), id)).sort()

  describe('create', () => {
    it('mints a lowercase <ulid>-<slug> id with v1 on disk', () => {
      const result = svc.create({
        type: 'html',
        title: 'Sales Dashboard!',
        path: source('src.html', '<h1>hi</h1>')
      })

      expect(result.version).toBe(1)
      expect(result.changed).toBe(true)
      expect(result.id).toMatch(/^[0-9a-z]{26}-sales-dashboard$/)
      expect(result.id).toBe(result.id.toLowerCase())
      expect(dirFiles(result.id)).toEqual([ARTIFACT_META_FILE, 'v1.html'])

      const onDisk = JSON.parse(
        fs.readFileSync(path.join(artifactsRoot(), result.id, ARTIFACT_META_FILE), 'utf8')
      )
      expect(onDisk).toMatchObject({
        id: result.id,
        type: 'html',
        title: 'Sales Dashboard!',
        versions: [{ version: 1, file: 'v1.html', bytes: 11 }]
      })
    })

    it('uses the type-appropriate extension', () => {
      const svg = svc.create({ type: 'svg', title: 'Logo', path: source('a.svg', '<svg/>') })
      const md = svc.create({ type: 'markdown', title: 'Notes', path: source('a.md', '# hi') })
      const mmd = svc.create({ type: 'mermaid', title: 'Flow', path: source('a.mmd', 'graph TD') })

      expect(dirFiles(svg.id)).toContain('v1.svg')
      expect(dirFiles(md.id)).toContain('v1.md')
      expect(dirFiles(mmd.id)).toContain('v1.mmd')
    })

    it('rejects an unknown type and an unreadable source', () => {
      // `react` is the type agents reach for; the refusal names the workaround
      // rather than leaving them to guess (spec §6).
      expect(() =>
        svc.create({ type: 'react' as never, title: 'x', path: source('a.html', 'x') })
      ).toThrow(/Unsupported artifact type "react".*standalone "html" page/s)
      expect(() => svc.create({ type: 'html', title: 'x', path: 'nope.html' })).toThrow(
        /not readable/
      )
    })
  })

  describe('addVersion', () => {
    it('round-trips create → addVersion → readVersion and increments the version', () => {
      const created = svc.create({
        type: 'html',
        title: 'Dash',
        path: source('v1.html', '<p>1</p>')
      })
      const second = svc.addVersion(created.id, {
        type: 'html',
        title: 'Dash',
        path: source('v2.html', '<p>2</p>')
      })
      const third = svc.addVersion(created.id, {
        type: 'html',
        title: 'Dash',
        path: source('v3.html', '<p>3</p>')
      })

      expect([second.version, third.version]).toEqual([2, 3])
      expect(second.changed && third.changed).toBe(true)
      expect(dirFiles(created.id)).toEqual([ARTIFACT_META_FILE, 'v1.html', 'v2.html', 'v3.html'])

      expect(svc.readVersion(created.id, 1)?.content).toBe('<p>1</p>')
      expect(svc.readVersion(created.id, 2)?.content).toBe('<p>2</p>')
      expect(svc.readVersion(created.id, 'latest')).toMatchObject({
        version: 3,
        type: 'html',
        mime: 'text/html; charset=utf-8',
        content: '<p>3</p>'
      })
      expect(svc.readVersion(created.id, 4)).toBeNull()
      expect(svc.get(created.id)?.versions).toHaveLength(3)
    })

    it('never overwrites — a new version is a new file', () => {
      const created = svc.create({ type: 'html', title: 'Dash', path: source('a.html', 'one') })
      svc.addVersion(created.id, { type: 'html', title: 'Dash', path: source('b.html', 'two') })

      expect(fs.readFileSync(path.join(artifactsRoot(), created.id, 'v1.html'), 'utf8')).toBe('one')
      expect(fs.readFileSync(path.join(artifactsRoot(), created.id, 'v2.html'), 'utf8')).toBe('two')
    })

    it('is content-signature idempotent — an unchanged re-ingest touches nothing', () => {
      const src = source('a.html', '<p>same</p>')
      const created = svc.create({ type: 'html', title: 'Dash', path: src })

      const dir = path.join(artifactsRoot(), created.id)
      const before = dirFiles(created.id).map((f) => [f, fs.statSync(path.join(dir, f)).mtimeMs])

      const again = svc.addVersion(created.id, { type: 'html', title: 'Dash', path: src })

      expect(again.changed).toBe(false)
      expect(again.version).toBe(1)
      expect(again.meta.updated).toBe(created.meta.updated)
      expect(dirFiles(created.id).map((f) => [f, fs.statSync(path.join(dir, f)).mtimeMs])).toEqual(
        before
      )
    })

    it('rewrites meta (only) when the title changes but the content does not', () => {
      const src = source('a.html', '<p>same</p>')
      const created = svc.create({ type: 'html', title: 'Old', path: src })

      const renamed = svc.addVersion(created.id, { type: 'html', title: 'New', path: src })

      expect(renamed.changed).toBe(true)
      expect(renamed.version).toBe(1)
      expect(dirFiles(created.id)).toEqual([ARTIFACT_META_FILE, 'v1.html'])
      expect(svc.get(created.id)?.title).toBe('New')
    })

    it('refuses a type change and an unknown id', () => {
      const created = svc.create({ type: 'html', title: 'Dash', path: source('a.html', 'x') })

      expect(() =>
        svc.addVersion(created.id, { type: 'svg', title: 'Dash', path: source('a.svg', '<svg/>') })
      ).toThrow(/cannot add a 'svg' version/)
      expect(() =>
        svc.addVersion('01hzzzzzzzzzzzzzzzzzzzzzzz-gone', {
          type: 'html',
          title: 'x',
          path: source('a.html', 'x')
        })
      ).toThrow(/Artifact not found/)
    })
  })

  describe('ingest', () => {
    it('mints without an id and appends with one', () => {
      const first = svc.ingest({ type: 'html', title: 'Dash', path: source('a.html', 'one') })
      const second = svc.ingest({
        id: first.id,
        type: 'html',
        title: 'Dash',
        path: source('b.html', 'two')
      })

      expect(second.id).toBe(first.id)
      expect(second.version).toBe(2)
    })
  })

  describe('path confinement', () => {
    it('rejects ids that traverse, are absolute, or are malformed', () => {
      const escapes = [
        '../../etc/passwd',
        '..',
        'a/../../b',
        'nested/child',
        '/etc/passwd',
        '.hidden',
        'UPPERCASE-id',
        ''
      ]
      for (const id of escapes) {
        expect(() => svc.artifactDir(id), id).toThrow()
      }
      expect(svc.artifactDir('01hy-ok')).toBe(path.join(artifactsRoot(), '01hy-ok'))
    })

    it('returns null rather than reading a version file that escapes its directory', () => {
      const created = svc.create({ type: 'html', title: 'Dash', path: source('a.html', 'x') })
      const metaPath = path.join(artifactsRoot(), created.id, ARTIFACT_META_FILE)
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
      meta.versions[0].file = '../../../etc/passwd'
      fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2))

      expect(svc.readVersion(created.id, 1)).toBeNull()
      expect(svc.readVersionBytes(created.id, 'latest')).toBeNull()
    })

    it('trusts the directory name over a hand-edited id in meta.json', () => {
      const created = svc.create({ type: 'html', title: 'Dash', path: source('a.html', 'x') })
      const metaPath = path.join(artifactsRoot(), created.id, ARTIFACT_META_FILE)
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
      meta.id = '../elsewhere'
      fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2))

      expect(svc.get(created.id)?.id).toBe(created.id)
    })
  })

  describe('list / get', () => {
    it('returns an empty list before anything is created', () => {
      expect(svc.list()).toEqual([])
      expect(svc.get('01hy-missing')).toBeNull()
    })

    it('lists every artifact and skips unparseable directories', () => {
      const a = svc.create({ type: 'html', title: 'A', path: source('a.html', 'a') })
      const b = svc.create({ type: 'html', title: 'B', path: source('b.html', 'b') })
      fs.mkdirSync(path.join(artifactsRoot(), '01hy-broken'), { recursive: true })
      fs.writeFileSync(path.join(artifactsRoot(), '01hy-broken', ARTIFACT_META_FILE), '{ not json')

      const ids = svc.list().map((m) => m.id)
      expect(ids).toHaveLength(2)
      expect(new Set(ids)).toEqual(new Set([a.id, b.id]))
    })

    it('throws when no project is open', () => {
      const orphan = new ArtifactStoreService(() => null)
      expect(() => orphan.artifactsRoot()).toThrow(/No project is open/)
    })
  })

  describe('parseVersionRef', () => {
    it('accepts latest, vN and N; rejects the rest', () => {
      expect(parseVersionRef(undefined)).toBe('latest')
      expect(parseVersionRef('latest')).toBe('latest')
      expect(parseVersionRef('v2')).toBe(2)
      expect(parseVersionRef('2')).toBe(2)
      expect(parseVersionRef('v0')).toBeNull()
      expect(parseVersionRef('v-1')).toBeNull()
      expect(parseVersionRef('v1.html')).toBeNull()
      expect(parseVersionRef('../v1')).toBeNull()
    })
  })

  describe('artifactUrl', () => {
    it('builds latest and pinned-version URLs', () => {
      expect(artifactUrl('01hy-dash')).toBe('kleron-artifact://01hy-dash/latest')
      expect(artifactUrl('01hy-dash', 3)).toBe('kleron-artifact://01hy-dash/v3')
    })
  })
})
