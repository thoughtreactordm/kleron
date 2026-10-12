// ---------------------------------------------------------------------------
// Executors — shared barrel
// ---------------------------------------------------------------------------

export type {
  ExecHandle,
  ExecStatus,
  ExecStatusKind,
  Executor,
  ExecutorId,
  ExecutorLocality,
  ExecutorOption,
  ExecutionRequest
} from './executor'

export {
  EXECUTOR_IDS,
  EXECUTOR_OPTIONS,
  EXECUTOR_SESSION_PREFIX,
  executorLabel,
  executorOption,
  isExecutorSessionId,
  isExecutorStreamTerminalId
} from './executor'

export type { RemoteExecContract, RemoteExecKind, RemotePollStrategy } from './remote'

export { REMOTE_EXEC_CONTRACTS, remoteExecContract } from './remote'
