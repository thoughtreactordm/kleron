// =============================================================================
// Formatter IPC — formatter:prettier-format (the file's own project Prettier,
// see prettierProject.ts), formatter:resolveConfig (reads the project's Biome
// config), formatter:biome-format (delegates to the Biome worker thread) and
// rust:format (shells out to rustfmt).
// =============================================================================
// The first two were extracted verbatim from src/main/index.ts; channel strings,
// argument shapes and return shapes are unchanged.
//
// `rust:format` moved here in WS15-8, when the rest of `rustLanguageHandlers`
// was deleted: it was always a one-shot `rustfmt` call and never went through a
// language server, so it belongs beside the other formatters rather than being
// the last survivor of a Rust-specific IPC surface.
// =============================================================================

import { ipcMain } from 'electron'
import fs from 'fs'
import path from 'path'
import { getCurrentProjectPath } from '../services/projectState'
import { formatRust } from '../services/RustFormatService'
import { formatWithProjectPrettier } from './prettierProject'
import { isBiomeInitialized, initBiome, formatWithBiome, biomeExtMap } from './biomeWorker'

export function registerFormatterHandlers(): void {
  ipcMain.handle(
    'formatter:prettier-format',
    (_event, { source, filePath }: { source: string; filePath: string }) =>
      formatWithProjectPrettier(source, filePath)
  )

  ipcMain.handle('formatter:resolveConfig', async () => {
    const currentProjectPath = getCurrentProjectPath()
    if (!currentProjectPath) return { biome: null }

    const result: { biome: Record<string, unknown> | null } = { biome: null }

    // Try reading Biome config (biome.json, biome.jsonc)
    const biomeNames = ['biome.json', 'biome.jsonc']
    for (const name of biomeNames) {
      const configPath = path.join(currentProjectPath, name)
      try {
        const raw = fs.readFileSync(configPath, 'utf-8')
        // Strip single-line comments for .jsonc
        const cleaned = raw.replace(/\/\/.*$/gm, '')
        result.biome = JSON.parse(cleaned)
        break
      } catch {
        // File doesn't exist or parse error — try next
      }
    }

    return result
  })

  ipcMain.handle(
    'formatter:biome-format',
    async (
      _event,
      {
        source,
        languageId,
        filePath: originalPath
      }: { source: string; languageId: string; filePath?: string }
    ): Promise<{ ok: true; code: string } | { ok: false; error: string }> => {
      if (!isBiomeInitialized()) {
        const initResult = await initBiome(getCurrentProjectPath() || '.')
        if (!initResult.ok) {
          return { ok: false, error: initResult.error ?? 'Biome init failed' }
        }
      }

      const realExt = originalPath ? path.extname(originalPath) : null
      const ext = realExt || biomeExtMap[languageId]
      if (!ext) return { ok: false, error: `Unsupported language: ${languageId}` }

      const filePath = originalPath ? path.basename(originalPath) : null

      return (await formatWithBiome({
        source,
        filePath,
        ext
      })) as { ok: true; code: string } | { ok: false; error: string }
    }
  )

  ipcMain.handle('rust:format', async (_event, input: { source: string; filePath: string }) =>
    formatRust(input)
  )
}
