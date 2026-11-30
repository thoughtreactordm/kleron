// =============================================================================
// Production ExecutorRegistry singleton — the built-in executors wired once.
// =============================================================================
// Static-import all Electron-bound deps here. Executor modules keep lazy
// require() fallbacks for vitest, but those paths break after electron-vite
// bundles main into `out/main/index.js` — so production must inject.
// =============================================================================

import type { StreamEvent } from '../../../shared/streamEvents'
import { agentSessionService } from '../AgentSessionService'
import { delegateJobService, resolveDelegateModel } from '../delegate'
import { getCurrentProjectPath } from '../projectState'
import { settingsService } from '../SettingsService'
import { resolveLoginShellPATH } from '../../platform'
import { onBroadcast } from '../windowBroadcast'
import { createClaudeCliRunner, createClaudeCloudExecutor } from './ClaudeCloudExecutor'
import { createCodexCliRunner, createCodexCloudExecutor } from './CodexCloudExecutor'
import { createDelegateExecutor, createDelegateModelResolver } from './DelegateExecutor'
import { createExecutorRegistry, type ExecutorRegistry } from './ExecutorRegistry'
import { createLocalAgentExecutor } from './LocalAgentExecutor'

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

function onParserStreamEvents(listener: (events: StreamEvent[]) => void): () => void {
  return onBroadcast((channel, args) => {
    if (channel !== 'parser:event') return
    const batch = args[0]
    if (!Array.isArray(batch)) return
    listener(batch as StreamEvent[])
  })
}

/**
 * The built-in executors, wired once with their production deps. The artifact
 * "Refine with…" action (WS14-11) dispatches one-shot runs through here.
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
        resolveModel: createDelegateModelResolver(resolveDelegateModel),
        resolveCwd: () => getCurrentProjectPath() ?? ''
      }),
      createClaudeCloudExecutor({
        resolveCwd: resolveProjectCwd,
        cli: createClaudeCliRunner('claude', productionCliEnv)
      }),
      createCodexCloudExecutor({
        resolveCwd: resolveProjectCwd,
        resolveEnvId: () => {
          const v = settingsService.get('artifacts.codexCloudEnvId')
          return typeof v === 'string' && v.trim() ? v.trim() : null
        },
        cli: createCodexCliRunner('codex', productionCliEnv)
      })
    ])
  }
  return registry
}
