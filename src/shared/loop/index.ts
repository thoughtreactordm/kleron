// ---------------------------------------------------------------------------
// Ouro — shared barrel (LM-01)
// ---------------------------------------------------------------------------

export type {
  BudgetSpent,
  BranchNode,
  BranchRouteKey,
  BoardSourceNode,
  CheckpointDecision,
  GuardNode,
  HumanNode,
  IterationRecord,
  IterationRecordStatus,
  LoopBackNode,
  LoopEdge,
  LoopEdgeKind,
  LoopGraph,
  LoopGraphDefaults,
  LoopGraphVersion,
  LoopNode,
  LoopNodeKind,
  LoopNodePosition,
  NotifyChannel,
  NotifyNode,
  RunState,
  RunStatus,
  TaskNode
} from './types'

export { LOOP_GRAPH_VERSION } from './types'

export type {
  CostUsdPredicate,
  ExitCodePredicate,
  FilesChangedPredicate,
  GuardAction,
  GuardJudgeSpec,
  GuardSpec,
  IterationsPredicate,
  JudgeVerdict,
  LintErrorsPredicate,
  Predicate,
  PredicateKind,
  RegexPredicate,
  TestsPassPredicate,
  TokenBudgetPredicate,
  WallClockPredicate
} from './guards'

export type {
  ExecHandle,
  ExecStatus,
  ExecStatusKind,
  Executor,
  LoopExecutorId,
  NodeExecution
} from './executor'

export { LOOP_EXECUTOR_IDS } from './executor'

export type { RemoteExecContract, RemoteExecKind, RemotePollStrategy } from './remote'

export { REMOTE_EXEC_CONTRACTS, remoteExecContract } from './remote'
