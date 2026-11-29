/**
 * The app's Antigravity chat over `agy acp` (WS40-5): {@link AgyAcpChat}
 * wired to the electron-bound services, the same way Kiro's `session.ts` is.
 * Kept separate so the class itself stays reachable from vitest.
 */
import { app } from 'electron'
import { sessionSteer } from '../../kleron-tools/modeSteer'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { AGY_HOOK_PASS, agyChatHookAnswer, answerToolHook } from '../../services/delegate/shellGate'
import { openGateHook } from '../../services/gateHook'
import { kleronMcpService } from '../../services/KleronMcpService'
import { requestKleronDecision } from '../../services/requestKleronDecision'
import { settingsService } from '../../services/SettingsService'
import { broadcast } from '../../services/windowBroadcast'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { agyChatSignIn, readAntigravityEnabled } from './agyApiAuth'
import { recordAgyTier } from './agyCatalog'
import { AgyAcpChat } from './agyChat'

/** agy reaps idle chats like Kiro's default; there is no separate setting. */
const IDLE_TIMEOUT_MS = 30 * 60_000

export const agyAcpChat = new AgyAcpChat({
  signIn: agyChatSignIn,
  enabled: readAntigravityEnabled,
  onTier: recordAgyTier,
  emit: (event) => broadcast('parser:event', [event]),
  broadcast,
  turnTimeoutMs: () => {
    try {
      return settingsService.get('antigravity.turnTimeoutMs')
    } catch {
      // settings not readable: use the default turn timeout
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
  // agy's Default mode asks before edits only in a trusted folder; the hook
  // makes every write ask (WS40-11). A Familiar's run answers from its gate
  // instead: `deny` with the reason, or `ask` (WS40-10). One shared script,
  // so every agy session in a checkout writes the same `.agents/hooks.json`
  // and they share it; the gate URL is per process, in its env.
  attachEditHook: async ({ cwd, mode, gate }) => {
    const hook = await openGateHook({
      brand: 'antigravity',
      scope: 'tools',
      answer: (wire, payload) =>
        gate
          ? answerToolHook(wire, payload, gate)
          : wire === 'agy-pretooluse-hook'
            ? agyChatHookAnswer(payload, mode())
            : AGY_HOOK_PASS,
      dirName: 'agy-chat-hook',
      cwd,
      sharedScript: true
    })
    if (!hook) throw new Error("Antigravity's recipe has no tool hook")
    return { env: hook.env, close: hook.close }
  },
  modeSteer: sessionSteer,
  onSessionEnd: (conversationId) => kleronMcpService.revokeByConversation(conversationId),
  allowAutoPermission: () => {
    try {
      return settingsService.get('chat.allowAutoPermission') !== false
    } catch {
      // settings not readable: auto-permission stays allowed, its default
      return true
    }
  }
})
