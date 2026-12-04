import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { parse as parseFrontmatter, stringify as stringifyFrontmatter } from '../util/frontmatter'
import { WikiService, shareLinkCache, unshareLinkCache } from './WikiService'
import { KanbanService } from './KanbanService'
import { WIKI_DIR, createWikilinkRegex, parseWikilinks } from '../../shared/wiki'

const wait = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('WikiService', () => {
  let tmp: string
  let svc: WikiService
  let kanban: KanbanService

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-wiki-'))
    svc = new WikiService(() => tmp)
    kanban = new KanbanService(() => tmp)
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  const vaultDir = (): string => path.join(tmp, WIKI_DIR)
  const docFiles = (): string[] => {
    try {
      return fs.readdirSync(vaultDir()).filter((f) => f.endsWith('.md'))
    } catch {
      return []
    }
  }
  const docPath = (name: string): string => path.join(vaultDir(), `${name}.md`)

  // ── Wikilink regex (single source of truth) ─────────────────────────────────

  describe('wikilink regex', () => {
    it('matches all four link forms', () => {
      const text = 'See [[plain]], [[target|alias]], [[doc#heading]] and [[doc#heading|the alias]].'
      const links = parseWikilinks(text)
      expect(links.map((l) => l.target)).toEqual(['plain', 'target', 'doc', 'doc'])
      expect(links[1].alias).toBe('alias')
      expect(links[2].heading).toBe('heading')
      expect(links[3].heading).toBe('heading')
      expect(links[3].alias).toBe('the alias')
    })

    it('mints a fresh regex with its own lastIndex each call', () => {
      const a = createWikilinkRegex()
      const b = createWikilinkRegex()
      expect(a).not.toBe(b)
      expect(a.global).toBe(true)
      a.exec('[[x]]')
      expect(b.lastIndex).toBe(0)
    })
  })

  // ── CRUD ─────────────────────────────────────────────────────────────────────

  describe('create', () => {
    it('lazily creates the vault on first write (not on read)', async () => {
      expect(await svc.isInitialized()).toBe(false)
      expect(await svc.list()).toEqual([])
      expect(await svc.read('anything')).toBeNull()
      expect(await svc.isInitialized()).toBe(false)

      const doc = await svc.create({ title: 'Architecture' })
      expect(await svc.isInitialized()).toBe(true)
      expect(doc.name).toBe('architecture')
      expect(docFiles()).toEqual(['architecture.md'])
    })

    it('slugifies the title into the filename', async () => {
      const doc = await svc.create({ title: 'Hello World! Notes' })
      expect(doc.name).toBe('hello-world-notes')
    })

    it('round-trips title + body + timestamps', async () => {
      const created = await svc.create({ title: 'Spec', body: 'Some **markdown** here.' })
      const fetched = await svc.read('spec')
      expect(fetched).not.toBeNull()
      expect(fetched!.title).toBe('Spec')
      expect(fetched!.body).toBe('Some **markdown** here.')
      expect(fetched!.created).toBe(created.created)
    })

    it('rejects an empty title', async () => {
      await expect(svc.create({ title: '   ' })).rejects.toThrow(/title is required/)
    })

    it('rejects a duplicate name', async () => {
      await svc.create({ title: 'Notes' })
      await expect(svc.create({ title: 'Notes' })).rejects.toThrow(/already exists/)
    })

    it('keeps a given created time and foreign keys, never overriding its own', async () => {
      await svc.create({
        title: 'Promoted',
        created: '2026-01-02T03:04:05.000Z',
        extra: { tags: ['a', 'b'], status: 'draft', title: 'ignored' }
      })
      const { data } = parseFrontmatter(fs.readFileSync(docPath('promoted'), 'utf8'))
      expect(data.title).toBe('Promoted')
      expect(data.created).toBe('2026-01-02T03:04:05.000Z')
      expect(data.tags).toEqual(['a', 'b'])
      expect(data.status).toBe('draft')
      expect((await svc.read('promoted'))?.extra).toEqual({ tags: ['a', 'b'], status: 'draft' })
    })
  })

  describe('update', () => {
    it('patches title/body and bumps updated without renaming the file', async () => {
      const doc = await svc.create({ title: 'Original', body: 'keep' })
      await wait()
      const updated = await svc.update('original', { title: 'Renamed Title' })
      expect(updated.name).toBe('original') // filename is immutable
      expect(updated.title).toBe('Renamed Title')
      expect(updated.body).toBe('keep')
      expect(updated.updated >= doc.updated).toBe(true)
      expect(docFiles()).toEqual(['original.md'])
    })

    it('throws on a missing doc', async () => {
      await expect(svc.update('ghost', { body: 'x' })).rejects.toThrow(/No wiki document/)
    })
  })

  describe('personal folder', () => {
    const ignoreFile = (): string => path.join(vaultDir(), 'personal', '.gitignore')

    it('ignores itself in git on the first doc written there', async () => {
      await svc.create({ title: 'Quiz log', name: 'personal/rydia-quiz-log' })
      expect(fs.readFileSync(ignoreFile(), 'utf8')).toBe('*\n')
      expect((await svc.read('personal/rydia-quiz-log'))?.title).toBe('Quiz log')
      expect((await svc.list()).map((d) => d.name)).toEqual(['personal/rydia-quiz-log'])
    })

    it('puts the ignore file back on an update and keeps an edited one', async () => {
      await svc.create({ title: 'Quiz log', name: 'personal/log' })
      fs.rmSync(ignoreFile())
      await svc.update('personal/log', { body: 'one' })
      expect(fs.readFileSync(ignoreFile(), 'utf8')).toBe('*\n')
      fs.writeFileSync(ignoreFile(), '*.md\n')
      await svc.update('personal/log', { body: 'two' })
      expect(fs.readFileSync(ignoreFile(), 'utf8')).toBe('*.md\n')
    })

    it('leaves other folders alone', async () => {
      await svc.create({ title: 'Setup', name: 'notes/setup' })
      expect(fs.existsSync(path.join(vaultDir(), 'notes', '.gitignore'))).toBe(false)
      expect(fs.existsSync(ignoreFile())).toBe(false)
    })
  })

  describe('delete', () => {
    it('removes the file and returns true', async () => {
      await svc.create({ title: 'Doomed' })
      expect(await svc.delete('doomed')).toBe(true)
      expect(docFiles()).toHaveLength(0)
      expect(await svc.read('doomed')).toBeNull()
    })

    it('returns false for a missing doc', async () => {
      await svc.create({ title: 'Exists' })
      expect(await svc.delete('missing')).toBe(false)
    })

    it('soft-deletes into .arch/ when archive is enabled', async () => {
      await svc.create({ title: 'Keeper' })
      const archDir = path.join(vaultDir(), '.arch')

      expect(await svc.delete('keeper', { archive: true })).toBe(true)
      // Gone from the vault + index…
      expect(docFiles()).toHaveLength(0)
      expect(await svc.read('keeper')).toBeNull()
      expect(await svc.list()).toHaveLength(0)
      // …but preserved under .arch/.
      expect(fs.readdirSync(archDir)).toEqual(['keeper.md'])
    })
  })

  describe('foreign frontmatter preservation', () => {
    it('preserves unknown frontmatter keys across an update', async () => {
      await svc.create({ title: 'Obsidian doc' })
      const file = docPath('obsidian-doc')
      const parsed = parseFrontmatter(fs.readFileSync(file, 'utf8'))
      parsed.data.tags = ['wiki', 'note']
      parsed.data.cssclass = 'pretty'
      fs.writeFileSync(file, stringifyFrontmatter(parsed.content, parsed.data))

      await svc.update('obsidian-doc', { body: 'new body' })
      const after = parseFrontmatter(fs.readFileSync(file, 'utf8')).data
      expect(after.tags).toEqual(['wiki', 'note'])
      expect(after.cssclass).toBe('pretty')
      expect((await svc.read('obsidian-doc'))!.extra.tags).toEqual(['wiki', 'note'])
    })
  })

  describe('atomic writes', () => {
    it('leaves no temp files behind', async () => {
      await svc.create({ title: 'A' })
      await svc.create({ title: 'B' })
      expect(fs.readdirSync(vaultDir()).every((f) => f.endsWith('.md'))).toBe(true)
    })
  })

  // ── Path-traversal guard ──────────────────────────────────────────────────────

  describe('path-traversal rejection', () => {
    it('rejects names that escape the vault on read/create/update', async () => {
      await expect(svc.read('../../etc/passwd')).rejects.toThrow(/escapes the vault/)
      await expect(svc.create({ title: 'Evil', name: '../escape' })).rejects.toThrow(
        /escapes the vault/
      )
      await svc.create({ title: 'Safe' })
      await expect(svc.update('../../outside', { body: 'x' })).rejects.toThrow(/escapes the vault/)
    })

    it('does not write outside the vault', async () => {
      await expect(svc.create({ title: 'Evil', name: '../../pwned' })).rejects.toThrow()
      expect(fs.existsSync(path.join(tmp, 'pwned.md'))).toBe(false)
    })
  })

  // ── Link extraction ───────────────────────────────────────────────────────────

  describe('link index — extraction', () => {
    it('extracts alias and heading link forms from a doc body', async () => {
      await svc.create({ title: 'Target' })
      await svc.create({
        title: 'Source',
        body: 'Links to [[target|the target]] and [[target#section]].'
      })
      const backlinks = await svc.getBacklinks('target')
      expect(backlinks).toHaveLength(1)
      expect(backlinks[0].source.name).toBe('source')
      expect(backlinks[0].links.map((l) => l.alias)).toEqual(['the target', undefined])
      expect(backlinks[0].links[1].heading).toBe('section')
    })
  })

  // ── Resolution precedence ─────────────────────────────────────────────────────

  describe('link resolution — precedence tiers', () => {
    it('tier 1: resolves a wiki filename', async () => {
      await svc.create({ title: 'Architecture' })
      const res = await svc.resolveLink('architecture')
      expect(res.status).toBe('wiki')
      expect(res.via).toBe('wiki-filename')
      expect(res.target!.name).toBe('architecture')
    })

    it('tier 1: resolves a wiki doc by its title form (caps + spaces → filename)', async () => {
      // `[[Kleron Overview]]` must resolve to the doc whose filename base is
      // `kleron-overview`: the link target and the name normalize to one key.
      // This is the shared normalization the renderer's styling mirror also uses
      // (regression: title-form links rendered red/"Create" when the two drifted).
      await svc.create({ title: 'Kleron Overview' })
      const res = await svc.resolveLink('Kleron Overview')
      expect(res.status).toBe('wiki')
      expect(res.via).toBe('wiki-filename')
      expect(res.target!.name).toBe('kleron-overview')
    })

    it('tier 2: resolves a card filename', async () => {
      const card = await kanban.createCard({ title: 'Build the engine' })
      const file = path.basename((await kanban.getCardPath(card.taskId))!, '.md')
      svc.invalidate()
      const res = await svc.resolveLink(file)
      expect(res.status).toBe('card')
      expect(res.via).toBe('card-filename')
      expect(res.target!.taskId).toBe(card.taskId)
    })

    it('tier 3: resolves a card title', async () => {
      const card = await kanban.createCard({ title: 'Wire up search' })
      svc.invalidate()
      const res = await svc.resolveLink('Wire up search')
      expect(res.status).toBe('card')
      expect(res.via).toBe('card-title')
      expect(res.target!.taskId).toBe(card.taskId)
    })

    it('tier 4: ULID-prefix fallback survives a title rename', async () => {
      const card = await kanban.createCard({ title: 'First Title' })
      await kanban.updateCard(card.taskId, { title: 'Completely Different' })
      svc.invalidate()
      // The old title no longer resolves...
      expect((await svc.resolveLink('First Title')).status).toBe('broken')
      // ...but the ULID still does.
      const res = await svc.resolveLink(card.taskId)
      expect(res.status).toBe('card')
      expect(res.via).toBe('ulid-prefix')
      expect(res.target!.taskId).toBe(card.taskId)
    })

    it('returns broken for an unknown target', async () => {
      await svc.create({ title: 'Lonely' })
      const res = await svc.resolveLink('does-not-exist')
      expect(res.status).toBe('broken')
      expect(res.target).toBeNull()
    })
  })

  describe('link resolution — collisions', () => {
    it('prefers a wiki doc over a board card (wiki > board)', async () => {
      await kanban.createCard({ title: 'Glossary' })
      await svc.create({ title: 'Glossary' })
      svc.invalidate()
      const res = await svc.resolveLink('glossary')
      expect(res.status).toBe('wiki')
      expect(res.via).toBe('wiki-filename')
    })

    it('prefers the newest card when two share a title, surfacing ambiguity', async () => {
      const older = await kanban.createCard({ title: 'Duplicate' })
      await wait()
      const newer = await kanban.createCard({ title: 'Duplicate' })
      svc.invalidate()
      const res = await svc.resolveLink('Duplicate')
      expect(res.target!.taskId).toBe(newer.taskId)
      expect(res.ambiguous).toHaveLength(1)
      expect(res.ambiguous![0].taskId).toBe(older.taskId)
    })
  })

  // ── Backlinks across wiki + board ──────────────────────────────────────────────

  describe('backlinks', () => {
    it('collects backlinks from both wiki docs and board cards', async () => {
      const target = await svc.create({ title: 'Hub' })
      await svc.create({ title: 'Doc Link', body: 'See [[hub]].' })
      await kanban.createCard({ title: 'Card Link', body: 'Depends on [[hub]].' })
      svc.invalidate()

      const backlinks = await svc.getBacklinks(target.name)
      const kinds = backlinks.map((b) => b.source.kind).sort()
      expect(kinds).toEqual(['card', 'wiki'])
    })

    it('returns no backlinks for an unlinked doc', async () => {
      await svc.create({ title: 'Island' })
      expect(await svc.getBacklinks('island')).toEqual([])
    })
  })

  // ── Full link map ───────────────────────────────────────────────────────────────

  describe('buildLinkIndex', () => {
    it('produces forward, reverse and broken maps', async () => {
      const a = await svc.create({ title: 'A', body: 'go to [[b]] and [[ghost]]' })
      const b = await svc.create({ title: 'B' })
      svc.invalidate()
      const index = await svc.buildLinkIndex()

      const aId = `wiki:${a.name}`
      const bId = `wiki:${b.name}`
      expect(index.outlinks[aId]).toEqual([bId])
      expect(index.backlinks[bId]).toEqual([aId])
      expect(index.broken[aId]).toEqual(['ghost'])
    })
  })

  // ── Incremental index update ───────────────────────────────────────────────────

  describe('incremental index update', () => {
    it('reflects a single new file via indexFile without a full rebuild', async () => {
      await svc.create({ title: 'Source', body: 'points at [[late]]' })
      // Build the index while the target is still missing → broken.
      expect((await svc.resolveLink('late')).status).toBe('broken')
      expect(await svc.getBacklinks('late')).toEqual([])

      // Simulate an external (agent/Obsidian) write the watcher observes.
      const file = docPath('late')
      fs.writeFileSync(
        file,
        stringifyFrontmatter('\n', { title: 'Late', created: 'x', updated: 'x' })
      )
      await svc.indexFile(file)

      // The single-file update is reflected without invalidating the whole cache.
      const res = await svc.resolveLink('late')
      expect(res.status).toBe('wiki')
      expect((await svc.getBacklinks('late')).map((bl) => bl.source.name)).toEqual(['source'])
    })

    it('drops a node from the index when its file is removed', async () => {
      await svc.create({ title: 'Temp' })
      expect((await svc.resolveLink('temp')).status).toBe('wiki')
      const file = docPath('temp')
      fs.unlinkSync(file)
      await svc.indexFile(file)
      expect((await svc.resolveLink('temp')).status).toBe('broken')
    })
  })

  // ── Search ───────────────────────────────────────────────────────────────────────

  describe('search', () => {
    it('scores title matches above body matches and returns excerpts', async () => {
      await svc.create({ title: 'Caching Strategy', body: 'A note about nothing in particular.' })
      await svc.create({
        title: 'Random Notes',
        body: 'We discuss caching at length here, caching twice.'
      })

      const results = await svc.search('caching')
      expect(results.map((r) => r.title)).toEqual(['Caching Strategy', 'Random Notes'])
      expect(results[1].excerpt).toContain('caching')
    })

    it('returns nothing for an empty query', async () => {
      await svc.create({ title: 'Anything' })
      expect(await svc.search('   ')).toEqual([])
    })
  })

  // ── Autocomplete index ─────────────────────────────────────────────────────────

  describe('getIndex', () => {
    it('lists both wiki docs and board cards as { name, title, kind }', async () => {
      await svc.create({ title: 'Doc One' })
      await kanban.createCard({ title: 'Card One' })
      svc.invalidate()
      const index = await svc.getIndex()
      const kinds = new Set(index.map((e) => e.kind))
      expect(kinds).toEqual(new Set(['wiki', 'card']))
      expect(index.some((e) => e.kind === 'wiki' && e.name === 'doc-one')).toBe(true)
      expect(index.some((e) => e.kind === 'card' && e.title === 'Card One')).toBe(true)
    })
  })
})

