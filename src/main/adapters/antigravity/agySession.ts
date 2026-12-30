/**
 * The app's Antigravity chat over `agy acp`: {@link AgyAcpChat} wired to the electron-bound
 * services, the same way Kiro's `session.ts` is. Kept separate so the class itself stays reachable
 * from vitest.
 */
import path from 'path'
import { app } from 'electron'
import type { BackgroundTask } from '../../../shared/streamEvents'
import { sessionSteer } from '../../kleron-tools/modeSteer'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { checkBlockedShellCommand } from '../../services/checks/shellCheckGuard'
import { AGY_HOOK_PASS, agyChatHookAnswer, answerToolHook } from '../../services/delegate/shellGate'
import { openGateHook } from '../../services/gateHook'
import { kleronMcpService } from '../../services/KleronMcpService'
import { bindAcpSessionMcp, releaseSessionMcp } from '../../services/sessionMcp'
import { raiseTurnQuestion, requestKleronDecision } from '../../services/requestKleronDecision'
import { getAdditionalWorkspaceDirs } from '../../services/projectState'
import { settingsService } from '../../services/SettingsService'
import { secretsReady } from '../../services/secretsHost'
import { broadcast, queueBroadcast } from '../../services/windowBroadcast'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { agyChatSignIn, readAntigravityEnabled } from './agyApiAuth'
import { recordAgyTier } from './agyCatalog'
import { AgyAcpChat } from './agyChat'
import { TaskLogWatchdog } from './taskLogWatchdog'

/** agy reaps idle chats like Kiro's default; there is no separate setting. */
const IDLE_TIMEOUT_MS = 30 * 60_000

interface ActiveLogWatchdogEntry {
  watchdog: TaskLogWatchdog
  tasks: Map<string, BackgroundTask>
}

const activeLogWatchdogs = new Map<string, ActiveLogWatchdogEntry>()

function formatTaskLogLabel(taskId: string, sizeBytes: number, lastLine: string | null): string {
  const size =
    sizeBytes >= 1024 * 1024
      ? `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(sizeBytes / 1024))} KB`
  return lastLine ? `${taskId} · ${lastLine} (${size})` : `${taskId} (${size})`
}

function readTurnTimeoutMs(): number {
  try {
    return settingsService.get('antigravity.turnTimeoutMs')
  } catch {
    // settings not readable: use the default turn timeout
    return 120_000
  }
}

function emitTaskDone(agentId: string, task: BackgroundTask, finishedAt: number): void {
  const doneTask: BackgroundTask = { ...task, status: 'done', finishedAt }
  queueBroadcast('parser:event', {
    type: 'agent:task-done',
    agentId,
    timestamp: finishedAt,
    message: doneTask.label,
    backgroundTask: doneTask
  })
}

function disposeLogWatchdog(conversationId: string, expected?: TaskLogWatchdog): void {
  const current = activeLogWatchdogs.get(conversationId)
  if (!current || (expected && current.watchdog !== expected)) return
  activeLogWatchdogs.delete(conversationId)
  current.watchdog.dispose()
  const finishedAt = Date.now()
  const agentId = `stream:${conversationId}`
  for (const task of current.tasks.values()) {
    emitTaskDone(agentId, task, finishedAt)
  }
  current.tasks.clear()
}

