/**
 * The app's Kiro session: {@link KiroAcpSession} wired to the electron-bound
 * services. Kept separate so the class itself stays reachable from vitest.
 */
import { app } from 'electron'
import { spawnAcpProcess, type AcpProcess } from '../acp/acpProcess'
import { sessionSteer } from '../../kleron-tools/modeSteer'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { bindAcpSessionMcp, releaseSessionMcp } from '../../services/sessionMcp'
import { requestKleronDecision } from '../../services/requestKleronDecision'
import { getAdditionalWorkspaceDirs } from '../../services/projectState'
import { checkBlockedShellCommand } from '../../services/checks/shellCheckGuard'
import { settingsService } from '../../services/SettingsService'
import { broadcast, queueBroadcast } from '../../services/windowBroadcast'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { createKiroCatalogStore, discoverKiroCatalog } from './catalog'
import { KiroAcpSession } from './KiroAcpSession'

/** Locked by WS28-1: V3 engine, and the wrapper answers auth from its own store. */
const KIRO_ACP_ARGV = ['acp', '--agent-engine=v3', '--auth-method=cli']

/** One `kiro-cli acp` child process and its NDJSON ACP stream. */
function spawnKiroProcess(
  cwd: string,
  onStderrLine: (line: string) => void,
  conversationId?: string
): AcpProcess {
  return spawnAcpProcess({
    command: 'kiro-cli',
    args: KIRO_ACP_ARGV,
    cwd,
    onStderrLine,
    containment: {
      role: 'acp-kiro',
      ...(conversationId !== undefined && { sessionKey: conversationId })
    }
  })
}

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

/**
 * The Kiro model/mode catalog, discovered through a throwaway session and kept
 * current by live sessions. Every change is pushed to the renderer.
 */
export const kiroCatalog = createKiroCatalogStore({
  discover: () =>
    discoverKiroCatalog({
      spawn: spawnKiroProcess,
      clientVersion: () => app.getVersion(),
      log: (event, meta) => console.log(`[KiroCatalog] ${JSON.stringify({ event, ...meta })}`)
    }),
  onChange: (result) => broadcast('kiro:catalogChanged', result)
})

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
  // Declared per process as an ACP HTTP server: Kiro's own MCP config is
  // never written. The name maps Kiro's `@kleron/<tool>` titles onto the
  // `mcp__kleron__<tool>` names the chat already renders.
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
