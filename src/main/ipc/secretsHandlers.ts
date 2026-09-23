import { ipcMain } from 'electron'
import { broadcast } from '../services/windowBroadcast'
import { assertSecretKey } from '../services/SecretsService'
import { getSecretsService } from '../services/secretsHost'
import { invalidateAllCatalogs } from '../adapters/http-agentic/providers/catalogCache'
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
    invalidateAllCatalogs()
    pushStatus()
  })

  ipcMain.handle('secrets:clear', (_event, key: string) => {
    getSecretsService().clear(assertSecretKey(key))
    invalidateAllCatalogs()
    pushStatus()
  })
}
