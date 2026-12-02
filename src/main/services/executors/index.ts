// Executors barrel (LM-06 / LM-07 / LM-08 / LM-17 / LM-18).

export type {
  ExecHandle,
  ExecStatus,
  ExecStatusKind,
  Executor,
  ExecutorId,
  ExecutionRequest
} from '../../../shared/executors'

export { EXECUTOR_IDS } from '../../../shared/executors'

export { ExecutorRegistry, createExecutorRegistry } from './ExecutorRegistry'

export { CloudCliExecutor, createCloudCliRunner } from './CloudCliExecutor'
export type { CloudCliResult, CloudCliRunner, CloudJob } from './CloudCliExecutor'

export { LocalAgentExecutor, resolveLocalAgent } from './LocalAgentExecutor'
export type {
  LocalAgentExecutorDeps,
  LocalAgentSession,
  StreamEventListener
} from './LocalAgentExecutor'

export { DelegateExecutor, createDelegateModelResolver } from './DelegateExecutor'
export type { DelegateExecutorDeps, DelegateJobQueue } from './DelegateExecutor'

export {
  ClaudeCloudExecutor,
  applyClaudeBackgroundSession,
  parseBackgroundSessionId,
  mapClaudeAgentStatus
} from './ClaudeCloudExecutor'
export type {
  ClaudeCloudExecutorDeps,
  ClaudeBgApply,
  ClaudeBgApplyOpts,
  ClaudeBgApplyResult
} from './ClaudeCloudExecutor'

export {
  CodexCloudExecutor,
  applyCodexCloudTask,
  parseCodexCloudTaskId,
  mapCodexCloudStatus,
  isCodexQuotaExhaustion
} from './CodexCloudExecutor'
export type {
  CodexCloudExecutorDeps,
  CodexCloudApply,
  CodexCloudApplyOpts,
  CodexCloudApplyResult
} from './CodexCloudExecutor'