export const agyAcpChat = new AgyAcpChat({
  // A key sign-in reads the Gemini key, which boot decrypts without waiting.
  signIn: async () => {
    await secretsReady()
    return agyChatSignIn()
  },
  enabled: readAntigravityEnabled,
  onTier: recordAgyTier,
  emit: (event) => queueBroadcast('parser:event', event),
  broadcast,
  turnTimeoutMs: readTurnTimeoutMs,
  suspendTimeoutDuringTools: () => {
    try {
      return settingsService.get('antigravity.suspendTimeoutDuringTools') !== false
    } catch {
      return true
    }
  },
  activeWorkCheck: ({ conversationId }) => {
    const entry = activeLogWatchdogs.get(conversationId)
    return entry ? entry.watchdog.hasRecentActivity(readTurnTimeoutMs()) : false
  },
  onTurnStart: ({ conversationId, sessionId, cancel }) => {
    disposeLogWatchdog(conversationId)
    const tasks = new Map<string, BackgroundTask>()
    // Preserve first-seen timestamps across idle-retire → re-activation so a
    // genuinely quiet command that resumes printing keeps its real elapsed time.
    const startedAtByTask = new Map<string, number>()
    const agentId = `stream:${conversationId}`
    const watchdog = new TaskLogWatchdog({
      sessionId,
      getLimitBytes: () => {
        try {
          const mb = settingsService.get('antigravity.taskLogMaxMb')
          const clamped = typeof mb === 'number' && Number.isFinite(mb) ? Math.max(0, mb) : 10
          return clamped * 1024 * 1024
        } catch {
          return 10 * 1024 * 1024
        }
      },
      onActivity: ({ taskId, filePath, sizeBytes, lastLine, isNew, atMs }) => {
        const id = `agy-log:${taskId}`
        const startedAt = startedAtByTask.get(id) ?? atMs
        startedAtByTask.set(id, startedAt)
        const task: BackgroundTask = {
          id,
          taskType: 'local_bash',
          label: formatTaskLogLabel(taskId, sizeBytes, lastLine),
          startedAt,
          status: 'running',
          outputFile: filePath
        }
        tasks.set(id, task)
        queueBroadcast('parser:event', {
          type: isNew ? 'agent:task-started' : 'agent:task-updated',
          agentId,
          timestamp: atMs,
          message: task.label,
          backgroundTask: task
        })
      },
      onTaskDone: ({ taskId, atMs }) => {
        const id = `agy-log:${taskId}`
        const existing = tasks.get(id)
        if (!existing) return
        tasks.delete(id)
        emitTaskDone(agentId, existing, atMs)
      },
      onOversize: ({ filePath, sizeBytes, limitBytes }) => {
        const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(1)
        const limitMb = (limitBytes / (1024 * 1024)).toFixed(0)
        const name = path.basename(filePath)
        cancel(
          `Antigravity background task log \`${name}\` reached ${sizeMb} MB (limit: ${limitMb} MB), ` +
            "so Kleron cancelled the turn to guard against Antigravity's log-rewrite SSD wear bug. " +
            'Adjust Settings → Providers → Antigravity → Task Log Size Limit (MB) if this task needs larger logs.'
        )
      }
    })
    activeLogWatchdogs.set(conversationId, { watchdog, tasks })
    watchdog.start()
    return () => disposeLogWatchdog(conversationId, watchdog)
  },
  idleTimeoutMs: () => IDLE_TIMEOUT_MS,
  resolveCwd: resolveAgentCwd,
  // Lazy: antigravity tests mock electron without `getVersion`.
  clientVersion: () => app.getVersion(),
  spawnEnv: buildAgentSpawnEnv,
  requestDecision: requestKleronDecision,
  // agy's native ask_question ends the turn; its answer is the next prompt.
  raiseTurnQuestion,
  // Declared per process as an ACP HTTP server (confirmed working in the
  // probe); agy names its tools `mcp_kleron_<tool>`, which the dialect maps
  // onto the `mcp__kleron__<tool>` names the chat already renders.
  attachMcp: (opts) => bindAcpSessionMcp({ ...opts, brand: 'antigravity' }),
  // agy's Default mode asks before edits only in a trusted folder, so the hook makes every write
  // ask. A Familiar's run answers from its gate: `deny` with the reason, or `ask`. The script is
  // shared per checkout (`.agents/hooks.json`); the gate URL is per process, in its env.
  attachEditHook: async ({ conversationId, cwd, projectRoot, mode, gate }) => {
    const failOpen = !gate
    const hook = await openGateHook({
      brand: 'antigravity',
      scope: 'tools',
      failOpen,
      answer: (wire, payload) =>
        gate
          ? answerToolHook(wire, payload, gate)
          : wire === 'agy-pretooluse-hook'
            ? agyChatHookAnswer(payload, mode(), (command) =>
                checkBlockedShellCommand({ command, conversationId, projectRoot, cwd })
              )
            : AGY_HOOK_PASS,
      dirName: 'agy-chat-hook',
      cwd,
      sharedScript: true
    })
    if (!hook) {
      if (failOpen) return undefined
      throw new Error("Antigravity's recipe has no tool hook")
    }
    return { env: hook.env, close: hook.close }
  },
  additionalDirectories: getAdditionalWorkspaceDirs,
  modeSteer: (cwd, conversationId, projectRoot, roots) =>
    sessionSteer(cwd, conversationId, {
      projectRoot,
      includeDelegator: true,
      workspaceRoots: roots,
      workspaceBoundary: true
    }),
  onSessionEnd: (conversationId) => {
    disposeLogWatchdog(conversationId)
    releaseSessionMcp(conversationId)
  },
  // agy acp omits content/rawOutput on completed MCP tool_call_update events;
  // backfill Kleron's own MCP responses so rich Kleron tool cards render.
  resolveMcpResult: (conversationId, server, tool, input) =>
    server === 'kleron' || server.startsWith('widget-')
      ? kleronMcpService.takeRecentToolResult(conversationId, tool, input)
      : null,
  matchOwnToolRun: (conversationId, content) =>
    kleronMcpService.findRecentToolRun(conversationId, content),
  allowAutoPermission: () => {
    try {
      return settingsService.get('chat.allowAutoPermission') !== false
    } catch {
      // settings not readable: auto-permission stays allowed, its default
      return true
    }
  }
})
