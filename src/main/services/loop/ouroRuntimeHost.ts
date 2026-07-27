// =============================================================================
// Production OuroRuntime singleton — wires LM-03/04/06/09 for IPC (LM-05 / LM-11).
// =============================================================================
// Static-import all Electron-bound deps here. Executor modules keep lazy
// require() fallbacks for vitest, but those paths break after electron-vite
// bundles main into `out/main/index.js` — so production must inject.
// =============================================================================

import type { StreamEvent } from '../../../shared/streamEvents'
import { agentSessionService } from '../AgentSessionService'
import { delegateJobService } from '../delegate'
import { DelegateIdError, pickDelegateId } from '../delegate/delegateId'
import { kanbanService } from '../KanbanService'
import { getCurrentProjectPath } from '../projectState'
import { settingsService } from '../SettingsService'
import { resolveLoginShellPATH } from '../shells'
import { onBroadcast } from '../windowBroadcast'
import { emitLoopRunEvent } from './emitLoopRunEvent'
import { createClaudeCliRunner, createClaudeCloudExecutor } from './executors/ClaudeCloudExecutor'
import { createCodexCliRunner, createCodexCloudExecutor } from './executors/CodexCloudExecutor'
import { createDelegateExecutor } from './executors/DelegateExecutor'
import { createExecutorRegistry, type ExecutorRegistry } from './executors/ExecutorRegistry'
import { createLocalAgentExecutor } from './executors/LocalAgentExecutor'
import { loopGraphService } from './LoopGraphService'
import { loopRunService } from './loopRunHost'
import { createOuroRuntime, type OuroRuntime } from './OuroRuntime'

let instance: OuroRuntime | null = null
let registry: ExecutorRegistry | null = null

function resolveProjectCwd(): string {
  return getCurrentProjectPath() ?? process.cwd()
}

function productionCliEnv(): NodeJS.ProcessEnv {
  const loginPath = resolveLoginShellPATH()
  return {
    ...process.env,
    ...(loginPath ? { PATH: loginPath } : {})
  }
}

function resolveDelegateModel(explicit?: string, opts?: { judge?: boolean }): string | null {
  let configured = ''
  try {
    if (opts?.judge) {
      configured = String(settingsService.get('ouro.judgeModel') ?? '')
    }
    if (!configured.trim()) {
      configured = String(settingsService.get('agents.delegator.defaultDelegate') ?? '')
    }
  } catch {
    configured = ''
  }
  try {
    return pickDelegateId(explicit, configured)
  } catch (err) {
    if (err instanceof DelegateIdError) return null
    throw err
  }
}

function onParserStreamEvents(listener: (events: StreamEvent[]) => void): () => void {
  return onBroadcast((channel, args) => {
    if (channel !== 'parser:event') return
    const batch = args[0]
    if (!Array.isArray(batch)) return
    listener(batch as StreamEvent[])
  })
}

/**
 * The built-in executors, wired once with their production deps.
 *
 * Ouro is the reason they exist, but it is not the only caller: the artifact
 * "Refine with…" action (WS14-11) dispatches one-shot runs through the same
 * registry, so a model reachable in a loop node is reachable from the panel
 * without a second run path.
 */
export function getExecutorRegistry(): ExecutorRegistry {
  if (!registry) {
    registry = createExecutorRegistry([
      createLocalAgentExecutor({
        sessions: agentSessionService,
        resolveCwd: () => getCurrentProjectPath() ?? '',
        onStreamEvents: onParserStreamEvents
      }),
      createDelegateExecutor({
        jobs: delegateJobService,
        resolveModel: resolveDelegateModel,
        resolveCwd: () => getCurrentProjectPath() ?? ''
      }),
      createClaudeCloudExecutor({
        resolveCwd: resolveProjectCwd,
        cli: createClaudeCliRunner('claude', productionCliEnv)
      }),
      createCodexCloudExecutor({
        resolveCwd: resolveProjectCwd,
        resolveEnvId: () => {
          const v = settingsService.get('ouro.codexCloudEnvId')
          return typeof v === 'string' && v.trim() ? v.trim() : null
        },
        cli: createCodexCliRunner('codex', productionCliEnv)
      })
    ])
  }
  return registry
}

/** Shared runtime bound to the open project's graph/run stores + local/cloud executors. */
export function getOuroRuntime(): OuroRuntime {
  if (!instance) {
    instance = createOuroRuntime({
      runs: loopRunService,
      graphs: {
        read: (id) => loopGraphService.read(id)
      },
      executors: getExecutorRegistry(),
      emit: emitLoopRunEvent,
      // BoardSource (LM-20): progress notes land on iteration rows + node-exited reason.
      kanban: kanbanService
    })
  }
  return instance
}

/** Test / hot-reload helper — pass `null` to drop the singleton. */
export function setOuroRuntime(runtime: OuroRuntime | null): void {
  instance = runtime
}
