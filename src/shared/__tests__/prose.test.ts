import { describe, it, expect } from 'vitest'
import {
  addProsePin,
  emptyProseConfig,
  normalizeProseRelPath,
  parseProseConfig,
  proseOrderKey,
  proseImageExt,
  proseImageName,
  pruneProseConfig,
  pushProseRecent,
  removeProsePin,
  resolveProseImageSrc,
  serializeProseConfig,
  setProseFavorite,
  setProseOrder,
  sortByProseOrder,
  translateProseRoots,
  type ProseConfig,
  type ProseRef
} from '../prose'

const byName = (s: string): string => s

describe('sortByProseOrder', () => {
  it('puts ordered names first, in order, then the rest alphabetically', () => {
    const names = ['zeta.md', 'alpha.md', 'intro.md', 'Beta.md', 'setup.md']
    expect(sortByProseOrder(names, byName, ['setup.md', 'intro.md'])).toEqual([
      'setup.md',
      'intro.md',
      'alpha.md',
      'Beta.md',
      'zeta.md'
    ])
  })

  it('ignores order entries for missing children and duplicate entries', () => {
    expect(sortByProseOrder(['b', 'a'], byName, ['gone', 'b', 'b'])).toEqual(['b', 'a'])
  })

  it('sorts numerically when there is no order', () => {
    expect(sortByProseOrder(['ch10', 'ch2', 'ch1'], byName)).toEqual(['ch1', 'ch2', 'ch10'])
  })

  it('does not mutate its input', () => {
    const names = ['b', 'a']
    sortByProseOrder(names, byName)
    expect(names).toEqual(['b', 'a'])
  })
})

describe('pruneProseConfig', () => {
  const files = new Set(['.:docs', '.:docs/intro.md', '.:docs/guides', 'site:blog'])
  const exists = (ref: ProseRef): boolean => files.has(`${ref.rootId}:${ref.relPath}`)

  const config: ProseConfig = {
    version: 1,
    pins: [{ id: 'p1', rootId: '.', relPath: 'gone' }],
    favorites: [
      { rootId: '.', relPath: 'docs/intro.md' },
      { rootId: '.', relPath: 'docs/deleted.md' },
      { rootId: '../other', relPath: 'unknown.md' }
    ],
    order: {
      [proseOrderKey('.', 'docs')]: ['guides', 'deleted.md', 'intro.md', 'guides'],
      [proseOrderKey('.', 'removed')]: ['x.md'],
      [proseOrderKey('.', 'docs/guides')]: ['gone.md'],
      [proseOrderKey('../other', 'notes')]: ['a.md']
    }
  }

  const pruned = pruneProseConfig(config, { rootIds: ['.', 'site'], exists })

  it('drops missing children and duplicates from order lists', () => {
    expect(pruned.order['.:docs']).toEqual(['guides', 'intro.md'])
  })

  it('drops order entries for missing folders and lists left empty', () => {
    expect(pruned.order['.:removed']).toBeUndefined()
    expect(pruned.order['.:docs/guides']).toBeUndefined()
  })

  it('drops favorites that no longer exist', () => {
    expect(pruned.favorites).toContainEqual({ rootId: '.', relPath: 'docs/intro.md' })
    expect(pruned.favorites).not.toContainEqual({ rootId: '.', relPath: 'docs/deleted.md' })
  })

  it('keeps entries under roots it cannot check', () => {
    expect(pruned.favorites).toContainEqual({ rootId: '../other', relPath: 'unknown.md' })
    expect(pruned.order['../other:notes']).toEqual(['a.md'])
  })

  it('never prunes pins', () => {
    expect(pruned.pins).toEqual(config.pins)
  })

  it('leaves its input untouched', () => {
    expect(config.order['.:docs']).toHaveLength(4)
  })
})

describe('parse / serialize', () => {
  it('round-trips to identical text', () => {
    let config = emptyProseConfig()
    config = addProsePin(config, { rootId: '.', relPath: 'docs' }, 'p1', 'Docs').config
    config = setProseFavorite(config, { rootId: '.', relPath: 'docs/a.md' }, true)
    config = setProseOrder(config, { rootId: '.', relPath: 'docs' }, ['b.md', 'a.md'])
    const text = serializeProseConfig(config)
    expect(serializeProseConfig(parseProseConfig(text))).toBe(text)
  })

  it('serializes order keys in a stable order', () => {
    const a = { ...emptyProseConfig(), order: { 'z:': ['1'], 'a:': ['2'] } }
    const b = { ...emptyProseConfig(), order: { 'a:': ['2'], 'z:': ['1'] } }
    expect(serializeProseConfig(a)).toBe(serializeProseConfig(b))
  })

  it('fills missing sections with defaults', () => {
    expect(parseProseConfig('{"version":1}')).toEqual(emptyProseConfig())
  })

  it.each([
    ['not json', /invalid JSON/],
    ['[]', /JSON object/],
    ['{"version":2}', /unsupported version/],
    ['{"version":1,"pins":{}}', /"pins" must be an array/],
    ['{"version":1,"pins":[{"rootId":".","relPath":"a"}]}', /"id"/],
    ['{"version":1,"favorites":[{"rootId":".","relPath":"../x"}]}', /escapes/],
    ['{"version":1,"order":{".:":[1]}}', /array of names/]
  ])('rejects %s', (text, message) => {
    expect(() => parseProseConfig(text)).toThrow(message)
  })
})

