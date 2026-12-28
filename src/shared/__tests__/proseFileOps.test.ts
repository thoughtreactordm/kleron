import { describe, it, expect } from 'vitest'
import {
  emptyProseConfig,
  forgetProseRef,
  listProseRelativeLinks,
  moveProseRefs,
  placeInProseOrder,
  proseNewDocName,
  relocateProseRef,
  rewriteProseLinks,
  validateProseEntryName,
  validateProseWikiName,
  type ProseConfig
} from '../prose'

const R = '.'
const ref = (relPath: string): { rootId: string; relPath: string } => ({ rootId: R, relPath })

describe('proseNewDocName', () => {
  it('slugifies a title and seeds it as the heading', () => {
    expect(proseNewDocName('  Getting Started!  ')).toEqual({
      name: 'getting-started.md',
      title: 'Getting Started!'
    })
  })

  it('takes a typed markdown file name as-is, with no seed', () => {
    expect(proseNewDocName('Notes 2.md')).toEqual({ name: 'Notes 2.md', title: null })
  })

  it('falls back to untitled.md when the slug is empty', () => {
    expect(proseNewDocName('日本語')).toEqual({ name: 'untitled.md', title: '日本語' })
  })

  it('rejects an empty title', () => {
    expect(() => proseNewDocName('   ')).toThrow(/empty/)
  })
})

describe('validateProseEntryName', () => {
  it('rejects slashes, dots and reserved characters', () => {
    expect(() => validateProseEntryName('a/b')).toThrow(/slash/)
    expect(() => validateProseEntryName('..')).toThrow()
    expect(() => validateProseEntryName('what?')).toThrow(/character/)
    expect(validateProseEntryName('  Chapter 1  ')).toBe('Chapter 1')
  })
})

describe('placeInProseOrder', () => {
  it('moves a name before or after an anchor', () => {
    expect(placeInProseOrder(['a', 'b', 'c'], 'c', 'a', 'before')).toEqual(['c', 'a', 'b'])
    expect(placeInProseOrder(['a', 'b', 'c'], 'a', 'b', 'after')).toEqual(['b', 'a', 'c'])
    expect(placeInProseOrder(['a', 'b'], 'x', 'a', 'after')).toEqual(['a', 'x', 'b'])
  })
})

describe('moveProseRefs', () => {
  const base = (): ProseConfig => ({
    ...emptyProseConfig(),
    pins: [{ id: 'p1', ...ref('docs/guides') }],
    favorites: [ref('docs/guides/intro.md'), ref('other.md')],
    order: {
      '.:docs': ['guides', 'readme.md'],
      '.:docs/guides': ['setup.md', 'intro.md'],
      '.:archive': ['old.md']
    }
  })

  it('renames in place, keeping the slot in the parent order', () => {
    const next = moveProseRefs(base(), ref('docs/guides'), ref('docs/manual'))
    expect(next.order['.:docs']).toEqual(['manual', 'readme.md'])
    expect(next.order['.:docs/manual']).toEqual(['setup.md', 'intro.md'])
    expect(next.order['.:docs/guides']).toBeUndefined()
    expect(next.pins[0]).toMatchObject({ id: 'p1', relPath: 'docs/manual' })
    expect(next.favorites).toEqual([ref('docs/manual/intro.md'), ref('other.md')])
  })

  it('moving across folders drops the entry from the old folder order', () => {
    const next = moveProseRefs(base(), ref('docs/guides/intro.md'), ref('archive/intro.md'))
    expect(next.order['.:docs/guides']).toEqual(['setup.md'])
    expect(next.order['.:archive']).toEqual(['old.md'])
    expect(next.favorites[0]).toEqual(ref('archive/intro.md'))
  })

  it("doesn't touch siblings sharing a name prefix", () => {
    const config = { ...base(), order: { '.:docs/guides-old': ['x.md'] } }
    expect(moveProseRefs(config, ref('docs/guides'), ref('docs/g')).order).toEqual({
      '.:docs/guides-old': ['x.md']
    })
  })
})

describe('relocateProseRef', () => {
  it('follows refs under the moved path only', () => {
    expect(relocateProseRef(ref('a/b/c.md'), ref('a/b'), ref('z'))).toEqual(ref('z/c.md'))
    expect(relocateProseRef(ref('a/bb.md'), ref('a/b'), ref('z'))).toBeNull()
  })
})

describe('forgetProseRef', () => {
  it('drops pins, favorites and order at or under a deleted folder', () => {
    const config: ProseConfig = {
      ...emptyProseConfig(),
      pins: [
        { id: 'p1', ...ref('docs/guides') },
        { id: 'p2', ...ref('docs') }
      ],
      favorites: [ref('docs/guides/intro.md')],
      order: { '.:docs': ['guides', 'a.md'], '.:docs/guides': ['intro.md'] }
    }
    const next = forgetProseRef(config, ref('docs/guides'))
    expect(next.pins.map((p) => p.id)).toEqual(['p2'])
    expect(next.favorites).toEqual([])
    expect(next.order).toEqual({ '.:docs': ['a.md'] })
  })
})

