import { ipcMain } from 'electron'
import { getCurrentProjectPath } from '../services/projectState'
import { mcpInstallService } from '../services/McpInstallService'
import type { McpInstallRequest, McpInstallResult } from '@shared/mcpRegistry'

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
}
