import { ipcMain, app, shell } from 'electron'
import * as fs from 'fs'
import * as path from 'path'

export interface DiscoveredWidget {
  manifest: Record<string, unknown>
  code: string | null
}

export function registerWidgetHandlers(): void {
  const widgetDir = path.join(app.getPath('home'), '.allurbase', 'widgets')

  ipcMain.handle('widgets:discover', async (): Promise<DiscoveredWidget[]> => {
    if (!fs.existsSync(widgetDir)) return []

    const entries = fs.readdirSync(widgetDir, { withFileTypes: true })
    const results: DiscoveredWidget[] = []

    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const manifestPath = path.join(widgetDir, entry.name, 'manifest.json')
      if (!fs.existsSync(manifestPath)) continue

      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
        if (!manifest.author || typeof manifest.author !== 'string') {
          console.warn(`Widget "${entry.name}" skipped: manifest missing required "author" field`)
          continue
        }
        const entryFile = (manifest.entry as string) || 'index.js'
        const entryPath = path.join(widgetDir, entry.name, entryFile)
        const code = fs.existsSync(entryPath) ? fs.readFileSync(entryPath, 'utf-8') : null
        results.push({ manifest, code })
      } catch {
        // Skip widgets with invalid manifests
      }
    }

    return results
  })

  ipcMain.handle('widgets:openExternal', async (_e, url: string) => {
    await shell.openExternal(url)
  })
}
