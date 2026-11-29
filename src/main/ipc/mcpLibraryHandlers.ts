import { ipcMain } from 'electron'
import { getCurrentProjectPath } from '../services/projectState'
import { mcpLibraryService } from '../services/McpLibraryService'
import type { McpLibraryResult } from '@shared/mcpRegistry'

export function registerMcpLibraryHandlers(): void {
  ipcMain.handle('mcpLibrary:list', async (): Promise<McpLibraryResult> => {
    try {
      const result = await mcpLibraryService.list(getCurrentProjectPath())
      return { ok: true, ...result }
    } catch (error) {
      // surfaced: returned to the renderer as ok:false with the message
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
}
