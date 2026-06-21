import { watch } from 'vue'
import { storeToRefs } from 'pinia'
import type { IDisposable } from 'monaco-editor'
import type * as monaco from 'monaco-editor'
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
  console.log(`[formatterCoordinator] Activating formatter: ${formatter}`)
  currentDisposable?.dispose()
  currentDisposable = null
  activeFormatter = formatter

  const config = await loadProjectConfig()

  if (formatter === 'biome') {
    try {
      const { registerBiomeFormatter, applyProjectConfig } = await import('./biomeFormatter')
      currentDisposable = registerBiomeFormatter()
      console.log('[formatterCoordinator] Biome formatter registered successfully')
      if (config.biome) {
        applyProjectConfig(config.biome)
      }
    } catch (err) {
      console.error('[formatterCoordinator] Failed to activate Biome:', err)
    }
  } else {
    const { registerPrettierFormatter, applyProjectConfig } = await import('./prettierFormatter')
    if (config.prettier) {
      applyProjectConfig(config.prettier)
    }
    currentDisposable = registerPrettierFormatter()
    console.log('[formatterCoordinator] Prettier formatter registered')
  }
}

export async function formatCode(
  source: string,
  languageId: string,
  filePath?: string
): Promise<string> {
  try {
    if (languageId === 'rust') {
      const rust = await import('./rustLanguage')
      return await rust.formatRustCode(source, filePath)
    }
    if (activeFormatter === 'biome') {
      const biome = await import('./biomeFormatter')
      return await biome.formatCode(source, languageId, filePath)
    }
    const prettier = await import('./prettierFormatter')
    return await prettier.formatCode(source, languageId)
  } catch (err) {
    console.warn('[formatterCoordinator] formatCode failed:', err)
    return source
  }
}

export async function formatEditorContent(
  editor: monaco.editor.IStandaloneCodeEditor
): Promise<void> {
  if (editor.getModel()?.getLanguageId() === 'rust') {
    const rust = await import('./rustLanguage')
    return rust.formatRustEditorContent(editor)
  }
  if (activeFormatter === 'biome') {
    const biome = await import('./biomeFormatter')
    return biome.formatEditorContent(editor)
  }
  const prettier = await import('./prettierFormatter')
  return prettier.formatEditorContent(editor)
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
