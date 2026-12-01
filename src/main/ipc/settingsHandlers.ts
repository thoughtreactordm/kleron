import { BrowserWindow } from 'electron'
import { settingsService } from '../services/SettingsService'
import { getSecretsService, secretsReady } from '../services/secretsHost'
import { broadcast } from '../services/windowBroadcast'
import { isSecretSettingKey, redactSecrets, type SettingsSchema } from '@shared/settings'
import { handleIpc } from './typedIpc'

export function registerSettingsHandlers(getWindow: () => BrowserWindow | null): void {
  // ── Request/response handlers ────────────────────────────────────────────

  handleIpc('settings:get', (_event, key: keyof SettingsSchema) => {
    if (typeof key === 'string' && isSecretSettingKey(key)) return ''
    return settingsService.get(key)
  })

  handleIpc('settings:getAll', () => {
    return redactSecrets(settingsService.getAll() as unknown as Record<string, unknown>)
  })

  handleIpc(
    'settings:set',
    (_event, key: keyof SettingsSchema, value: SettingsSchema[keyof SettingsSchema]) => {
      if (typeof key === 'string' && isSecretSettingKey(key)) {
        throw new Error('Use secrets:set for API keys — they are not writable via settings:set')
      }
      settingsService.set(key, value as never)
    }
  )

  handleIpc('settings:reset', (_event, key: keyof SettingsSchema) => {
    settingsService.reset(key)
  })

  handleIpc('settings:getOverrideKeys', () => settingsService.getOverrideKeys())

  handleIpc('settings:switchMode', (_event, mode: unknown, resetCustomizations: boolean) => {
    settingsService.switchMode(mode, resetCustomizations === true)
  })

  // ── Push events → renderer ───────────────────────────────────────────────

  settingsService.on('changed', (settings: SettingsSchema) => {
    // Override keys ride along so the renderer can tell customised values from mode defaults.
    broadcast(
      'settings:changed',
      redactSecrets(settings as unknown as Record<string, unknown>),
      settingsService.getOverrideKeys()
    )
    // Keep SecretInput's configured flags in sync with settings.json edits.
    void secretsReady().then(() => broadcast('secrets:changed', getSecretsService().status()))
  })

  settingsService.on('openFile', (filePath: string) => {
    const win = getWindow()
    if (win && !win.isDestroyed()) {
      // Secrets blanked: the renderer never receives a stored key.
      win.webContents.send('settings:openFile', filePath, settingsService.readFileForEditor())
    }
  })

  // ── settings:openFile invoke (renderer can trigger editor open) ──────────

  handleIpc('settings:openFile', () => {
    settingsService.openInEditor()
  })

  // ── settings:getFilePath (renderer keys JSON-schema validation off it) ───

  handleIpc('settings:getFilePath', () => {
    return settingsService.getFilePath()
  })

  // ── settings:writeFile invoke (save from the editor) ─────────────────────
  // Blank secrets keep their stored values; changing one throws (see writeFileContent).

  handleIpc('settings:writeFile', (_event, content: string) => {
    settingsService.writeFileContent(content)
  })
}
