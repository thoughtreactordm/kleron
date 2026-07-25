// =============================================================================
// Zod schemas for the kleron_ouro_* tool family (LM-23).
// =============================================================================
// Mirrors `src/shared/loop` shapes so MCP / http-agentic args cannot drift from
// the runtime data model. Used as `inputSchema` raw shapes on KLERON_TOOLS.
// =============================================================================

import { z } from 'zod'
import { LOOP_GRAPH_VERSION } from '../../../../shared/loop'

const effortEnum = z.enum(['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'])
const checkpointDecisionEnum = z.enum(['approve', 'reject', 'edit-and-continue'])
const notifyChannelEnum = z.enum(['toast', 'push', 'alarm'])
const guardActionEnum = z.enum(['continue', 'pause', 'notify', 'alarm', 'escalate'])
const judgeVerdictEnum = z.enum(['continue', 'stop', 'escalate'])
const runStatusEnum = z.enum([
  'idle',
  'running',
  'paused',
  'awaiting-remote',
  'done',
  'failed',
  'killed'
])

const positionSchema = z.object({
  x: z.number(),
  y: z.number()
})

const predicateSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('iterations'),
    max: z.number(),
    label: z.string().optional()
  }),
  z.object({
    kind: z.literal('wallClock'),
    maxMs: z.number(),
    label: z.string().optional()
  }),
  z.object({
    kind: z.literal('tokenBudget'),
    max: z.number(),
    label: z.string().optional()
  }),
  z.object({
    kind: z.literal('costUsd'),
    max: z.number(),
    label: z.string().optional()
  }),
  z.object({
    kind: z.literal('exitCode'),
    equals: z.number(),
    label: z.string().optional()
  }),
  z.object({
    kind: z.literal('testsPass'),
    label: z.string().optional()
  }),
  z.object({
    kind: z.literal('lintErrors'),
    max: z.number(),
    label: z.string().optional()
  }),
  z.object({
    kind: z.literal('regex'),
    pattern: z.string(),
    flags: z.string().optional(),
    source: z.enum(['output', 'diff']).optional(),
    label: z.string().optional()
  }),
  z.object({
    kind: z.literal('filesChanged'),
    min: z.number().optional(),
    max: z.number().optional(),
    paths: z.array(z.string()).optional(),
    label: z.string().optional()
  })
])

const guardJudgeSchema = z.object({
  model: z.string(),
  rubric: z.string(),
  returns: z.array(judgeVerdictEnum).optional()
})

const guardSpecSchema = z.object({
  deterministic: z.array(predicateSchema),
  judge: guardJudgeSchema.optional(),
  onTrigger: guardActionEnum,
  escalateToExecutorId: z.string().optional(),
  message: z.string().optional()
})

const nodeBase = {
  id: z.string(),
  label: z.string().optional(),
  position: positionSchema
}

const taskNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('task'),
  prompt: z.string(),
  executorId: z.string(),
  agentId: z.string().optional(),
  effort: effortEnum.optional()
})

const guardNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('guard'),
  guard: guardSpecSchema
})

const branchNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('branch'),
  routes: z.record(z.string(), z.string()),
  defaultTargetId: z.string().optional()
})

const loopBackNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('loop-back'),
  targetNodeId: z.string(),
  until: z.union([predicateSchema, z.array(predicateSchema)]).optional(),
  maxIterations: z.number().optional()
})

const boardSourceNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('board-source'),
  sourceStatus: z.string(),
  workstream: z.string().optional(),
  stageStatuses: z.array(z.string()).optional()
})

const humanNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('human'),
  prompt: z.string(),
  decisions: z.array(checkpointDecisionEnum).optional()
})

const notifyNodeSchema = z.object({
  ...nodeBase,
  kind: z.literal('notify'),
  message: z.string(),
  channel: notifyChannelEnum
})

