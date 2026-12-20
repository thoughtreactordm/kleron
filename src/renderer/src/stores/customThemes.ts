import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { errorMessage } from '@shared/errorStrategy'
import {
  DEFAULT_THEME_ID,
  THEME_SCHEMA_VERSION,
  findTheme,
  hasOverrides,
  isThemeDirty,
  parseOverrides,
  slugifyThemeId,
  type KleronThemeFile,
  type RampSpec,
  type ThemeLiveSnapshot
} from '@shared/theme'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { notifyError } from '@renderer/utils/notifyError'
import {
  DEFAULT_GLASS_CANVAS_OPACITY,
  POLISH_GLASS_KEYS,
  POLISH_KEYS
} from '@renderer/theme/polish'
import { useSettingsStore } from './settings'

function cloneTokenValue(value: string | RampSpec): string | RampSpec {
  if (typeof value === 'string') return value
  if (value.mode === 'custom') {
    return { mode: 'custom', steps: { ...value.steps } }
  }
  return { ...value }
}

function cloneTokens(tokens: Record<string, string | RampSpec>): Record<string, string | RampSpec> {
  const out: Record<string, string | RampSpec> = {}
  for (const [key, value] of Object.entries(tokens)) {
    out[key] = cloneTokenValue(value)
  }
  return out
}

function cloneThemeForIpc(theme: KleronThemeFile): KleronThemeFile {
  return {
    schemaVersion: theme.schemaVersion,
    id: theme.id,
    name: theme.name,
    ...(theme.author !== undefined ? { author: theme.author } : {}),
    ...(theme.description !== undefined ? { description: theme.description } : {}),
    createdAt: theme.createdAt,
    updatedAt: theme.updatedAt,
    baseTheme: theme.baseTheme,
    ...(theme.colorMode !== undefined ? { colorMode: theme.colorMode } : {}),
    ...(theme.darkSurface !== undefined ? { darkSurface: theme.darkSurface } : {}),
    tokens: cloneTokens(theme.tokens),
    ...(theme.polish !== undefined ? { polish: { ...theme.polish } } : {}),
    ...(theme.customCss !== undefined ? { customCss: theme.customCss } : {})
  }
}

