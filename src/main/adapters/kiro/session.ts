/**
 * The app's Kiro session: {@link KiroAcpSession} wired to the electron-bound
 * services. Kept separate so the class itself stays reachable from vitest.
 */
import { app } from 'electron'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { requestKleronDecision } from '../../services/requestKleronDecision'
import { settingsService } from '../../services/SettingsService'
import { broadcast } from '../../services/windowBroadcast'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { KiroAcpSession } from './KiroAcpSession'
import { spawnKiroProcess } from './kiroProcess'

function setting<K extends 'kiro.turnTimeoutMs' | 'kiro.idleTimeoutMinutes'>(
  key: K,
  fallback: number
): number {
  try {
    return settingsService.get(key)
  } catch {
    return fallback
  }
}

export const kiroAcpSession = new KiroAcpSession({
  spawn: spawnKiroProcess,
  emit: (event) => broadcast('parser:event', [event]),
  broadcast,
  turnTimeoutMs: () => setting('kiro.turnTimeoutMs', 120_000),
  idleTimeoutMs: () => setting('kiro.idleTimeoutMinutes', 30) * 60_000,
  resolveCwd: resolveAgentCwd,
  clientVersion: () => app.getVersion(),
  spawnEnv: buildAgentSpawnEnv,
  requestDecision: requestKleronDecision,
  allowAutoPermission: () => {
    try {
      return settingsService.get('chat.allowAutoPermission') !== false
    } catch {
      return true
    }
  }
})
