import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listProseDocs, searchProsePins, type ProseSearchPin } from '../proseSearch'

let tmp: string

function write(rel: string, text: string): void {
  const abs = path.join(tmp, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, text)
}

function pin(id: string, rootId: string, rootRel: string, relPath: string): ProseSearchPin {
  const rootPath = path.join(tmp, rootRel)
  return { id, ref: { rootId, relPath }, rootPath, path: path.join(rootPath, relPath) }
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prose-search-'))
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('searchProsePins', () => {
  it('finds a phrase that only appears in the body of a doc in a non-PM-root pin', async () => {
    write('pm/docs/intro.md', '# Intro\n\nNothing to see.\n')
    write('site/content/guide/setup.md', '# Setup\n\nRun the quiet harbour script first.\n')
    const results = await searchProsePins(
      [pin('p1', 'pm', 'pm', 'docs'), pin('p2', 'site', 'site', 'content')],
      'quiet harbour'
    )
    expect(results).toHaveLength(1)
    expect(results![0]).toMatchObject({
      pinId: 'p2',
      ref: { rootId: 'site', relPath: 'content/guide/setup.md' },
      title: 'Setup'
    })
    expect(results![0].excerpt).toContain('quiet harbour script')
  })

  it('titles from front matter, then heading, then file name; skips hidden folders', async () => {
    write('r/a.md', '---\ntitle: "Front Title"\n---\n# Heading\nkeyword\n')
    write('r/b.md', 'no heading keyword\n')
    write('r/.hidden/c.md', 'keyword\n')
    write('r/node_modules/d.md', 'keyword\n')
    const results = await searchProsePins([pin('p', 'r', 'r', '')], 'keyword')
    expect(results!.map((r) => r.title).sort()).toEqual(['Front Title', 'b'])
  })

  it('credits a doc under nested pins to the innermost one, once', async () => {
    write('r/notes/deep/x.md', 'needle\n')
    const results = await searchProsePins(
      [pin('outer', 'r', 'r', ''), pin('inner', 'r', 'r', 'notes')],
      'needle'
    )
    expect(results!.map((r) => r.pinId)).toEqual(['inner'])
  })

  it('resolves to null once a newer search supersedes it', async () => {
    write('r/x.md', 'needle\n')
    expect(await searchProsePins([pin('p', 'r', 'r', '')], 'needle', () => true)).toBeNull()
  })

  it('returns nothing for a blank query or a missing pin folder', async () => {
    expect(await searchProsePins([pin('p', 'r', 'r', 'gone')], 'needle')).toEqual([])
    expect(await searchProsePins([pin('p', 'r', 'r', '')], '   ')).toEqual([])
  })
})

describe('listProseDocs', () => {
  it('lists markdown docs under a folder, capped, counting oversized and unlisted ones', async () => {
    write('f/a.md', '# A\n')
    write('f/sub/b.mdx', '# B\n')
    write('f/sub/c.md', '# C\n')
    write('f/notes.txt', 'not prose\n')
    write('f/.hidden/d.md', '# D\n')
    write('f/big.md', 'x'.repeat(1024 * 1024 + 1))
    const all = await listProseDocs(path.join(tmp, 'f'), 10)
    expect(all.total).toBe(3)
    expect(all.oversized).toBe(1)
    expect(all.paths.map((p) => p.slice(p.lastIndexOf('/f/') + 3)).sort()).toEqual([
      'a.md',
      'sub/b.mdx',
      'sub/c.md'
    ])

    const capped = await listProseDocs(path.join(tmp, 'f'), 2)
    expect(capped.paths).toHaveLength(2)
    expect(capped.total).toBe(3)
  })
})