export const useCustomThemesStore = defineStore('customThemes', () => {
  const settingsStore = useSettingsStore()

  const themes = ref<KleronThemeFile[]>([])
  const loaded = ref(false)
  const loading = ref(false)

  let unsubs: (() => void)[] = []
  let listenersAttached = false

  function currentLiveSnapshot(): ThemeLiveSnapshot {
    return {
      baseTheme: settingsStore.get('theme.name'),
      colorMode: settingsStore.get('appearance.colorMode'),
      darkSurface: settingsStore.get('theme.darkSurface'),
      tokens: parseOverrides(settingsStore.get('theme.overrides')),
      polish: {
        depth: settingsStore.get(POLISH_KEYS.depth),
        sheen: settingsStore.get(POLISH_KEYS.sheen),
        glass: settingsStore.get(POLISH_KEYS.glass),
        glassCanvas: settingsStore.get(POLISH_GLASS_KEYS.canvas),
        glassCanvasOpacity: settingsStore.get(POLISH_GLASS_KEYS.canvasOpacity)
      },
      customCss: settingsStore.get('theme.customCss')
    }
  }

  const activeCustomId = computed(() => settingsStore.get('theme.activeCustomId'))
  const activeTheme = computed(
    () => themes.value.find((t) => t.id === activeCustomId.value) ?? null
  )
  const hasLegacyTweaks = computed(
    () =>
      activeCustomId.value === null &&
      (hasOverrides(parseOverrides(settingsStore.get('theme.overrides'))) ||
        settingsStore.get('theme.customCss').trim().length > 0)
  )
  const isDirty = computed(
    () => activeTheme.value !== null && isThemeDirty(activeTheme.value, currentLiveSnapshot())
  )

  function attachListeners(): void {
    if (listenersAttached) return
    listenersAttached = true
    unsubs = [
      window.api.onThemesChanged(() => {
        void refresh()
      }),
      window.api.onThemesCssUpdated((payload) => {
        if (payload.error) {
          notifyError({
            title: 'Custom CSS not applied',
            description: payload.error
          })
          return
        }
        if (
          payload.css !== null &&
          payload.css.trim().length > 0 &&
          !settingsStore.get('theme.customCssEnabled')
        ) {
          useToast().add({
            title: 'Custom CSS saved',
            description: 'Custom CSS is currently disabled. Enable it to apply your stylesheet.',
            icon: 'i-tabler-info-circle',
            color: 'info',
            actions: [
              {
                label: 'Enable',
                color: 'primary',
                variant: 'soft',
                onClick: () => {
                  void settingsStore.set('theme.customCssEnabled', true).catch((error) => {
                    notifyError({ title: "Couldn't enable Custom CSS", error })
                  })
                }
              }
            ]
          })
        }
      })
    ]
  }

  function dispose(): void {
    for (const unsub of unsubs) unsub()
    unsubs = []
    listenersAttached = false
  }

  async function refresh(): Promise<void> {
    loading.value = true
    try {
      const list = await window.api.themesList()
      themes.value = list
      loaded.value = true
      // Stale-ID recovery: keep theme.overrides intact so no tweaks are lost.
      const activeId = settingsStore.get('theme.activeCustomId')
      if (activeId !== null && !list.some((t) => t.id === activeId)) {
        await settingsStore.set('theme.activeCustomId', null)
      }
    } catch (err) {
      notifyError({
        title: "Couldn't load custom themes",
        description: errorMessage(err),
        error: err
      })
    } finally {
      loading.value = false
    }
  }

  async function hydrate(): Promise<void> {
    attachListeners()
    if (loaded.value) return
    await refresh()
  }

  function upsertLocal(theme: KleronThemeFile): void {
    const next = themes.value.filter((t) => t.id !== theme.id)
    next.push(theme)
    next.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    themes.value = next
  }

  function buildThemeSnapshot(input: {
    id: string
    name: string
    author?: string
    description?: string
    existing?: KleronThemeFile | null
  }): KleronThemeFile {
    const live = currentLiveSnapshot()
    const now = new Date().toISOString()
    const existing = input.existing ?? null
    const author = input.author !== undefined ? input.author.trim() : existing?.author
    const description =
      input.description !== undefined ? input.description.trim() : existing?.description

    return {
      schemaVersion: THEME_SCHEMA_VERSION,
      id: input.id,
      name: input.name.trim(),
      ...(author ? { author } : {}),
      ...(description ? { description } : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      baseTheme: live.baseTheme,
      colorMode: live.colorMode,
      darkSurface: live.darkSurface,
      tokens: cloneTokens(live.tokens),
      ...(live.polish !== undefined
        ? {
            polish: {
              depth: live.polish.depth,
              sheen: live.polish.sheen,
              glass: live.polish.glass,
              ...(existing?.polish?.glassCanvas !== undefined ||
              (live.polish.glassCanvas !== undefined && live.polish.glassCanvas !== true)
                ? { glassCanvas: live.polish.glassCanvas }
                : {}),
              ...(existing?.polish?.glassCanvasOpacity !== undefined ||
              (live.polish.glassCanvasOpacity !== undefined &&
                live.polish.glassCanvasOpacity !== DEFAULT_GLASS_CANVAS_OPACITY)
                ? { glassCanvasOpacity: live.polish.glassCanvasOpacity }
                : {})
            }
          }
        : {}),
      ...((live.customCss ?? existing?.customCss ?? '').length > 0
        ? { customCss: live.customCss ?? existing?.customCss ?? '' }
        : {})
    }
  }

  async function activateTheme(id: string): Promise<boolean> {
    if (!loaded.value && !themes.value.some((t) => t.id === id)) await hydrate()
    const theme = themes.value.find((t) => t.id === id)
    if (!theme) {
      notifyError({
        title: "Couldn't activate theme",
        description: `Theme "${id}" was not found.`
      })
      return false
    }

    const safeBase = findTheme(theme.baseTheme) ? theme.baseTheme : DEFAULT_THEME_ID
    await settingsStore.set('theme.activeCustomId', theme.id)
    await settingsStore.set('theme.name', safeBase)
    await settingsStore.set('theme.overrides', cloneTokens(theme.tokens))
    await settingsStore.set('theme.customCss', theme.customCss ?? '')
    if (theme.darkSurface !== undefined) {
      await settingsStore.set('theme.darkSurface', theme.darkSurface)
    }
    if (theme.colorMode !== undefined) {
      await settingsStore.set('appearance.colorMode', theme.colorMode)
    }
    if (theme.polish !== undefined) {
      await settingsStore.set(POLISH_KEYS.depth, theme.polish.depth)
      await settingsStore.set(POLISH_KEYS.sheen, theme.polish.sheen)
      await settingsStore.set(POLISH_KEYS.glass, theme.polish.glass)
      if (theme.polish.glassCanvas !== undefined) {
        await settingsStore.set(POLISH_GLASS_KEYS.canvas, theme.polish.glassCanvas)
      }
      if (theme.polish.glassCanvasOpacity !== undefined) {
        await settingsStore.set(POLISH_GLASS_KEYS.canvasOpacity, theme.polish.glassCanvasOpacity)
      }
      const glassWindow = window.api?.glassWindowState
      const desiredBacking =
        theme.polish.glass &&
        (theme.polish.glassCanvas ?? settingsStore.get(POLISH_GLASS_KEYS.canvas))
      if (
        glassWindow &&
        glassWindow.support !== 'unsupported' &&
        desiredBacking !== glassWindow.seeThrough
      ) {
        useToast().add({
          title: desiredBacking ? 'Glass window backing pending' : 'Opaque window backing pending',
          description: desiredBacking
            ? 'Restart Kleron to enable translucent window backing for this theme.'
            : 'Restart Kleron to restore opaque window backing.',
          icon: 'i-tabler-info-circle',
          color: 'info'
        })
      }
    }

    if (theme.customCss?.trim() && !settingsStore.get('theme.customCssEnabled')) {
      useToast().add({
        title: 'Custom CSS included',
        description: `"${theme.name}" bundles custom CSS. Enable Custom CSS in Settings to apply it.`,
        icon: 'i-tabler-code',
        color: 'info',
        actions: [
          {
            label: 'Enable',
            color: 'primary',
            variant: 'soft',
            onClick: () => {
              void settingsStore.set('theme.customCssEnabled', true).catch((error) => {
                notifyError({ title: "Couldn't enable Custom CSS", error })
              })
            }
          }
        ]
      })
    }

    if (safeBase !== theme.baseTheme) {
      useToast().add({
        title: 'Base theme unavailable',
        description: `"${theme.baseTheme}" is not installed; using "${safeBase}" as the base.`,
        icon: 'i-tabler-info-circle',
        color: 'info'
      })
    }
    return true
  }

  async function selectBuiltInTheme(builtInId: string): Promise<void> {
    if (activeCustomId.value !== null) {
      await settingsStore.set('theme.activeCustomId', null)
      await settingsStore.set('theme.overrides', {})
      await settingsStore.set('theme.customCss', '')
    }
    await settingsStore.set('theme.name', builtInId)
  }

  async function saveActiveTheme(): Promise<KleronThemeFile | null> {
    if (!activeTheme.value) return null
    const snapshot = buildThemeSnapshot({
      id: activeTheme.value.id,
      name: activeTheme.value.name,
      existing: activeTheme.value
    })
    try {
      const res = await window.api.themesSave({ theme: cloneThemeForIpc(snapshot) })
      upsertLocal(res.theme)
      useToast().add({
        title: 'Theme saved',
        description: res.theme.name,
        icon: 'i-tabler-check',
        color: 'success'
      })
      return res.theme
    } catch (err) {
      notifyError({
        title: "Couldn't save theme",
        description: errorMessage(err),
        error: err
      })
      return null
    }
  }

  async function saveAsTheme(input: {
    name: string
    author?: string
    description?: string
    activate?: boolean
  }): Promise<KleronThemeFile | null> {
    if (!loaded.value) await hydrate()
    const name = input.name.trim()
    if (!name) return null
    const id = slugifyThemeId(name, new Set(themes.value.map((t) => t.id)))
    const snapshot = buildThemeSnapshot({
      id,
      name,
      author: input.author,
      description: input.description,
      existing: activeTheme.value
        ? {
            ...activeTheme.value,
            createdAt: new Date().toISOString()
          }
        : null
    })
    try {
      const res = await window.api.themesSave({ theme: cloneThemeForIpc(snapshot) })
      upsertLocal(res.theme)
      if (input.activate ?? true) {
        await activateTheme(res.theme.id)
      }
      useToast().add({
        title: 'Theme saved',
        description: res.theme.name,
        icon: 'i-tabler-check',
        color: 'success'
      })
      return res.theme
    } catch (err) {
      notifyError({
        title: "Couldn't save theme",
        description: errorMessage(err),
        error: err
      })
      return null
    }
  }

  async function duplicateTheme(id: string): Promise<KleronThemeFile | null> {
    if (!loaded.value) await hydrate()
    const source = themes.value.find((t) => t.id === id)
    if (!source) return null
    const now = new Date().toISOString()
    const newName = `${source.name} (Copy)`
    const newId = slugifyThemeId(`${source.name} Copy`, new Set(themes.value.map((t) => t.id)))
    const copy: KleronThemeFile = {
      ...cloneThemeForIpc(source),
      id: newId,
      name: newName,
      createdAt: now,
      updatedAt: now
    }
    try {
      const res = await window.api.themesSave({ theme: copy })
      upsertLocal(res.theme)
      await activateTheme(res.theme.id)
      useToast().add({
        title: 'Theme duplicated',
        description: res.theme.name,
        icon: 'i-tabler-copy',
        color: 'success'
      })
      return res.theme
    } catch (err) {
      notifyError({
        title: "Couldn't duplicate theme",
        description: errorMessage(err),
        error: err
      })
      return null
    }
  }

  async function renameTheme(
    id: string,
    name: string,
    description?: string
  ): Promise<KleronThemeFile | null> {
    if (!loaded.value) await hydrate()
    const source = themes.value.find((t) => t.id === id)
    const trimmedName = name.trim()
    if (!source || !trimmedName) return null
    const updated: KleronThemeFile = {
      ...cloneThemeForIpc(source),
      name: trimmedName
    }
    if (description !== undefined) {
      const trimmedDesc = description.trim()
      if (trimmedDesc) updated.description = trimmedDesc
      else delete updated.description
    }
    try {
      const res = await window.api.themesSave({ theme: updated })
      upsertLocal(res.theme)
      useToast().add({
        title: 'Theme renamed',
        description: res.theme.name,
        icon: 'i-tabler-pencil',
        color: 'success'
      })
      return res.theme
    } catch (err) {
      notifyError({
        title: "Couldn't rename theme",
        description: errorMessage(err),
        error: err
      })
      return null
    }
  }

  async function revertActiveTheme(): Promise<void> {
    if (!activeTheme.value) return
    const ok = await activateTheme(activeTheme.value.id)
    if (ok) {
      useToast().add({
        title: 'Reverted unsaved changes',
        description: activeTheme.value.name,
        icon: 'i-tabler-rotate',
        color: 'neutral'
      })
    }
  }

  async function deleteTheme(id: string): Promise<boolean> {
    try {
      await window.api.themesDelete({ id })
      themes.value = themes.value.filter((t) => t.id !== id)
      useToast().add({
        title: 'Theme deleted',
        icon: 'i-tabler-trash',
        color: 'neutral'
      })
      return true
    } catch (err) {
      notifyError({
        title: "Couldn't delete theme",
        description: errorMessage(err),
        error: err
      })
      return false
    }
  }

  async function importTheme(options?: { activate?: boolean }): Promise<KleronThemeFile | null> {
    try {
      const res = await window.api.themesImport()
      if ('cancelled' in res) return null
      if (!res.ok) {
        notifyError({
          title: "Couldn't import theme",
          description: res.error
        })
        return null
      }
      upsertLocal(res.theme)
      if (options?.activate ?? true) {
        await activateTheme(res.theme.id)
      }
      const notes: string[] = []
      if (res.orphanTokens.length > 0) {
        notes.push(
          `${res.orphanTokens.length} unrecognized ${res.orphanTokens.length === 1 ? 'token' : 'tokens'} kept as orphans.`
        )
      }
      if (res.renamedId) {
        notes.push(`Saved as "${res.theme.id}" to avoid replacing an existing theme.`)
      }
      useToast().add({
        title: 'Theme imported',
        description: notes.length > 0 ? `${res.theme.name} — ${notes.join(' ')}` : res.theme.name,
        icon: 'i-tabler-upload',
        color: 'success'
      })
      return res.theme
    } catch (err) {
      notifyError({
        title: "Couldn't import theme",
        description: errorMessage(err),
        error: err
      })
      return null
    }
  }

  async function exportTheme(id?: string): Promise<string | null> {
    try {
      if (!id && !loaded.value) await hydrate()
      const req = (() => {
        if (id) return { id }
        if (activeTheme.value && !isDirty.value) return { id: activeTheme.value.id }
        if (activeTheme.value) {
          return {
            theme: cloneThemeForIpc(
              buildThemeSnapshot({
                id: activeTheme.value.id,
                name: activeTheme.value.name,
                existing: activeTheme.value
              })
            )
          }
        }
        const builtIn = findTheme(settingsStore.get('theme.name'))
        const label = builtIn?.label ?? settingsStore.get('theme.name')
        return {
          theme: cloneThemeForIpc(
            buildThemeSnapshot({
              id: slugifyThemeId(label),
              name: label
            })
          )
        }
      })()

      const res = await window.api.themesExport(req)
      if ('cancelled' in res) return null
      useToast().add({
        title: 'Theme exported',
        description: res.path,
        icon: 'i-tabler-download',
        color: 'success'
      })
      return res.path
    } catch (err) {
      notifyError({
        title: "Couldn't export theme",
        description: errorMessage(err),
        error: err
      })
      return null
    }
  }

  async function openCssInEditor(id?: string): Promise<boolean> {
    try {
      const targetId = id ?? activeCustomId.value ?? undefined
      const { path } = await window.api.themesOpenCssInEditor(
        targetId ? { id: targetId } : undefined
      )
      return await useEditorPanel().openFile(path, { pin: true })
    } catch (err) {
      notifyError({
        title: "Couldn't open theme CSS",
        description: errorMessage(err),
        error: err
      })
      return false
    }
  }

  return {
    themes,
    loaded,
    loading,
    activeCustomId,
    activeTheme,
    hasLegacyTweaks,
    isDirty,
    hydrate,
    refresh,
    dispose,
    activateTheme,
    selectBuiltInTheme,
    saveActiveTheme,
    saveAsTheme,
    duplicateTheme,
    renameTheme,
    revertActiveTheme,
    deleteTheme,
    importTheme,
    exportTheme,
    openCssInEditor
  }
})
