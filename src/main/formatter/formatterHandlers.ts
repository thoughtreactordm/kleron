// =============================================================================
// Formatter IPC — formatter:resolveConfig (reads project Prettier/Biome config),
// formatter:biome-format (delegates to the Biome worker thread) and rust:format
// (shells out to rustfmt).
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
import { isBiomeInitialized, initBiome, formatWithBiome, biomeExtMap } from './biomeWorker'

export function registerFormatterHandlers(): void {
  ipcMain.handle('formatter:resolveConfig', async () => {
    const currentProjectPath = getCurrentProjectPath()
    if (!currentProjectPath) return { prettier: null, biome: null }

    const result: {
      prettier: Record<string, unknown> | null
      biome: Record<string, unknown> | null
    } = {
      prettier: null,
      biome: null
    }

    // Try reading Prettier config (.prettierrc, .prettierrc.json, .prettierrc.yaml, .prettierrc.yml)
    const prettierNames = ['.prettierrc', '.prettierrc.json', '.prettierrc.yaml', '.prettierrc.yml']
    for (const name of prettierNames) {
      const configPath = path.join(currentProjectPath, name)
      try {
        const raw = fs.readFileSync(configPath, 'utf-8')
        if (name.endsWith('.yaml') || name.endsWith('.yml')) {
          // Simple YAML key: value parsing for common Prettier options
          const parsed: Record<string, unknown> = {}
          for (const line of raw.split('\n')) {
            const match = line.match(/^(\w+):\s*(.+)$/)
            if (match) {
              const [, key, val] = match
              const trimmed = val.trim()
              if (trimmed === 'true') parsed[key] = true
              else if (trimmed === 'false') parsed[key] = false
              else if (/^\d+$/.test(trimmed)) parsed[key] = Number(trimmed)
              else parsed[key] = trimmed
            }
          }
          result.prettier = parsed
        } else {
          result.prettier = JSON.parse(raw)
        }
        break
      } catch {
        // File doesn't exist or parse error — try next
      }
    }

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