describe('mutations', () => {
  it('pinning an already-pinned folder is a no-op', () => {
    const first = addProsePin(emptyProseConfig(), { rootId: '.', relPath: 'docs' }, 'p1')
    const again = addProsePin(first.config, { rootId: '.', relPath: 'docs' }, 'p2')
    expect(again.pin.id).toBe('p1')
    expect(serializeProseConfig(again.config)).toBe(serializeProseConfig(first.config))
  })

  it('unpin removes by id', () => {
    const { config } = addProsePin(emptyProseConfig(), { rootId: '.', relPath: 'docs' }, 'p1')
    expect(removeProsePin(config, 'p1').pins).toEqual([])
  })

  it('favoriting twice is a no-op', () => {
    const ref = { rootId: '.', relPath: 'a.md' }
    const once = setProseFavorite(emptyProseConfig(), ref, true)
    expect(setProseFavorite(once, ref, true)).toBe(once)
    expect(setProseFavorite(once, ref, false).favorites).toEqual([])
  })

  it('setOrder de-duplicates, clears on empty, and rejects path-like names', () => {
    const folder = { rootId: '.', relPath: 'docs' }
    const ordered = setProseOrder(emptyProseConfig(), folder, ['b', 'a', 'b'])
    expect(ordered.order['.:docs']).toEqual(['b', 'a'])
    expect(setProseOrder(ordered, folder, []).order).toEqual({})
    expect(() => setProseOrder(ordered, folder, ['../x'])).toThrow()
  })

  it('pushProseRecent moves to front, de-duplicates and caps', () => {
    const a = { rootId: '.', relPath: 'a.md' }
    const b = { rootId: '.', relPath: 'b.md' }
    const c = { rootId: '.', relPath: 'c.md' }
    expect(pushProseRecent([a, b], b)).toEqual([b, a])
    expect(pushProseRecent([a, b], c, 2)).toEqual([c, a])
  })
})

describe('translateProseRoots', () => {
  it('renames known roots, including order keys, and drops unknown ones', () => {
    const config: ProseConfig = {
      version: 1,
      pins: [
        { id: 'p1', rootId: '.', relPath: 'docs' },
        { id: 'p2', rootId: '../gone', relPath: '' }
      ],
      favorites: [{ rootId: '../site', relPath: 'blog/a.md' }],
      order: { '.:docs': ['a'], '../site:blog': ['b'], '../gone:': ['c'] }
    }
    const map = new Map([
      ['.', 'ID_PM'],
      ['../site', 'ID_SITE']
    ])
    expect(translateProseRoots(config, map)).toEqual({
      version: 1,
      pins: [{ id: 'p1', rootId: 'ID_PM', relPath: 'docs' }],
      favorites: [{ rootId: 'ID_SITE', relPath: 'blog/a.md' }],
      order: { 'ID_PM:docs': ['a'], 'ID_SITE:blog': ['b'] }
    })
  })
})

describe('normalizeProseRelPath', () => {
  it('normalizes separators and dots', () => {
    expect(normalizeProseRelPath('./docs\\guides/')).toBe('docs/guides')
    expect(normalizeProseRelPath('')).toBe('')
  })

  it('rejects absolute and escaping paths', () => {
    expect(() => normalizeProseRelPath('/etc')).toThrow()
    expect(() => normalizeProseRelPath('C:/x')).toThrow()
    expect(() => normalizeProseRelPath('docs/../../x')).toThrow()
  })
})

describe('images (WS27-13)', () => {
  it('takes the extension from the MIME type, else a known file extension', () => {
    expect(proseImageExt('image/png')).toBe('png')
    expect(proseImageExt('image/jpeg; charset=binary')).toBe('jpg')
    expect(proseImageExt('image/svg+xml')).toBe('svg')
    expect(proseImageExt('', 'Photo.JPEG')).toBe('jpeg')
    expect(proseImageExt('application/octet-stream', 'shot.webp')).toBe('webp')
    expect(proseImageExt('application/pdf', 'doc.pdf')).toBeNull()
    expect(proseImageExt('', 'noext')).toBeNull()
  })

  it('names an image after its doc and hash', () => {
    expect(proseImageName('My Notes.md', 'a1b2c3d4', 'png')).toBe('my-notes-a1b2c3d4.png')
    expect(proseImageName('???.md', 'a1b2c3d4', 'gif')).toBe('image-a1b2c3d4.gif')
  })

  it('resolves relative srcs against the doc folder only', () => {
    const doc = '/home/me/notes/ch1/draft.md'
    expect(resolveProseImageSrc(doc, 'assets/draft-1.png')).toBe(
      '/home/me/notes/ch1/assets/draft-1.png'
    )
    expect(resolveProseImageSrc(doc, './assets/a%20b.png')).toBe(
      '/home/me/notes/ch1/assets/a b.png'
    )
    expect(resolveProseImageSrc(doc, 'assets/shot%231.png')).toBe(
      '/home/me/notes/ch1/assets/shot#1.png'
    )
    expect(resolveProseImageSrc(doc, '../shared/x.png?v=2')).toBe('/home/me/notes/shared/x.png')
    expect(resolveProseImageSrc('C:\\notes\\draft.md', 'assets/x.png')).toBe(
      'C:/notes/assets/x.png'
    )
    expect(resolveProseImageSrc(doc, 'https://example.com/x.png')).toBeNull()
    expect(resolveProseImageSrc(doc, 'data:image/png;base64,AAAA')).toBeNull()
    expect(resolveProseImageSrc(doc, '/abs/x.png')).toBeNull()
    expect(resolveProseImageSrc(doc, '')).toBeNull()
  })
})
