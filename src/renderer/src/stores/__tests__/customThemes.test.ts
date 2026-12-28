import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { DEFAULT_THEME_ID, THEME_SCHEMA_VERSION, type KleronThemeFile } from '@shared/theme'
import { notifyError } from '@renderer/utils/notifyError'
import { useSettingsStore } from '../settings'
import { useCustomThemesStore } from '../customThemes'

const openFileMock = vi.fn().mockResolvedValue(true)

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: vi.fn() }))
vi.mock('@renderer/composables/useEditorPanel', () => ({
  useEditorPanel: () => ({ openFile: openFileMock })
}))

function makeTheme(overrides: Partial<KleronThemeFile> = {}): KleronThemeFile {
  return {
    schemaVersion: THEME_SCHEMA_VERSION,
    id: 'midnight',
    name: 'Midnight',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    baseTheme: 'nocturne',
    colorMode: 'dark',
    darkSurface: 'dim',
    tokens: {
      'color.primary': { mode: 'seed', seed: '#6366f1' },
      'shape.radius': '0.5rem'
    },
    polish: { depth: true, sheen: false, glass: false },
    customCss: '/* custom */',
    ...overrides
  }
}

describe('customThemes store', () => {
  const toastAdd = vi.fn()
  const settingsSet = vi.fn()
  const themesList = vi.fn()
  const themesSave = vi.fn()
  const themesDelete = vi.fn()
  const themesImport = vi.fn()
  const themesExport = vi.fn()
  const themesOpenCssInEditor = vi.fn()
  const onThemesChanged = vi.fn(() => () => {})
  const onThemesCssUpdated = vi.fn(() => () => {})

  beforeEach(() => {
    setActivePinia(createPinia())
    toastAdd.mockReset()
    settingsSet.mockReset().mockResolvedValue(undefined)
    themesList.mockReset().mockResolvedValue([])
    themesSave.mockReset()
    themesDelete.mockReset().mockResolvedValue({ ok: true })
    themesImport.mockReset()
    themesExport.mockReset()
    themesOpenCssInEditor.mockReset()
    onThemesChanged.mockClear()
    onThemesCssUpdated.mockClear()
    openFileMock.mockReset().mockResolvedValue(true)
    vi.mocked(notifyError).mockReset()

    vi.stubGlobal('useToast', () => ({ add: toastAdd }))
    vi.stubGlobal('window', {
      api: {
        settingsSet,
        themesList,
        themesSave,
        themesDelete,
        themesImport,
        themesExport,
        themesOpenCssInEditor,
        onThemesChanged,
        onThemesCssUpdated
      }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('hydrates and clears stale activeCustomId without wiping theme.overrides', async () => {
    const settings = useSettingsStore()
    await settings.set('theme.activeCustomId', 'deleted-id')
    await settings.set('theme.overrides', { 'shape.radius': '0.5rem' })
    themesList.mockResolvedValue([makeTheme()])

    const store = useCustomThemesStore()
    await store.hydrate()

    expect(store.loaded).toBe(true)
    expect(store.themes).toHaveLength(1)
    expect(settings.get('theme.activeCustomId')).toBeNull()
    expect(settings.get('theme.overrides')).toEqual({ 'shape.radius': '0.5rem' })
    expect(store.hasLegacyTweaks).toBe(true)
  })

  it('tracks legacy tweaks and clears the banner once saved as a theme', async () => {
    const settings = useSettingsStore()
    await settings.set('theme.overrides', { 'shape.radius': '0.375rem' })

    const store = useCustomThemesStore()
    expect(store.hasLegacyTweaks).toBe(true)

    const saved = makeTheme({
      id: 'my-kleron',
      name: 'My Kleron',
      baseTheme: DEFAULT_THEME_ID,
      tokens: { 'shape.radius': '0.375rem' }
    })
    themesSave.mockResolvedValue({ ok: true, theme: saved, orphanTokens: [], warnings: [] })

    await store.saveAsTheme({ name: 'My Kleron' })
    expect(settings.get('theme.activeCustomId')).toBe('my-kleron')
    expect(store.hasLegacyTweaks).toBe(false)
    expect(store.isDirty).toBe(false)
  })

  it('hydrates before saveAsTheme to avoid colliding with an existing saved theme', async () => {
    themesList.mockResolvedValue([makeTheme({ id: 'midnight', name: 'Midnight' })])
    themesSave.mockImplementation(async ({ theme: incoming }: { theme: KleronThemeFile }) => ({
      ok: true,
      theme: incoming,
      orphanTokens: [],
      warnings: []
    }))

    const store = useCustomThemesStore()
    expect(store.loaded).toBe(false)

    const saved = await store.saveAsTheme({ name: 'Midnight' })
    expect(store.loaded).toBe(true)
    expect(saved?.id).toBe('midnight-2')
  })

  it('activates a theme and falls back to DEFAULT_THEME_ID when baseTheme is unknown', async () => {
    const unknownBase = makeTheme({ id: 'future', baseTheme: 'future-base' })
    themesList.mockResolvedValue([unknownBase])

    const settings = useSettingsStore()
    const store = useCustomThemesStore()
    await store.hydrate()

    const ok = await store.activateTheme('future')
    expect(ok).toBe(true)
    expect(settings.get('theme.activeCustomId')).toBe('future')
    expect(settings.get('theme.name')).toBe(DEFAULT_THEME_ID)
    expect(settings.get('theme.overrides')).toEqual(unknownBase.tokens)
    expect(settings.get('theme.darkSurface')).toBe('dim')
    expect(settings.get('appearance.colorMode')).toBe('dark')
    expect(toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Base theme unavailable' })
    )
  })

  it('clears overrides only when switching from a custom theme to a built-in theme', async () => {
    const settings = useSettingsStore()
    const store = useCustomThemesStore()

    // Already on a built-in theme: preserve legacy overrides.
    await settings.set('theme.overrides', { 'shape.radius': '0.5rem' })
    await store.selectBuiltInTheme('rose')
    expect(settings.get('theme.name')).toBe('rose')
    expect(settings.get('theme.overrides')).toEqual({ 'shape.radius': '0.5rem' })

    // Leaving a custom theme: clear both activeCustomId and overrides.
    await settings.set('theme.activeCustomId', 'midnight')
    await store.selectBuiltInTheme('grove')
    expect(settings.get('theme.activeCustomId')).toBeNull()
    expect(settings.get('theme.name')).toBe('grove')
    expect(settings.get('theme.overrides')).toEqual({})
  })

  it('tracks dirty state and supports saveActiveTheme and revertActiveTheme', async () => {
    const theme = makeTheme()
    themesList.mockResolvedValue([theme])
    const settings = useSettingsStore()
    const store = useCustomThemesStore()
    await store.hydrate()
    await store.activateTheme('midnight')

    expect(store.isDirty).toBe(false)
    await settings.set('theme.overrides', { ...theme.tokens, 'shape.radius': '0.75rem' })
    expect(store.isDirty).toBe(true)

    await store.revertActiveTheme()
    expect(settings.get('theme.overrides')).toEqual(theme.tokens)
    expect(store.isDirty).toBe(false)

    await settings.set('theme.overrides', { ...theme.tokens, 'shape.radius': '0.75rem' })
    themesSave.mockImplementation(async ({ theme: incoming }: { theme: KleronThemeFile }) => ({
      ok: true,
      theme: incoming,
      orphanTokens: [],
      warnings: []
    }))
    const saved = await store.saveActiveTheme()
    expect(saved?.tokens['shape.radius']).toBe('0.75rem')
    expect(saved?.polish).toEqual(theme.polish)
    expect(saved?.customCss).toBe(theme.customCss)
    expect(store.isDirty).toBe(false)
  })

  it('duplicates, renames, and deletes themes', async () => {
    const theme = makeTheme()
    themesList.mockResolvedValue([theme])
    themesSave.mockImplementation(async ({ theme: incoming }: { theme: KleronThemeFile }) => ({
      ok: true,
      theme: incoming,
      orphanTokens: [],
      warnings: []
    }))

    const store = useCustomThemesStore()
    await store.hydrate()

    const copy = await store.duplicateTheme('midnight')
    expect(copy?.id).toBe('midnight-copy')
    expect(copy?.name).toBe('Midnight (Copy)')

    const renamed = await store.renameTheme('midnight-copy', 'Twilight', 'Updated desc')
    expect(renamed?.id).toBe('midnight-copy')
    expect(renamed?.name).toBe('Twilight')
    expect(renamed?.description).toBe('Updated desc')

    expect(await store.deleteTheme('midnight-copy')).toBe(true)
    expect(themesDelete).toHaveBeenCalledWith({ id: 'midnight-copy' })
    expect(store.themes.map((t) => t.id)).toEqual(['midnight'])
  })

  it('handles import success (with orphans), cancel, and validation error', async () => {
    const store = useCustomThemesStore()
    const imported = makeTheme({ id: 'imported', name: 'Imported', tokens: { 'future.x': '#fff' } })

    themesImport.mockResolvedValueOnce({ cancelled: true })
    expect(await store.importTheme()).toBeNull()
    expect(notifyError).not.toHaveBeenCalled()

    themesImport.mockResolvedValueOnce({
      ok: false,
      code: 'css-too-large',
      error: 'Custom CSS exceeds 128 KB'
    })
    expect(await store.importTheme()).toBeNull()
    expect(notifyError).toHaveBeenCalledWith({
      title: "Couldn't import theme",
      description: 'Custom CSS exceeds 128 KB'
    })

    themesImport.mockResolvedValueOnce({
      ok: true,
      theme: imported,
      orphanTokens: ['future.x'],
      warnings: []
    })
    expect(await store.importTheme()).toEqual(imported)
    expect(toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Theme imported',
        description: expect.stringContaining('1 unrecognized token kept as orphans')
      })
    )
  })

  it('exports by id when clean and by snapshot when dirty or on a built-in theme', async () => {
    const theme = makeTheme()
    themesList.mockResolvedValue([theme])
    themesExport.mockResolvedValue({ ok: true, path: '/tmp/out.kleron-theme.json' })

    const settings = useSettingsStore()
    const store = useCustomThemesStore()
    await store.hydrate()

    // Built-in theme -> exports snapshot payload.
    await store.exportTheme()
    expect(themesExport).toHaveBeenLastCalledWith({
      theme: expect.objectContaining({ baseTheme: DEFAULT_THEME_ID })
    })

    // Active clean custom theme -> exports by id.
    await store.activateTheme('midnight')
    await store.exportTheme()
    expect(themesExport).toHaveBeenLastCalledWith({ id: 'midnight' })

    // Active dirty custom theme -> exports snapshot preserving id, polish, customCss.
    await settings.set('theme.overrides', { 'shape.radius': '1rem' })
    await store.exportTheme()
    expect(themesExport).toHaveBeenLastCalledWith({
      theme: expect.objectContaining({
        id: 'midnight',
        polish: theme.polish,
        customCss: theme.customCss
      })
    })
  })

  it('applies bundled polish flags on activateTheme and leaves current polish untouched when omitted', async () => {
    const withPolish = makeTheme({
      id: 'polished',
      polish: { depth: true, sheen: true, glass: false }
    })
    const withoutPolish = makeTheme({ id: 'plain', polish: undefined })
    themesList.mockResolvedValue([withPolish, withoutPolish])

    const settings = useSettingsStore()
    const store = useCustomThemesStore()
    await store.hydrate()

    await store.activateTheme('polished')
    expect(settings.get('appearance.polish.depth')).toBe(true)
    expect(settings.get('appearance.polish.sheen')).toBe(true)
    expect(settings.get('appearance.polish.glass')).toBe(false)

    await store.activateTheme('plain')
    expect(settings.get('appearance.polish.depth')).toBe(true)
    expect(settings.get('appearance.polish.sheen')).toBe(true)
    expect(settings.get('appearance.polish.glass')).toBe(false)
  })

  it('tracks polish dirty state, reverts, and persists live polish on save/saveAs/export', async () => {
    const theme = makeTheme({
      id: 'midnight',
      polish: { depth: true, sheen: false, glass: false }
    })
    themesList.mockResolvedValue([theme])
    themesSave.mockImplementation(async ({ theme: incoming }: { theme: KleronThemeFile }) => ({
      ok: true,
      theme: incoming,
      orphanTokens: [],
      warnings: []
    }))
    themesExport.mockResolvedValue({ ok: true, path: '/tmp/out.kleron-theme.json' })

    const settings = useSettingsStore()
    const store = useCustomThemesStore()
    await store.hydrate()
    await store.activateTheme('midnight')

    expect(store.isDirty).toBe(false)
    await settings.set('appearance.polish.sheen', true)
    expect(store.isDirty).toBe(true)

    await store.revertActiveTheme()
    expect(settings.get('appearance.polish.sheen')).toBe(false)
    expect(store.isDirty).toBe(false)

    await settings.set('appearance.polish.sheen', true)
    await settings.set('appearance.polish.glass', true)
    await store.exportTheme()
    expect(themesExport).toHaveBeenLastCalledWith({
      theme: expect.objectContaining({
        id: 'midnight',
        polish: { depth: true, sheen: true, glass: true }
      })
    })

    const saved = await store.saveActiveTheme()
    expect(saved?.polish).toEqual({ depth: true, sheen: true, glass: true })
    expect(store.isDirty).toBe(false)

    await settings.set('appearance.polish.depth', false)
    const savedAs = await store.saveAsTheme({ name: 'Frosted Copy' })
    expect(savedAs?.polish).toEqual({ depth: false, sheen: true, glass: true })
  })

  it('applies and persists glassCanvas and glassCanvasOpacity when bundled or changed from defaults', async () => {
    const theme = makeTheme({
      id: 'frosted',
      polish: {
        depth: false,
        sheen: true,
        glass: true,
        glassCanvas: false,
        glassCanvasOpacity: 45
      }
    })
    themesList.mockResolvedValue([theme])
    themesSave.mockImplementation(async ({ theme: incoming }: { theme: KleronThemeFile }) => ({
      ok: true,
      theme: incoming,
      orphanTokens: [],
      warnings: []
    }))

    const settings = useSettingsStore()
    const store = useCustomThemesStore()
    await store.hydrate()
    await store.activateTheme('frosted')

    expect(settings.get('appearance.polish.glassCanvas')).toBe(false)
    expect(settings.get('appearance.polish.glassCanvasOpacity')).toBe(45)
    expect(store.isDirty).toBe(false)

    await settings.set('appearance.polish.glassCanvasOpacity', 60)
    expect(store.isDirty).toBe(true)

    const saved = await store.saveActiveTheme()
    expect(saved?.polish).toEqual({
      depth: false,
      sheen: true,
      glass: true,
      glassCanvas: false,
      glassCanvasOpacity: 60
    })
  })

  it('marks a glass canvas change as unsaved, and reverts it, when the theme was saved at the defaults', async () => {
    themesList.mockResolvedValue([
      makeTheme({ id: 'frosted', polish: { depth: false, sheen: false, glass: true } })
    ])
    const settings = useSettingsStore()
    const store = useCustomThemesStore()
    await store.hydrate()
    await store.activateTheme('frosted')
    expect(store.isDirty).toBe(false)

    await settings.set('appearance.polish.glassCanvasOpacity', 40)
    expect(store.isDirty).toBe(true)
    await store.revertActiveTheme()
    expect(settings.get('appearance.polish.glassCanvasOpacity')).toBe(70)
    expect(store.isDirty).toBe(false)

    await settings.set('appearance.polish.glassCanvas', false)
    expect(store.isDirty).toBe(true)
  })

  it('syncs theme.customCss across activate, dirty tracking, save, export, revert, built-in switch, and CodeMirror open (WS67-4)', async () => {
    const theme = makeTheme({
      id: 'midnight',
      customCss: ':root { --ui-radius: 0.5rem; }'
    })
    themesList.mockResolvedValue([theme])
    themesSave.mockImplementation(async ({ theme: incoming }: { theme: KleronThemeFile }) => ({
      ok: true,
      theme: incoming,
      orphanTokens: [],
      warnings: []
    }))
    themesExport.mockResolvedValue({ ok: true, path: '/tmp/midnight.kleron-theme.json' })
    themesOpenCssInEditor.mockResolvedValue({ path: '/userData/themes/midnight.custom.css' })

    const settings = useSettingsStore()
    const store = useCustomThemesStore()
    await store.hydrate()
    await store.activateTheme('midnight')

    expect(settings.get('theme.customCss')).toBe(':root { --ui-radius: 0.5rem; }')
    expect(store.isDirty).toBe(false)

    // Inline CSS edit marks theme dirty and exports live CSS snapshot.
    await settings.set('theme.customCss', ':root { --ui-radius: 1rem; }')
    expect(store.isDirty).toBe(true)

    await store.exportTheme()
    expect(themesExport).toHaveBeenLastCalledWith({
      theme: expect.objectContaining({
        id: 'midnight',
        customCss: ':root { --ui-radius: 1rem; }'
      })
    })

    // Save persists live CSS into the portable theme.
    const saved = await store.saveActiveTheme()
    expect(saved?.customCss).toBe(':root { --ui-radius: 1rem; }')
    expect(store.isDirty).toBe(false)

    // Opening CSS in CodeMirror delegates to themesOpenCssInEditor and pins the tab.
    expect(await store.openCssInEditor()).toBe(true)
    expect(themesOpenCssInEditor).toHaveBeenCalledWith({ id: 'midnight' })
    expect(openFileMock).toHaveBeenCalledWith('/userData/themes/midnight.custom.css', { pin: true })

    // Switching back to a built-in theme clears activeCustomId, overrides, and customCss.
    await store.selectBuiltInTheme('nocturne')
    expect(settings.get('theme.activeCustomId')).toBeNull()
    expect(settings.get('theme.customCss')).toBe('')
  })
})
