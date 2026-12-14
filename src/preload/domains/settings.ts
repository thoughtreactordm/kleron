import { invokeIpc, sendSyncIpc, onIpc } from '../ipc'
import type { SettingsSchema } from '@shared/settings'
import type { SecretSettingKey, SecretsStatus } from '@shared/settings/secrets'
import type { StorageAction } from '@shared/storage'
import type { NoctaliaStatus, NoctaliaVersion } from '@shared/theme/noctalia'

export const settingsApi = {
  // Store IPC (WS-2)
  storeGet: (key: string) => invokeIpc('store:get', { key }),
  storeSet: (key: string, value: unknown) => invokeIpc('store:set', { key, value }),
  /** Synchronous store write — blocks until data is on disk. Use only in beforeunload. */
  storeSetSync: (key: string, value: unknown) => sendSyncIpc('store:setSync', { key, value }),

  // Settings IPC (WS-A-2)
  settingsGet: (key: keyof SettingsSchema) => invokeIpc('settings:get', key),
  settingsGetAll: () => invokeIpc('settings:getAll'),
  settingsSet: <K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]) =>
    invokeIpc('settings:set', key, value),
  settingsReset: (key: keyof SettingsSchema) => invokeIpc('settings:reset', key),
  settingsGetOverrideKeys: () => invokeIpc('settings:getOverrideKeys'),
  settingsSwitchMode: (mode: string, resetCustomizations: boolean) =>
    invokeIpc('settings:switchMode', mode, resetCustomizations),
  settingsOpenFile: () => invokeIpc('settings:openFile'),
  settingsGetFilePath: () => invokeIpc('settings:getFilePath'),
  settingsWriteFile: (content: string) => invokeIpc('settings:writeFile', content),
  onSettingsChanged: (
    callback: (settings: Record<string, unknown>, overrideKeys: string[]) => void
  ): (() => void) => onIpc('settings:changed', callback),
  onSettingsOpenFile: (callback: (filePath: string, content: string) => void): (() => void) =>
    onIpc('settings:openFile', callback),

  // Provider API keys (WS2-8) — plaintext never rides settings:get / getAll.
  secretsStatus: () => invokeIpc('secrets:status'),
  secretsSet: (key: SecretSettingKey, value: string) => invokeIpc('secrets:set', key, value),
  secretsClear: (key: SecretSettingKey) => invokeIpc('secrets:clear', key),
  onSecretsChanged: (callback: (status: SecretsStatus) => void): (() => void) =>
    onIpc('secrets:changed', callback),
  noctaliaStatus: () => invokeIpc('theme:noctaliaStatus'),
  noctaliaRetry: () => invokeIpc('theme:noctaliaRetry'),
  noctaliaSetup: (version: NoctaliaVersion) => invokeIpc('theme:noctaliaSetup', version),
  matugenSetup: () => invokeIpc('theme:matugenSetup'),
  onNoctaliaChanged: (callback: (status: NoctaliaStatus) => void): (() => void) =>
    onIpc('theme:noctaliaChanged', callback),
  systemAccent: () => invokeIpc('theme:systemAccent'),
  onSystemAccentChanged: (callback: (accent: string | null) => void): (() => void) =>
    onIpc('theme:systemAccentChanged', callback),

  // Storage (WS20-13): what Kleron keeps on disk, and reclaiming it
  storageUsage: () => invokeIpc('storage:usage'),
  storageChatDetail: (hash: string) => invokeIpc('storage:chatDetail', hash),
  storageRun: (action: StorageAction) => invokeIpc('storage:run', action),
  storageCompact: (hash: string) => invokeIpc('storage:compact', hash)
}
