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
import { cachedCapabilities } from '../../services/CapabilityService'
import { kleronMcpService } from '../../services/KleronMcpService'
import {
  MUSE_MCP_UNAVAILABLE_STEER,
  MuseAcpSession,
  museMcpNoticeForCause,
  resolveMuseCwd
} from './museChat'
import {
  applyMuseMcpFirstTurnEnd,
  cleanMuseFolderPath,
  museMcpEligible,
  museMcpGuidanceCause,
  museMcpNoticeCause,
  refreshMuseGuidanceCause,
  resolveMuseTrust,
  type MuseMcpGuidanceState,
  type MuseTrustResolution
} from './museTrust'

const museMcpGuidance = new Map<string, MuseMcpGuidanceState>()

function museContacted(conversationId: string): boolean {
  return kleronMcpService.sessionRequestCount(conversationId) > 0
}

function cachedMuseVersion(): string | undefined {
  try {
    return cachedCapabilities()?.['cli.muse']?.version
  } catch {
    return undefined
  }
}

async function spawnMuseProcess(
  cwd: string,
  onStderrLine: (line: string) => void,
  conversationId?: string
): Promise<AcpProcess> {
  const args = ['acp']
  let trust: MuseTrustResolution = {
    trustedDirectly: false,
    worktreeOfTrusted: false,
    trustWorkspaceFlag: false
  }
  try {
    trust = await resolveMuseTrust({
      cwd,
      trustedFolders: settingsService.get('muse.trustedFolders')
    })
  } catch {
    // trust unknown: omit flag and keep the unavailable-tools guidance
  }
  if (trust.trustWorkspaceFlag) args.push('--trust-workspace')
  if (conversationId !== undefined) {
    const version = cachedMuseVersion()
    museMcpGuidance.set(conversationId, {
      ...trust,
      cause: museMcpGuidanceCause({ ...trust, version }),
      corrected: false,
      versionUnknown: version === undefined
    })
  }
  return spawnAcpProcess({
    command: 'muse',
    args,
    cwd,
    onStderrLine,
    // The installer adds Muse to the user PATH, which a long-running shell
    // (Explorer) may not have picked up; probe its install dirs too.
    extraDirs: wellKnownExecutableDirs('muse'),
    containment: { role: 'acp-muse' }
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

/**
 * Folder-less chats would run in the home directory, where Muse never settles tool calls (see
 * resolveMuseCwd); give those a scratch workspace.
 */
export function museFolderFor(cwd: string | undefined): string {
  return resolveMuseCwd(cwd, () => {
    const dir = join(app.getPath('userData'), 'muse-workspace')
    mkdirSync(dir, { recursive: true })
    return dir
  })
}

export const museAcpSession: MuseAcpSession = new MuseAcpSession({
  spawn: spawnMuseProcess,
  emit: (event) => queueBroadcast('parser:event', event),
  broadcast,
  turnTimeoutMs: () => setting('muse.turnTimeoutMs', 120_000),
  // A running tool sends nothing until it returns, so without this the watchdog cancelled every
  // shell command longer than the turn timeout as a dead turn (builds, test suites, the Playwright
  // close test).
  suspendTimeoutDuringTools: () => {
    try {
      return settingsService.get('muse.suspendTimeoutDuringTools') !== false
    } catch {
      // settings not readable: keep the turn alive, the documented default
      return true
    }
  },
  idleTimeoutMs: () => setting('muse.idleTimeoutMinutes', 30) * 60_000,
  resolveCwd: museFolderFor,
  clientVersion: () => app.getVersion(),
  spawnEnv: buildAgentSpawnEnv,
  requestDecision: requestKleronDecision,
  // Declared per process as an ACP HTTP MCP server: Muse's own MCP config is
  // never written.
  attachMcp: (opts) => bindAcpSessionMcp({ ...opts, brand: 'muse' }),
  additionalDirectories: getAdditionalWorkspaceDirs,
  modeSteer: (cwd, conversationId, projectRoot, roots) => {
    const stored = museMcpGuidance.get(conversationId)
    const state = stored ? refreshMuseGuidanceCause(stored, cachedMuseVersion()) : undefined
    if (state && state !== stored) museMcpGuidance.set(conversationId, state)
    const eligible = museMcpEligible(state, museContacted(conversationId))
    const steer = sessionSteer(cwd, conversationId, {
      projectRoot,
      includeDelegator: eligible,
      workspaceRoots: roots,
      workspaceBoundary: true
    })
    if (eligible) return steer
    return [steer, MUSE_MCP_UNAVAILABLE_STEER].filter(Boolean).join('\n\n') || null
  },
  mcpContacted: museContacted,
  mcpNoticeText: (conversationId) => {
    const stored = museMcpGuidance.get(conversationId)
    if (!stored) return undefined
    const state = refreshMuseGuidanceCause(stored, cachedMuseVersion())
    const next = applyMuseMcpFirstTurnEnd(state)
    museMcpGuidance.set(conversationId, next)
    const cause = museMcpNoticeCause(next)
    const folder = museAcpSession.cwdOf(conversationId)
    return {
      message: museMcpNoticeForCause(cause),
      ...(cause === 'trust-folder' &&
        folder && {
          warningAction: {
            kind: 'trust-muse-folder' as const,
            folder: next.projectFolder ?? cleanMuseFolderPath(folder)
          }
        })
    }
  },
  onSessionEnd: (conversationId) => {
    museMcpGuidance.delete(conversationId)
    releaseSessionMcp(conversationId)
  },
  allowAutoPermission: () => {
    try {
      return settingsService.get('chat.allowAutoPermission') !== false
    } catch {
      // settings not readable: auto-permission stays allowed, its default
      return true
    }
  }
})