/** Full v1 node discriminator — every kind the runtime understands. */
export const loopNodeSchema = z.discriminatedUnion('kind', [
  taskNodeSchema,
  guardNodeSchema,
  branchNodeSchema,
  loopBackNodeSchema,
  boardSourceNodeSchema,
  humanNodeSchema,
  notifyNodeSchema
])

export const loopEdgeSchema = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  kind: z.enum(['flow', 'branch']).optional(),
  label: z.string().optional()
})

export const loopGraphDefaultsSchema = z.object({
  maxIterations: z.number(),
  tokenBudget: z.number().optional(),
  costBudgetUsd: z.number().optional(),
  wallClockMs: z.number().optional(),
  executorId: z.string().optional(),
  judgeModel: z.string().optional()
})

const partialDefaultsSchema = loopGraphDefaultsSchema.partial()

/** `kleron_ouro_create_loop` — accept a full typed graph payload, not only a shell. */
export const loopGraphCreateShape = {
  name: z.string().describe('Display name for the loop (required)'),
  id: z.string().optional().describe('Explicit id / filename slug; derived from name when omitted'),
  description: z.string().optional().describe('Optional longer description'),
  nodes: z
    .array(loopNodeSchema)
    .optional()
    .describe('Full node list (task/guard/branch/loop-back/board-source/human/notify)'),
  edges: z.array(loopEdgeSchema).optional().describe('Edges connecting nodes'),
  defaults: partialDefaultsSchema.optional().describe('Per-graph safety defaults'),
  entryNodeId: z.string().optional().describe('Explicit entry node; inferred when omitted'),
  version: z
    .literal(LOOP_GRAPH_VERSION)
    .optional()
    .describe(`Schema version (only ${LOOP_GRAPH_VERSION} is accepted)`)
} as const

/** `kleron_ouro_update_loop` — patch metadata/defaults; replace nodes/edges when supplied. */
export const loopGraphUpdateShape = {
  loopId: z.string().describe('Id of the loop graph to update (immutable filename identity)'),
  name: z.string().optional().describe('New display name'),
  description: z.string().nullable().optional().describe('New description; null clears it'),
  nodes: z
    .array(loopNodeSchema)
    .optional()
    .describe('Full replacement node list when editing the graph body'),
  edges: z.array(loopEdgeSchema).optional().describe('Full replacement edge list'),
  defaults: partialDefaultsSchema.optional().describe('Merged into existing defaults'),
  entryNodeId: z
    .string()
    .nullable()
    .optional()
    .describe('New entry node; null clears the explicit entry')
} as const

export const checkpointDecisionShape = {
  runId: z.string().describe('Paused run id'),
  decision: checkpointDecisionEnum.describe('approve | reject | edit-and-continue'),
  editedText: z.string().optional().describe('Required when decision is edit-and-continue'),
  note: z.string().optional().describe('Optional note recorded on the gate iteration')
} as const

export const runStatusFilterSchema = runStatusEnum

/** Compact list summary — keep agent context small. */
export function loopGraphSummary(graph: {
  id: string
  name: string
  description?: string
  nodes: unknown[]
  edges: unknown[]
  defaults: unknown
  createdAt?: string
  updatedAt?: string
}): Record<string, unknown> {
  return {
    id: graph.id,
    name: graph.name,
    description: graph.description ?? null,
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
    defaults: graph.defaults,
    createdAt: graph.createdAt ?? null,
    updatedAt: graph.updatedAt ?? null
  }
}

/** Compact run summary — no iteration trace. */
export function loopRunSummary(run: {
  id: string
  graphId: string
  state: { status: string; iteration: number; activeNodeId: string | null; pauseReason?: string }
  createdAt: string
  updatedAt: string
  startedAt?: string
  endedAt?: string
}): Record<string, unknown> {
  return {
    id: run.id,
    loopId: run.graphId,
    graphId: run.graphId,
    status: run.state.status,
    iteration: run.state.iteration,
    activeNodeId: run.state.activeNodeId,
    pauseReason: run.state.pauseReason ?? null,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    startedAt: run.startedAt ?? null,
    endedAt: run.endedAt ?? null
  }
}