describe('WikiService link caches keyed by root (WS35-10)', () => {
  let a: string
  let b: string

  beforeEach(() => {
    a = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-wiki-a-'))
    b = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-wiki-b-'))
  })

  afterEach(() => {
    unshareLinkCache(a)
    fs.rmSync(a, { recursive: true, force: true })
    fs.rmSync(b, { recursive: true, force: true })
  })

  const writeDoc = (root: string, name: string): string => {
    const file = path.join(root, WIKI_DIR, `${name}.md`)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `---\ntitle: ${name}\n---\nbody\n`)
    return file
  }
  const names = async (svc: WikiService): Promise<string[]> =>
    (await svc.getIndex()).map((n) => n.name)

  it('shares a watched root cache across instances bound to it', async () => {
    shareLinkCache(a)
    writeDoc(a, 'one')
    const singleton = new WikiService(() => a)
    const bound = new WikiService(() => a)
    expect(await names(singleton)).toEqual(['one'])

    // The watcher's incremental update on one instance reaches the other.
    const two = writeDoc(a, 'two')
    await bound.indexFile(two)
    expect((await names(singleton)).sort()).toEqual(['one', 'two'])
  })

  it('never serves one root index for another root', async () => {
    writeDoc(a, 'in-a')
    writeDoc(b, 'in-b')
    let root = a
    const visible = new WikiService(() => root)
    expect(await names(visible)).toEqual(['in-a'])
    root = b
    expect(await names(visible)).toEqual(['in-b'])
  })
})

