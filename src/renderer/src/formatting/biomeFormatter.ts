/**
 * Biome formatting — string in, string out.
 *
 * The actual formatting runs in the main process (`formatterBiomeFormat`),
 * which owns the Biome workspace and its project config; this module is just
 * the renderer-side language guard and IPC call.
 */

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

export async function formatCode(
  source: string,
  languageId: string,
  filePath?: string
): Promise<string> {
  const result = await formatWithBiome(source, languageId, filePath)
  return result ?? source
}
