// Ouro executors barrel (LM-06 / LM-07 / LM-08 / LM-17). Codex cloud lands in LM-18.

export type {
  ExecHandle,
  ExecStatus,
  ExecStatusKind,
  Executor,
  LoopExecutorId,
  NodeExecution
} from '../../../../shared/loop'

export { LOOP_EXECUTOR_IDS } from '../../../../shared/loop'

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
  buildJudgePrompt,
  isJudgeExecution,
  parseJudgeVerdict
} from './DelegateExecutor'
export type { DelegateExecutorDeps, DelegateJobQueue, ParsedJudgeVerdict } from './DelegateExecutor'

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
