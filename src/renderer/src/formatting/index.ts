/**
 * Formatter coordinator — engine-agnostic.
 *
 * The coordinator is string-in/string-out (`formatCode`) plus the "which
 * formatter is active" state. Editor surfaces apply the result themselves as
 * their own changesets, so there is no provider to register with the editor
 * and no disposable to track.
 *
 * `activate()` selects the backend and pushes the project's resolved config
 * into it; the backends themselves are imported dynamically so neither
 * Prettier's plugins nor the Biome bridge load until something formats.
 */

import { watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useSettingsStore } from '@renderer/stores/settings'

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
  activeFormatter = formatter

  const config = await loadProjectConfig()

  if (formatter === 'biome') {
    try {
      const { applyProjectConfig } = await import('./biomeFormatter')
      if (config.biome) {
        applyProjectConfig(config.biome)
      }
    } catch (err) {
      console.error('[formatting] Failed to activate Biome:', err)
    }
  } else {
    const { applyProjectConfig } = await import('./prettierFormatter')
    if (config.prettier) {
      applyProjectConfig(config.prettier)
    }
  }
}

/**
 * Format `source` and hand the result back as a string. Never throws — a
 * formatter that fails returns the input unchanged, so callers can apply the
 * result unconditionally.
 *
 * `languageId` is the plain language name (`typescript`, `vue`, `json`…) that
 * Prettier/Biome key their parsers off; it is deliberately not the CodeMirror
 * `LanguageId`.
 */
export async function formatCode(
  source: string,
  languageId: string,
  filePath?: string
): Promise<string> {
  try {
    if (languageId === 'rust') {
      const rust = await import('./rustFormatter')
      return await rust.formatRustCode(source, filePath)
    }
    if (activeFormatter === 'biome') {
      const biome = await import('./biomeFormatter')
      return await biome.formatCode(source, languageId, filePath)
    }
    const prettier = await import('./prettierFormatter')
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
