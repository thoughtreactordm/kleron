// ---------------------------------------------------------------------------
// Ouro — shared barrel (LM-01)
// ---------------------------------------------------------------------------

export type {
  BudgetSpent,
  BranchNode,
  BranchRouteKey,
  BoardSourceNode,
  CheckpointDecision,
  CheckpointDecisionInput,
  GuardNode,
  HumanNode,
  IterationRecord,
  IterationRecordStatus,
  LoopBackNode,
  LoopEdge,
  LoopEdgeKind,
  LoopGraph,
  LoopGraphCreate,
  LoopGraphDefaults,
  LoopGraphUpdate,
  LoopGraphVersion,
  LoopNode,
  LoopNodeKind,
  LoopNodePosition,
  LoopRun,
  LoopRunCreate,
  LoopRunEvent,
  LoopRunEventType,
  LoopRunStatePatch,
  NotifyChannel,
  NotifyNode,
  RunState,
  RunStatus,
  TaskNode
} from './types'

export {
  ALL_CHECKPOINT_DECISIONS,
  LOOP_CHANGED_CHANNEL,
  LOOP_GRAPH_EXT,
  LOOP_GRAPH_VERSION,
  LOOP_GRAPHS_DIR,
  LOOP_RUN_EVENT_CHANNEL,
  OURO_CONVERSATION_PREFIX,
  isOuroConversationId,
  isOuroStreamTerminalId
} from './types'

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
  LoopExecutorLocality,
  LoopExecutorOption,
  NodeExecution
} from './executor'

export {
  LOOP_EXECUTOR_IDS,
  LOOP_EXECUTOR_OPTIONS,
  loopExecutorLabel,
  loopExecutorOption
} from './executor'

export type { RemoteExecContract, RemoteExecKind, RemotePollStrategy } from './remote'

export { REMOTE_EXEC_CONTRACTS, remoteExecContract } from './remote'

export type { OuroTemplateId, OuroTemplateInstantiateOptions, OuroTemplateMeta } from './templates'

export {
  OURO_TEMPLATES,
  instantiateOuroTemplate,
  ouroTemplateMeta,
  shippedOuroTemplateGraph
} from './templates'
