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

export {
  LocalAgentExecutor,
  createLocalAgentExecutor,
  resolveLocalAgent
} from './LocalAgentExecutor'
export type {
  LocalAgentExecutorDeps,
  LocalAgentSession,
  StreamEventListener
} from './LocalAgentExecutor'

export {
  DelegateExecutor,
  createDelegateExecutor,
  createDelegateModelResolver
} from './DelegateExecutor'
export type { DelegateExecutorDeps, DelegateJobQueue } from './DelegateExecutor'

export {
  ClaudeCloudExecutor,
  createClaudeCloudExecutor,
  createClaudeCliRunner,
  applyClaudeBackgroundSession,
  parseBackgroundSessionId,
  mapClaudeAgentStatus
} from './ClaudeCloudExecutor'
export type {
  ClaudeCloudExecutorDeps,
  ClaudeCliRunner,
  ClaudeCliResult,
  ClaudeBgApply,
  ClaudeBgApplyOpts,
  ClaudeBgApplyResult
} from './ClaudeCloudExecutor'

export {
  CodexCloudExecutor,
  createCodexCloudExecutor,
  createCodexCliRunner,
  applyCodexCloudTask,
  parseCodexCloudTaskId,
  mapCodexCloudStatus,
  isCodexQuotaExhaustion
} from './CodexCloudExecutor'
export type {
  CodexCloudExecutorDeps,
  CodexCliRunner,
  CodexCliResult,
  CodexCloudApply,
  CodexCloudApplyOpts,
  CodexCloudApplyResult
} from './CodexCloudExecutor'
