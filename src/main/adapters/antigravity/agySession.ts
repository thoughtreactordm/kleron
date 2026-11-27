/**
 * The app's Antigravity chat over `agy acp` (WS40-5): {@link AgyAcpChat}
 * wired to the electron-bound services, the same way Kiro's `session.ts` is.
 * Kept separate so the class itself stays reachable from vitest.
 */
import { app } from 'electron'
import { sessionSteer } from '../../kleron-tools/modeSteer'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { kleronMcpService } from '../../services/KleronMcpService'
import { requestKleronDecision } from '../../services/requestKleronDecision'
import { settingsService } from '../../services/SettingsService'
import { broadcast } from '../../services/windowBroadcast'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { agyChatSignIn } from './agyApiAuth'
import { recordAgyTier } from './agyCatalog'
import { AgyAcpChat } from './agyChat'

/** agy reaps idle chats like Kiro's default; there is no separate setting. */
const IDLE_TIMEOUT_MS = 30 * 60_000

export const agyAcpChat = new AgyAcpChat({
  signIn: agyChatSignIn,
  onTier: recordAgyTier,
  emit: (event) => broadcast('parser:event', [event]),
  broadcast,
  turnTimeoutMs: () => {
    try {
      return settingsService.get('antigravity.turnTimeoutMs')
    } catch {
      return 120_000
    }
  },
  idleTimeoutMs: () => IDLE_TIMEOUT_MS,
  resolveCwd: resolveAgentCwd,
  // Lazy: antigravity tests mock electron without `getVersion`.
  clientVersion: () => app.getVersion(),
  spawnEnv: buildAgentSpawnEnv,
  requestDecision: requestKleronDecision,
  // Declared per process as an ACP HTTP server (confirmed working in the
  // probe); agy names its tools `mcp_kleron_<tool>`, which the dialect maps
  // onto the `mcp__kleron__<tool>` names the chat already renders.
  attachMcp: async ({ conversationId, terminalId, agentLabel, cwd, projectRoot, toolProfile }) => {
    if (!settingsService.get('agents.mcp.enabled')) return null
    const endpoint = await kleronMcpService.issueSession({
      conversationId,
      brand: 'antigravity',
      agentLabel,
      transport: 'stream-session',
      terminalId,
      projectRoot,
      cwd,
      toolProfile
    })
    return {
      server: { type: 'http', name: 'kleron', url: endpoint.url, headers: [] },
      release: () => kleronMcpService.revoke(endpoint.sessionToken)
    }
  },
  modeSteer: sessionSteer,
  onSessionEnd: (conversationId) => kleronMcpService.revokeByConversation(conversationId),
  allowAutoPermission: () => {
    try {
      return settingsService.get('chat.allowAutoPermission') !== false
    } catch {
      return true
    }
  }
})