describe('WikiService spec anchors (K40)', () => {
  let tmp: string
  let svc: WikiService

  beforeEach(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-wiki-anchor-'))
    svc = new WikiService(() => tmp)
    await svc.create({
      name: 'specs/spec-x',
      title: 'Spec X',
      body: [
        '| Id | Decision |',
        '| --- | --- |',
        '| H21 | Exports stream to disk. |',
        '',
        '## CSV writer',
        '',
        'Writes rows as they arrive.',
        '',
        '## Retries ^retries',
        '',
        'Three attempts.'
      ].join('\n')
    })
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('resolves a decision id and a block id by doc name or link target', async () => {
    expect(await svc.resolveAnchor('specs/spec-x#H21')).toMatchObject({
      found: true,
      line: 3,
      kind: 'decision'
    })
    expect(await svc.resolveAnchor('spec-x#^retries')).toMatchObject({
      found: true,
      line: 9,
      kind: 'block',
      excerpt: '## Retries\n\nThree attempts.'
    })
  })

  it('reports a missing anchor, a missing doc and a malformed ref as not found', async () => {
    expect(await svc.resolveAnchor('spec-x#^gone')).toEqual({
      found: false,
      line: null,
      kind: 'block',
      excerpt: ''
    })
    expect((await svc.resolveAnchor('no-such-doc#H21')).found).toBe(false)
    expect((await svc.resolveAnchor('spec-x')).found).toBe(false)
  })

  it('writes a block id to the heading through the vault and resolves it', async () => {
    const res = await svc.ensureAnchor('spec-x', 'CSV writer')
    expect(res).toEqual({
      id: 'csv-writer',
      ref: 'specs/spec-x#^csv-writer',
      line: 5,
      created: true
    })
    const raw = fs.readFileSync(path.join(tmp, WIKI_DIR, 'specs/spec-x.md'), 'utf8')
    expect(raw).toContain('\n## CSV writer ^csv-writer\n')
    expect(await svc.resolveAnchor(res.ref)).toMatchObject({ found: true, line: 5 })
  })

  it('reuses an existing id without writing', async () => {
    const before = (await svc.read('specs/spec-x'))!.updated
    expect(await svc.ensureAnchor('spec-x', 'Retries')).toMatchObject({
      id: 'retries',
      created: false
    })
    expect((await svc.read('specs/spec-x'))!.updated).toBe(before)
  })

  it('keeps resolving after the heading is renamed', async () => {
    const { ref } = await svc.ensureAnchor('spec-x', 'CSV writer')
    const body = (await svc.read('specs/spec-x'))!.body.replace(
      '## CSV writer',
      '## Streaming CSV writer'
    )
    await svc.update('specs/spec-x', { body })
    expect(await svc.resolveAnchor(ref)).toMatchObject({
      found: true,
      line: 5,
      excerpt: '## Streaming CSV writer\n\nWrites rows as they arrive.'
    })
    // The renamed heading already carries an id, so citing it again reuses it.
    expect(await svc.ensureAnchor('spec-x', 'Streaming CSV writer')).toMatchObject({
      id: 'csv-writer',
      created: false
    })
  })

  it('throws for a missing doc or heading', async () => {
    await expect(svc.ensureAnchor('nope', 'CSV writer')).rejects.toThrow(/No wiki document/)
    await expect(svc.ensureAnchor('spec-x', 'Nowhere')).rejects.toThrow(/No heading/)
  })
})
