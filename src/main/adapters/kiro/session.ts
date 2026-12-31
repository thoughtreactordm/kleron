/**
 * The app's Kiro session: {@link KiroAcpSession} wired to the electron-bound
 * services. Kept separate so the class itself stays reachable from vitest.
 */
import { app } from 'electron'
import { sessionSteer } from '../../kleron-tools/modeSteer'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { bindAcpSessionMcp, releaseSessionMcp } from '../../services/sessionMcp'
import { requestKleronDecision } from '../../services/requestKleronDecision'
import { getAdditionalWorkspaceDirs } from '../../services/projectState'
import { checkBlockedShellCommand } from '../../services/checks/shellCheckGuard'
import { settingsService } from '../../services/SettingsService'
import { broadcast, queueBroadcast } from '../../services/windowBroadcast'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { kiroCatalog } from './catalogStore'
import { KiroAcpSession } from './KiroAcpSession'
import { spawnKiroProcess } from './kiroProcess'

function setting<K extends 'kiro.turnTimeoutMs' | 'kiro.idleTimeoutMinutes'>(
  key: K,
  fallback: number
): number {
  try {
    return settingsService.get(key)
  } catch {
    // settings not readable: use the caller's default
    return fallback
  }
}

export const kiroAcpSession = new KiroAcpSession({
  spawn: spawnKiroProcess,
  emit: (event) => queueBroadcast('parser:event', event),
  broadcast,
  turnTimeoutMs: () => setting('kiro.turnTimeoutMs', 120_000),
  idleTimeoutMs: () => setting('kiro.idleTimeoutMinutes', 30) * 60_000,
  resolveCwd: resolveAgentCwd,
  clientVersion: () => app.getVersion(),
  spawnEnv: buildAgentSpawnEnv,
  requestDecision: requestKleronDecision,
  // Declared per process as an ACP HTTP server, so Kiro's own MCP config is never written. The name
  // maps Kiro's `@kleron/<tool>` titles onto the `mcp__kleron__<tool>` names the chat renders.
  attachMcp: (opts) => bindAcpSessionMcp({ ...opts, brand: 'kiro' }),
  additionalDirectories: getAdditionalWorkspaceDirs,
  modeSteer: (cwd, conversationId, projectRoot, roots) =>
    sessionSteer(cwd, conversationId, {
      projectRoot,
      includeDelegator: true,
      workspaceRoots: roots,
      workspaceBoundary: true
    }),
  onConfigOptions: (options) => kiroCatalog.applyLive(options),
  defaultModel: () => kiroCatalog.current()?.catalog.defaultModel,
  onSessionEnd: releaseSessionMcp,
  checkShellCommand: ({ conversationId, cwd, projectRoot, command }) =>
    checkBlockedShellCommand({ command, conversationId, projectRoot, cwd }),
  allowAutoPermission: () => {
    try {
      return settingsService.get('chat.allowAutoPermission') !== false
    } catch {
      // settings not readable: auto-permission stays allowed, its default
      return true
    }
  }
})
