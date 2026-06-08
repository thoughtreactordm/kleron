import { ipcMain } from 'electron'
import { getCurrentProjectPath } from '../services/projectState'
import { mcpInstallService } from '../services/McpInstallService'
import { mcpLibraryService } from '../services/McpLibraryService'
import type { McpInstallRequest, McpInstallResult, McpLibraryResult } from '@shared/mcpRegistry'

export function registerMcpInstallHandlers(): void {
  ipcMain.handle(
    'mcpInstall:install',
    async (_event, request: McpInstallRequest): Promise<McpInstallResult> => {
      try {
        return {
          ok: true,
          results: await mcpInstallService.install(request, getCurrentProjectPath())
        }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    }
  )

  ipcMain.handle('mcpInstall:list', async (): Promise<McpLibraryResult> => {
    try {
      const result = await mcpLibraryService.list(getCurrentProjectPath())
      return { ok: true, ...result }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
}
