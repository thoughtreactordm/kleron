import * as monaco from 'monaco-editor'
import type { IDisposable } from 'monaco-editor'

type SupportedLanguage = 'typescript' | 'javascript' | 'json' | 'jsonc' | 'css' | 'html' | 'vue'

const SUPPORTED_LANGUAGES: SupportedLanguage[] = [
  'typescript',
  'javascript',
  'json',
  'jsonc',
  'css',
  'html',
  'vue'
]

async function formatWithBiome(
  source: string,
  languageId: string,
  filePath?: string
): Promise<string | undefined> {
  if (!SUPPORTED_LANGUAGES.includes(languageId as SupportedLanguage)) return undefined

  const result = await window.api.formatterBiomeFormat(source, languageId, filePath)
  if (!result.ok) {
    console.error(`[biomeFormatter] Format failed for "${languageId}":`, result.error)
    return undefined
  }
  return result.code
}

export function applyProjectConfig(config: Record<string, unknown>): void {
  // Config is applied in the main process during Biome workspace init.
  void config
}

export function registerBiomeFormatter(): IDisposable {
  const provider: monaco.languages.DocumentFormattingEditProvider = {
    async provideDocumentFormattingEdits(model, _options, token) {
      if (token.isCancellationRequested) return []
      const source = model.getValue()
      const formatted = await formatWithBiome(source, model.getLanguageId())
      if (formatted === undefined || formatted === source) return []
      return [{ range: model.getFullModelRange(), text: formatted }]
    }
  }

  const disposables: IDisposable[] = []
  for (const language of SUPPORTED_LANGUAGES) {
    disposables.push(monaco.languages.registerDocumentFormattingEditProvider(language, provider))
  }

  return {
    dispose() {
      for (const d of disposables) d.dispose()
    }
  }
}

export async function formatCode(
  source: string,
  languageId: string,
  filePath?: string
): Promise<string> {
  const result = await formatWithBiome(source, languageId, filePath)
  return result ?? source
}

export async function formatEditorContent(
  editor: monaco.editor.IStandaloneCodeEditor
): Promise<void> {
  const model = editor.getModel()
  if (!model) return

  const source = model.getValue()
  const formatted = await formatWithBiome(source, model.getLanguageId())
  if (!formatted || formatted === source) return

  editor.pushUndoStop()
  model.pushEditOperations(
    [],
    [{ range: model.getFullModelRange(), text: formatted, forceMoveMarkers: true }],
    () => null
  )
  editor.pushUndoStop()
}
