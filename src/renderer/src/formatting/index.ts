/**
 * Formatter coordinator — engine-agnostic.
 *
 * Formerly `monaco/formatterCoordinator.ts`. The valuable part of that module
 * was always string-in/string-out (`formatCode`) plus the "which formatter is
 * active" state; only the *apply* seam was Monaco-shaped, and CodeMirror
 * surfaces apply their own changesets. So the coordinator moved out of
 * `monaco/` and the Monaco-bound `formatEditorContent` helper died with it.
 *
 * `activate()` still registers Monaco's document-formatting provider for the
 * surfaces that have not been converted yet (DiffTab, MarkdownEditor). Those
 * imports are dynamic, so this module carries no static Monaco dependency and
 * the registration lines simply delete themselves out when `monaco/` goes.
 */

import { watch } from 'vue'
import { storeToRefs } from 'pinia'
import type { IDisposable } from 'monaco-editor'
import { useSettingsStore } from '@renderer/stores/settings'

let currentDisposable: IDisposable | null = null

let activeFormatter: 'prettier' | 'biome' = 'prettier'

async function loadProjectConfig(): Promise<{
  prettier: Record<string, unknown> | null
  biome: Record<string, unknown> | null
}> {
  try {
    return await window.api.formatterResolveConfig()
  } catch {
    return { prettier: null, biome: null }
  }
}

async function activate(formatter: 'prettier' | 'biome'): Promise<void> {
  console.log(`[formatting] Activating formatter: ${formatter}`)
  currentDisposable?.dispose()
  currentDisposable = null
  activeFormatter = formatter

  const config = await loadProjectConfig()

  if (formatter === 'biome') {
    try {
      const { registerBiomeFormatter, applyProjectConfig } =
        await import('@renderer/monaco/biomeFormatter')
      currentDisposable = registerBiomeFormatter()
      if (config.biome) {
        applyProjectConfig(config.biome)
      }
    } catch (err) {
      console.error('[formatting] Failed to activate Biome:', err)
    }
  } else {
    const { registerPrettierFormatter, applyProjectConfig } =
      await import('@renderer/monaco/prettierFormatter')
    if (config.prettier) {
      applyProjectConfig(config.prettier)
    }
    currentDisposable = registerPrettierFormatter()
  }
}

/**
 * Format `source` and hand the result back as a string. Never throws — a
 * formatter that fails returns the input unchanged, so callers can apply the
 * result unconditionally.
 *
 * `languageId` is the Monaco-flavoured language name (`typescript`, `vue`,
 * `json`…) that Prettier/Biome key their parsers off; it is deliberately not
 * the CodeMirror `LanguageId`.
 */
export async function formatCode(
  source: string,
  languageId: string,
  filePath?: string
): Promise<string> {
  try {
    if (languageId === 'rust') {
      const rust = await import('@renderer/monaco/rustLanguage')
      return await rust.formatRustCode(source, filePath)
    }
    if (activeFormatter === 'biome') {
      const biome = await import('@renderer/monaco/biomeFormatter')
      return await biome.formatCode(source, languageId, filePath)
    }
    const prettier = await import('@renderer/monaco/prettierFormatter')
    return await prettier.formatCode(source, languageId)
  } catch (err) {
    console.warn('[formatting] formatCode failed:', err)
    return source
  }
}

export function initFormatterCoordinator(): void {
  const settingsStore = useSettingsStore()

  activate(settingsStore.get('editor.formatter'))

  const { _data } = storeToRefs(settingsStore)
  watch(
    () => _data.value['editor.formatter'],
    (val) => activate(val)
  )
}
