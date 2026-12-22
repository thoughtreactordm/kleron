/**
 * The app's Muse session: {@link MuseAcpSession} wired to the electron-bound
 * services. Kept separate so the class itself stays reachable from vitest.
 */
import { mkdirSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import { spawnAcpProcess, type AcpProcess } from '../acp/acpProcess'
import { sessionSteer } from '../../kleron-tools/modeSteer'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { bindAcpSessionMcp, releaseSessionMcp } from '../../services/sessionMcp'
import { requestKleronDecision } from '../../services/requestKleronDecision'
import { getAdditionalWorkspaceDirs } from '../../services/projectState'
import { settingsService } from '../../services/SettingsService'
import { broadcast, queueBroadcast } from '../../services/windowBroadcast'
import { wellKnownExecutableDirs } from '../../platform/executable'
import { MUSE_MCP_UNAVAILABLE_STEER, MuseAcpSession, resolveMuseCwd } from './museChat'

/** One `muse acp` child process and its NDJSON ACP stream. */
function spawnMuseProcess(
  cwd: string,
  onStderrLine: (line: string) => void,
  conversationId?: string
): AcpProcess {
  return spawnAcpProcess({
    command: 'muse',
    args: ['acp'],
    cwd,
    onStderrLine,
    // The installer adds Muse to the user PATH, which a long-running shell
    // (Explorer) may not have picked up; probe its install dirs too.
    extraDirs: wellKnownExecutableDirs('muse'),
    containment: {
      role: 'acp-muse',
      ...(conversationId !== undefined && { sessionKey: conversationId })
    }
  })
}

function setting<K extends 'muse.turnTimeoutMs' | 'muse.idleTimeoutMinutes'>(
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

export const museAcpSession = new MuseAcpSession({
  spawn: spawnMuseProcess,
  emit: (event) => queueBroadcast('parser:event', event),
  broadcast,
  turnTimeoutMs: () => setting('muse.turnTimeoutMs', 120_000),
  // A running tool sends nothing until it returns, so without this the
  // watchdog mistook every shell command longer than the turn timeout for
  // a dead turn and cancelled it mid-flight (builds, test suites, and the
  // Playwright close test all hit exactly that).
  suspendTimeoutDuringTools: () => {
    try {
      return settingsService.get('muse.suspendTimeoutDuringTools') !== false
    } catch {
      // settings not readable: keep the turn alive, the documented default
      return true
    }
  },
  idleTimeoutMs: () => setting('muse.idleTimeoutMinutes', 30) * 60_000,
  // Folder-less chats would run in the home directory, where Muse never
  // settles tool calls (see resolveMuseCwd); give those a scratch workspace.
  resolveCwd: (cwd) =>
    resolveMuseCwd(cwd, () => {
      const dir = join(app.getPath('userData'), 'muse-workspace')
      mkdirSync(dir, { recursive: true })
      return dir
    }),
  clientVersion: () => app.getVersion(),
  spawnEnv: buildAgentSpawnEnv,
  requestDecision: requestKleronDecision,
  // Declared per process as an ACP HTTP MCP server: Muse's own MCP config is
  // never written.
  attachMcp: (opts) => bindAcpSessionMcp({ ...opts, brand: 'muse' }),
  additionalDirectories: getAdditionalWorkspaceDirs,
  modeSteer: (cwd, conversationId, projectRoot, roots) => {
    const steer = sessionSteer(cwd, conversationId, {
      projectRoot,
      // WS31-19: Muse does not consume Kleron's MCP server, so omitting the
      // delegator steer avoids contradicting MUSE_MCP_UNAVAILABLE_STEER below.
      includeDelegator: false,
      workspaceRoots: roots,
      workspaceBoundary: true
    })
    // WS31-19: Muse never sees Kleron tools, so the steer's tool references
    // would mislead it. Correct the record on every steer (the user-facing
    // twin is the profile's mcpDeclaredNotice warning).
    return [steer, MUSE_MCP_UNAVAILABLE_STEER].filter(Boolean).join('\n\n') || null
  },
  onSessionEnd: releaseSessionMcp,
  allowAutoPermission: () => {
    try {
      return settingsService.get('chat.allowAutoPermission') !== false
    } catch {
      // settings not readable: auto-permission stays allowed, its default
      return true
    }
  }
})
