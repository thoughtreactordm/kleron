import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_THEME_ID,
  MAX_THEME_CSS_BYTES,
  MAX_THEME_FILE_BYTES,
  THEME_FILE_EXTENSION,
  THEME_SCHEMA_VERSION,
  type KleronThemeFile,
  type ThemeCssUpdatedEvent
} from '@shared/theme'
import { createThemeStore, type ThemeStore, type ThemeStoreDiagnostic } from '../themeStore'

function makeTheme(overrides: Partial<KleronThemeFile> = {}): KleronThemeFile {
  return {
    schemaVersion: THEME_SCHEMA_VERSION,
    id: 'nord-night',
    name: 'Nord Night',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    baseTheme: DEFAULT_THEME_ID,
    colorMode: 'dark',
    darkSurface: 'dim',
    tokens: {
      'color.primary': { mode: 'seed', seed: '#88c0d0' }
    },
    polish: { depth: false, sheen: true, glass: false },
    customCss: '/* initial */',
    ...overrides
  }
}

describe('themeStore', () => {
  let tmpDir: string
  let themesDir: string
  let diagnostics: ThemeStoreDiagnostic[]
  let cssEvents: ThemeCssUpdatedEvent[]
  let onThemesChanged: ReturnType<typeof vi.fn<() => void>>
  let store: ThemeStore

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kleron-theme-store-'))
    themesDir = path.join(tmpDir, 'themes')
    diagnostics = []
    cssEvents = []
    onThemesChanged = vi.fn<() => void>()
    store = createThemeStore(themesDir, {
      onDiagnostics: (event) => diagnostics.push(event),
      onThemesChanged,
      onCssUpdated: (event) => cssEvents.push(event)
    })
  })

  afterEach(async () => {
    store.stopWatching()
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('returns an empty list when the themes directory does not exist', async () => {
    expect(await store.list()).toEqual([])
  })

  it('saves, preserves createdAt, updates updatedAt, and sorts themes by name', async () => {
    const first = await store.save(makeTheme({ id: 'zebra', name: 'Zebra' }))
    await new Promise((resolve) => setTimeout(resolve, 10))
    const updated = await store.save(
      makeTheme({
        id: 'zebra',
        name: 'Zebra',
        createdAt: '2020-01-01T00:00:00.000Z',
        description: 'Updated'
      })
    )
    expect(updated.theme.createdAt).toBe(first.theme.createdAt)
    expect(updated.theme.updatedAt).not.toBe(first.theme.updatedAt)

    await store.save(makeTheme({ id: 'alpha', name: 'Alpha' }))
    const listed = await store.list()
    expect(listed.map((t) => t.name)).toEqual(['Alpha', 'Zebra'])
    expect(onThemesChanged).toHaveBeenCalledTimes(3)
  })

  it('skips corrupt, oversized, and unsupported files on list', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {
      // expected warnings while testing corrupt/oversized files
    })
    try {
      await store.save(makeTheme())
      await fs.writeFile(path.join(themesDir, `bad-json${THEME_FILE_EXTENSION}`), '{nope', 'utf8')
      await fs.writeFile(
        path.join(themesDir, `bad-ver${THEME_FILE_EXTENSION}`),
        JSON.stringify({ ...makeTheme({ id: 'bad-ver' }), schemaVersion: 99 }),
        'utf8'
      )
      await fs.writeFile(
        path.join(themesDir, `huge${THEME_FILE_EXTENSION}`),
        ' '.repeat(MAX_THEME_FILE_BYTES + 1),
        'utf8'
      )

      const listed = await store.list()
      expect(listed.map((t) => t.id)).toEqual(['nord-night'])
      expect(diagnostics.filter((d) => d.tag === 'themes:load-skipped')).toHaveLength(3)
      expect(warnSpy).toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('deletes theme JSON and companion CSS idempotently and rejects traversal IDs', async () => {
    await store.save(makeTheme())
    const { path: cssPath } = await store.materializeCss('nord-night')
    expect(await fs.readFile(cssPath, 'utf8')).toBe('/* initial */')

    await store.delete('nord-night')
    expect(await store.list()).toEqual([])
    await expect(fs.stat(cssPath)).rejects.toThrow()

    await expect(store.delete('nord-night')).resolves.toEqual({ ok: true })
    await expect(store.delete('../escape')).rejects.toThrow('Invalid theme ID')
  })

  it('imports valid, orphan-containing, colliding, and invalid files cleanly', async () => {
    await store.save(makeTheme({ id: 'shared-id', name: 'Existing' }))

    const incomingPath = path.join(tmpDir, 'incoming.kleron-theme.json')
    await fs.writeFile(
      incomingPath,
      JSON.stringify(
        makeTheme({
          id: 'shared-id',
          name: 'Imported',
          tokens: { 'future.token': '#abcdef' }
        })
      ),
      'utf8'
    )

    const imported = await store.importFromFile(incomingPath)
    expect(imported).toMatchObject({
      ok: true,
      renamedId: true,
      orphanTokens: ['future.token']
    })
    if ('ok' in imported && imported.ok) {
      expect(imported.theme.id).toBe('shared-id-2')
      expect(imported.theme.tokens['future.token']).toBe('#abcdef')
    }
    expect(diagnostics.some((d) => d.tag === 'themes:orphan-tokens')).toBe(true)

    const invalidJson = path.join(tmpDir, 'invalid.json')
    await fs.writeFile(invalidJson, '{not valid', 'utf8')
    expect(await store.importFromFile(invalidJson)).toMatchObject({
      ok: false,
      code: 'invalid-json'
    })

    const badVersion = path.join(tmpDir, 'v99.json')
    await fs.writeFile(
      badVersion,
      JSON.stringify({ ...makeTheme({ id: 'v99' }), schemaVersion: 99 }),
      'utf8'
    )
    expect(await store.importFromFile(badVersion)).toMatchObject({
      ok: false,
      code: 'unsupported-version'
    })

    const oversizedFile = path.join(tmpDir, 'big.json')
    await fs.writeFile(oversizedFile, ' '.repeat(MAX_THEME_FILE_BYTES + 1), 'utf8')
    expect(await store.importFromFile(oversizedFile)).toMatchObject({
      ok: false,
      code: 'file-too-large'
    })

    const oversizedCss = path.join(tmpDir, 'big-css.json')
    await fs.writeFile(
      oversizedCss,
      JSON.stringify(makeTheme({ id: 'big-css', customCss: 'x'.repeat(MAX_THEME_CSS_BYTES + 1) })),
      'utf8'
    )
    expect(await store.importFromFile(oversizedCss)).toMatchObject({
      ok: false,
      code: 'css-too-large'
    })
    expect(diagnostics.some((d) => d.tag === 'themes:css-rejected')).toBe(true)
  })

  it('exports a portable JSON file that re-imports cleanly', async () => {
    const theme = makeTheme({ id: 'portable', name: 'Portable Theme' })
    const exportPath = path.join(tmpDir, `exported${THEME_FILE_EXTENSION}`)
    const exported = await store.exportToFile(theme, exportPath)
    expect(exported).toEqual({ ok: true, path: exportPath })

    const reimported = await store.importFromFile(exportPath)
    expect(reimported).toMatchObject({ ok: true })
    if ('ok' in reimported && reimported.ok) {
      expect(reimported.theme.id).toBe('portable')
      expect(reimported.theme.polish).toEqual(theme.polish)
      expect(reimported.theme.customCss).toBe(theme.customCss)
    }
  })

  it('materializes CSS, syncs valid edits back to JSON, and rejects oversized edits', async () => {
    await store.save(makeTheme({ id: 'styled', name: 'Styled', customCss: '/* v1 */' }))
    const { path: cssPath } = await store.materializeCss('styled')
    expect(await fs.readFile(cssPath, 'utf8')).toBe('/* v1 */')

    const filename = path.basename(cssPath)
    await fs.writeFile(cssPath, '/* v2 */', 'utf8')
    await store.syncCssFromDisk(filename)

    const updated = await store.get('styled')
    expect(updated?.customCss).toBe('/* v2 */')
    expect(cssEvents.at(-1)).toEqual({ id: 'styled', path: cssPath, css: '/* v2 */' })

    // Oversized CSS edit should emit an error and leave the saved JSON untouched.
    await fs.writeFile(cssPath, 'a'.repeat(MAX_THEME_CSS_BYTES + 1), 'utf8')
    await store.syncCssFromDisk(filename)
    expect(cssEvents.at(-1)?.css).toBeNull()
    expect(cssEvents.at(-1)?.error).toContain('128 KB')
    expect((await store.get('styled'))?.customCss).toBe('/* v2 */')
  })

  it('seeds materialized CSS from live initialCss for both draft and active named themes (WS67-4)', async () => {
    const { path: draftPath } = await store.materializeCss(undefined, '/* draft live */')
    expect(await fs.readFile(draftPath, 'utf8')).toBe('/* draft live */')

    await fs.writeFile(draftPath, '/* draft updated */', 'utf8')
    await store.syncCssFromDisk(path.basename(draftPath))
    expect(cssEvents.at(-1)).toEqual({
      id: null,
      path: draftPath,
      css: '/* draft updated */'
    })

    await store.save(makeTheme({ id: 'live-css', name: 'Live CSS', customCss: '/* saved */' }))
    const { path: namedPath } = await store.materializeCss('live-css', '/* unsaved inline */')
    expect(await fs.readFile(namedPath, 'utf8')).toBe('/* unsaved inline */')
  })
})
