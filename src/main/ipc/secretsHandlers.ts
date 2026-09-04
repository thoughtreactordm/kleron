import { ipcMain } from 'electron'
import { broadcast } from '../services/windowBroadcast'
import { assertSecretKey } from '../services/SecretsService'
import { getSecretsService } from '../services/secretsHost'
import { invalidateOpenRouterCatalog } from '../adapters/http-agentic/providers/openrouter'
import type { SecretsStatus } from '../../shared/settings/secrets'

function pushStatus(): void {
  const status: SecretsStatus = getSecretsService().status()
  broadcast('secrets:changed', status)
}

export function registerSecretsHandlers(): void {
  ipcMain.handle('secrets:status', () => getSecretsService().status())

  ipcMain.handle('secrets:set', (_event, key: string, plaintext: string) => {
    if (typeof plaintext !== 'string') throw new Error('plaintext must be a string')
    getSecretsService().set(assertSecretKey(key), plaintext)
    if (key === 'openrouter.apiKey') invalidateOpenRouterCatalog()
    pushStatus()
  })

  ipcMain.handle('secrets:clear', (_event, key: string) => {
    getSecretsService().clear(assertSecretKey(key))
    if (key === 'openrouter.apiKey') invalidateOpenRouterCatalog()
    pushStatus()
  })
}