describe('rewriteProseLinks', () => {
  const doc = (from: string, to: string, text: string): string =>
    rewriteProseLinks(text, from, to, { from, to })

  it('re-bases image and doc links when a doc changes folder', () => {
    const text = '![shot](./img.png)\nSee [setup](setup.md "Setup") and [up](../top.md).'
    expect(doc('/p/docs/intro.md', '/p/archive/old/intro.md', text)).toBe(
      '![shot](../../docs/img.png)\nSee [setup](../../docs/setup.md "Setup") and [up](../../top.md).'
    )
  })

  it('keeps ./ when the new path stays inside the folder', () => {
    expect(doc('/p/a/x.md', '/p/x.md', '![](./a-img/i.png)')).toBe('![](./a/a-img/i.png)')
  })

  it('leaves links alone on a rename within the same folder', () => {
    const text = '![](./img.png) [a](b.md) [self](./x.md)'
    expect(doc('/p/x.md', '/p/y.md', text)).toBe('![](./img.png) [a](b.md) [self](./y.md)')
  })

  it('skips absolute URLs, anchors, code spans and fenced code', () => {
    const text = [
      '[web](https://example.com/a.md) [top](#intro) [abs](/root.md)',
      '`![](./img.png)`',
      '```',
      '![](./img.png)',
      '```',
      '![](./img.png)'
    ].join('\n')
    expect(doc('/p/a/x.md', '/p/b/x.md', text)).toBe(
      [
        '[web](https://example.com/a.md) [top](#intro) [abs](/root.md)',
        '`![](./img.png)`',
        '```',
        '![](./img.png)',
        '```',
        '![](../a/img.png)'
      ].join('\n')
    )
  })

  it('keeps query, hash, encoding and angle brackets', () => {
    expect(doc('/p/a/x.md', '/p/b/x.md', '[s](setup.md#install) ![](my%20pic.png)')).toBe(
      '[s](../a/setup.md#install) ![](../a/my%20pic.png)'
    )
    expect(doc('/p/a/x.md', '/p/b/x.md', '[n](my%20file%231.md#top)')).toBe(
      '[n](../a/my%20file%231.md#top)'
    )
    expect(doc('/p/a/x.md', '/p/b/x.md', '![](<my pic.png>)')).toBe('![](<../a/my pic.png>)')
  })

  it('rewrites reference definitions and html src/href', () => {
    const text = '[logo]: ./logo.svg\n<img src="./img.png" alt="x">'
    expect(doc('/p/a/x.md', '/p/b/x.md', text)).toBe(
      '[logo]: ../a/logo.svg\n<img src="../a/img.png" alt="x">'
    )
  })

  it('follows siblings that moved with a folder, re-bases links leaving it', () => {
    const move = { from: '/p/a', to: '/p/deep/a' }
    const text = '![](./img.png) [up](../top.md)'
    expect(rewriteProseLinks(text, '/p/a/x.md', '/p/deep/a/x.md', move)).toBe(
      '![](./img.png) [up](../../top.md)'
    )
  })
})

describe('listProseRelativeLinks', () => {
  it('keeps parentheses in a file name', () => {
    expect(listProseRelativeLinks('(![](a/shot(1).png), [n](b.md))', '/p/a.md')).toEqual([
      { dest: 'a/shot(1).png', target: '/p/a/shot(1).png' },
      { dest: 'b.md', target: '/p/b.md' }
    ])
  })

  it('decodes an escaped # or ? in a file name', () => {
    expect(listProseRelativeLinks('![](shot%231.png#top)', '/p/a.md')).toEqual([
      { dest: 'shot%231.png#top', target: '/p/shot#1.png' }
    ])
  })

  it('resolves relative links and images, skipping URLs, anchors and code', () => {
    const text = [
      '![shot](assets/a%20b.png) [next](./next.md#top) [web](https://x.dev)',
      '[up](../notes/n.md) [here](#section) <img src="assets/c.png">',
      '`[code](assets/no.png)`',
      '```',
      '![fenced](assets/no.png)',
      '```',
      '[ref]: <../ref doc.md>'
    ].join('\n')
    expect(listProseRelativeLinks(text, '/p/docs/doc.md')).toEqual([
      { dest: 'assets/a%20b.png', target: '/p/docs/assets/a b.png' },
      { dest: './next.md#top', target: '/p/docs/next.md' },
      { dest: '../notes/n.md', target: '/p/notes/n.md' },
      { dest: 'assets/c.png', target: '/p/docs/assets/c.png' },
      { dest: '<../ref doc.md>', target: '/p/ref doc.md' }
    ])
  })

  it('keeps asset links unchanged when the doc and its assets move together', () => {
    const text = '![a](assets/a.png) [n](./next.md)'
    const move = { from: '/p/docs/assets', to: '/p/.kleron/wiki/assets' }
    expect(rewriteProseLinks(text, '/p/docs/doc.md', '/p/.kleron/wiki/doc.md', move)).toBe(
      '![a](assets/a.png) [n](../../docs/next.md)'
    )
  })
})

describe('validateProseWikiName', () => {
  it('accepts slugs, nested slugs and a trailing .md', () => {
    expect(validateProseWikiName(' my-notes ')).toBe('my-notes')
    expect(validateProseWikiName('specs/v2-plan.md')).toBe('specs/v2-plan')
  })

  it('rejects empty, uppercase, spaced and traversing names', () => {
    for (const bad of ['', 'My Notes', 'a//b', '../x', 'a/', 'trailing-']) {
      expect(() => validateProseWikiName(bad)).toThrow()
    }
  })
})
