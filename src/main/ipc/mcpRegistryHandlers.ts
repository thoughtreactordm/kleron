import { ipcMain, shell } from 'electron'
import { mcpRegistryService } from '../services/McpRegistryService'
import type { McpRegistrySearchOptions, McpRegistrySearchResult } from '@shared/mcpRegistry'

export function registerMcpRegistryHandlers(): void {
  ipcMain.handle(
    'mcpRegistry:search',
    async (_event, options?: McpRegistrySearchOptions): Promise<McpRegistrySearchResult> => {
      try {
        return { ok: true, result: await mcpRegistryService.search(options) }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    }
  )

  ipcMain.handle('mcpRegistry:openExternal', async (_event, url: string) => {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Only HTTP(S) links can be opened')
    }
    await shell.openExternal(parsed.toString())
  })
}
