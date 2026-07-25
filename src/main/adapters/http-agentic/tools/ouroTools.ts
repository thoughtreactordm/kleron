// =============================================================================
// kleron_ouro_* tools — graph CRUD, run control, and history (LM-23).
// =============================================================================
// Registered into KLERON_TOOLS so MCP-backed CLI sessions and the in-process
// http-agentic dispatcher share one contract. Lifecycle mutations go through
// ouroLifecycle (same path as loopHandlers IPC).
// =============================================================================

import { z } from 'zod'
import type { LoopGraphCreate, LoopGraphUpdate, LoopRun, RunStatus } from '../../../../shared/loop'
import { loopGraphService } from '../../../services/loop/LoopGraphService'
import { loopRunService } from '../../../services/loop/loopRunHost'
import {
  decideOuroRun,
  deleteOuroRun,
  killOuroRun,
  pauseOuroRun,
  resumeOuroRun,
  runOuroLoop,
  stopOuroRun
} from '../../../services/loop/ouroLifecycle'
import type { ToolResult } from './coreTools'
import type { KleronTool, KleronToolContext, KleronToolGateInput } from './kleronTools'
import {
  checkpointDecisionShape,
  loopGraphCreateShape,
  loopGraphSummary,
  loopGraphUpdateShape,
  loopRunSummary,
  runStatusFilterSchema
} from './ouroToolSchemas'

function textResult(text: string, isError = false): ToolResult {
  return { content: text, isError }
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function declined(action: string, message?: string): ToolResult {
  return textResult(
    `The user declined to ${action}.${message ? ` Feedback: ${message}` : ''}`,
    true
  )
}

async function gateOr(
  ctx: KleronToolContext,
  toolName: string,
  toolInput: Record<string, unknown>,
  message: string
): Promise<{ allowed: boolean; message?: string } | { error: ToolResult }> {
  try {
    const decision = await ctx.requestDecision({ toolName, toolInput, message })
    return { allowed: decision.behavior === 'allow', message: decision.message }
  } catch (err) {
    return { error: textResult(errMessage(err), true) }
  }
}

const gateAlways = (_g?: KleronToolGateInput): boolean => {
  void _g
  return true
}

function defineTool<S extends z.ZodRawShape>(spec: {
  name: string
  description: string
  inputSchema: S
  appendNudge?: boolean
  gate(g: KleronToolGateInput): boolean
  handler(args: z.infer<z.ZodObject<S>>, ctx: KleronToolContext): Promise<ToolResult>
}): KleronTool {
  return spec as unknown as KleronTool
}

function asCreateInput(args: z.infer<z.ZodObject<typeof loopGraphCreateShape>>): LoopGraphCreate {
  const rest = { ...args }
  delete rest.version
  return rest
}

function asUpdateInput(args: z.infer<z.ZodObject<typeof loopGraphUpdateShape>>): {
  loopId: string
  patch: LoopGraphUpdate
} {
  const { loopId, ...patch } = args
  return { loopId, patch }
}

function runJson(run: LoopRun): string {
  return JSON.stringify(loopRunSummary(run))
}

// ── Reads (auto-allowed) ─────────────────────────────────────────────────────

const ouroListLoops = defineTool({
  name: 'kleron_ouro_list_loops',
  description:
    'List Ouro loop graph summaries for the open Kleron project (id, name, description, ' +
    'node/edge counts, defaults, timestamps). Prefer this before kleron_ouro_get_loop — ' +
    'do not dump every graph body into context.',
  inputSchema: {},
  gate: gateAlways,
  async handler() {
    try {
      const graphs = loopGraphService.list()
      return textResult(JSON.stringify(graphs.map(loopGraphSummary)))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const ouroGetLoop = defineTool({
  name: 'kleron_ouro_get_loop',
  description:
    'Read one full Ouro LoopGraph by id (nodes, edges, defaults, entry). Use ' +
    'kleron_ouro_list_loops first to discover ids.',
  inputSchema: {
    loopId: z.string().describe('Loop graph id (filename slug under .kleron/loops/)')
  },
  gate: gateAlways,
  async handler({ loopId }) {
    try {
      const graph = loopGraphService.get(loopId)
      if (!graph) return textResult(`No loop graph found with id "${loopId}".`, true)
      return textResult(JSON.stringify(graph))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const ouroListRuns = defineTool({
  name: 'kleron_ouro_list_runs',
  description:
    'List compact persisted Ouro run summaries, newest first. Pass loopId (maps to graphId) ' +
    'and/or status to filter. Monitor live runs with this + kleron_ouro_get_run rather than ' +
    'starting new runs.',
  inputSchema: {
    loopId: z
      .string()
      .optional()
      .describe('Filter to runs of this loop graph id (service graphId)'),
    status: runStatusFilterSchema
      .optional()
      .describe('Filter by run status (idle|running|paused|awaiting-remote|done|failed|killed)')
  },
  gate: gateAlways,
  async handler({ loopId, status }) {
    try {
      let runs = loopRunService.list(loopId)
      if (status) {
        const want = status as RunStatus
        runs = runs.filter((r) => r.state.status === want)
      }
      // Newest first (updatedAt desc; createdAt tie-break).
      runs = [...runs].sort((a, b) => {
        const byUpdated = b.updatedAt.localeCompare(a.updatedAt)
        return byUpdated !== 0 ? byUpdated : b.createdAt.localeCompare(a.createdAt)
      })
      return textResult(JSON.stringify(runs.map(loopRunSummary)))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const ouroGetRun = defineTool({
  name: 'kleron_ouro_get_run',
  description:
    'Read one persisted Ouro LoopRun (status, cursor, budgets) without its iteration trace. ' +
    'Use kleron_ouro_list_iterations for the ordered history.',
  inputSchema: {
    runId: z.string().describe('Persisted run id')
  },
  gate: gateAlways,
  async handler({ runId }) {
    try {
      const run = loopRunService.get(runId)
      if (!run) return textResult(`No loop run found with id "${runId}".`, true)
      return textResult(JSON.stringify(run))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const ouroListIterations = defineTool({
  name: 'kleron_ouro_list_iterations',
  description:
    'List ordered IterationRecord[] for a run — for trace/debug/history inspection. Prefer ' +
    'this over repeatedly calling kleron_ouro_run_loop.',
  inputSchema: {
    runId: z.string().describe('Persisted run id')
  },
  gate: gateAlways,
  async handler({ runId }) {
    try {
      return textResult(JSON.stringify(loopRunService.listIterations(runId)))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

// ── Definition mutations (approval required) ─────────────────────────────────

const ouroCreateLoop = defineTool({
  name: 'kleron_ouro_create_loop',
  description:
    'Create an Ouro loop definition at .kleron/loops/<id>.ouro.json through LoopGraphService. ' +
    'Accepts the full typed graph payload (any v1 node kind), not only an empty shell. ' +
    'Requires user approval. Graph writes are project-root-confined, atomic, and git-tracked.',
  inputSchema: loopGraphCreateShape,
  gate: gateAlways,
  async handler(args, ctx) {
    const input = asCreateInput(args)
    const gate = await gateOr(
      ctx,
      'kleron_ouro_create_loop',
      input as unknown as Record<string, unknown>,
      `Agent wants to create Ouro loop "${input.name}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('create the Ouro loop', gate.message)
    try {
      const graph = loopGraphService.create(input)
      return textResult(JSON.stringify(graph))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const ouroUpdateLoop = defineTool({
  name: 'kleron_ouro_update_loop',
  description:
    'Patch an Ouro loop definition (metadata/defaults) and replace nodes/edges when supplied. ' +
    'Preserves the immutable graph id and LoopGraphService idempotent no-op writes. ' +
    'Requires user approval.',
  inputSchema: loopGraphUpdateShape,
  gate: gateAlways,
  async handler(args, ctx) {
    const { loopId, patch } = asUpdateInput(args)
    const gate = await gateOr(
      ctx,
      'kleron_ouro_update_loop',
      args as unknown as Record<string, unknown>,
      `Agent wants to update Ouro loop "${loopId}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('update the Ouro loop', gate.message)
    try {
      const graph = loopGraphService.update(loopId, patch)
      return textResult(JSON.stringify(graph))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const ouroDeleteLoop = defineTool({
  name: 'kleron_ouro_delete_loop',
  description:
    'Delete an Ouro loop definition file only (returns { deleted }). Persisted run rows are ' +
    'not implicitly deleted. Requires user approval.',
  inputSchema: {
    loopId: z.string().describe('Loop graph id to delete')
  },
  gate: gateAlways,
  async handler({ loopId }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_ouro_delete_loop',
      { loopId },
      `Agent wants to delete Ouro loop "${loopId}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('delete the Ouro loop', gate.message)
    try {
      return textResult(JSON.stringify({ deleted: loopGraphService.delete(loopId) }))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

// ── Run lifecycle (approval required) ────────────────────────────────────────

const ouroRunLoop = defineTool({
  name: 'kleron_ouro_run_loop',
  description:
    'Validate a loop graph exists, create a run, start it, and return the started run ' +
    'immediately while OuroRuntime drives in the background. A pump failure persists/emits ' +
    'run-failed — this request does not block for the duration of the loop. Monitor with ' +
    'kleron_ouro_get_run / kleron_ouro_list_iterations. Requires user approval.',
  inputSchema: {
    loopId: z.string().describe('Loop graph id to run'),
    activeNodeId: z
      .string()
      .optional()
      .describe('Optional entry/cursor node override for the start')
  },
  gate: gateAlways,
  async handler({ loopId, activeNodeId }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_ouro_run_loop',
      { loopId, activeNodeId },
      `Agent wants to start Ouro loop "${loopId}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('start the Ouro loop', gate.message)
    try {
      const run = runOuroLoop(loopId, activeNodeId)
      return textResult(runJson(run))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const ouroPauseRun = defineTool({
  name: 'kleron_ouro_pause_run',
  description: 'Pause a live Ouro run (running / awaiting-remote). Requires user approval.',
  inputSchema: {
    runId: z.string().describe('Run id to pause'),
    reason: z.string().optional().describe('Optional pause reason surfaced in the UI')
  },
  gate: gateAlways,
  async handler({ runId, reason }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_ouro_pause_run',
      { runId, reason },
      `Agent wants to pause Ouro run "${runId}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('pause the Ouro run', gate.message)
    try {
      return textResult(runJson(pauseOuroRun(runId, reason)))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const ouroResumeRun = defineTool({
  name: 'kleron_ouro_resume_run',
  description:
    'Soft-resume a paused/awaiting-remote Ouro run. A Human/Guard/alarm checkpoint still ' +
    'requires kleron_ouro_decide_run — resume cannot bypass the gate. Requires user approval.',
  inputSchema: {
    runId: z.string().describe('Run id to resume')
  },
  gate: gateAlways,
  async handler({ runId }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_ouro_resume_run',
      { runId },
      `Agent wants to resume Ouro run "${runId}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('resume the Ouro run', gate.message)
    try {
      const run = await resumeOuroRun(runId)
      return textResult(runJson(run))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const ouroDecideRun = defineTool({
  name: 'kleron_ouro_decide_run',
  description:
    'Answer a paused Ouro checkpoint (HumanNode / paused Guard / alarm): approve, reject, or ' +
    'edit-and-continue (editedText required for edit). Prefer this at checkpoint gates instead ' +
    'of resume. Requires user approval.',
  inputSchema: checkpointDecisionShape,
  gate: gateAlways,
  async handler({ runId, decision, editedText, note }, ctx) {
    if (decision === 'edit-and-continue' && editedText === undefined) {
      return textResult('edit-and-continue requires editedText.', true)
    }
    const gate = await gateOr(
      ctx,
      'kleron_ouro_decide_run',
      { runId, decision, editedText, note },
      `Agent wants to ${decision} checkpoint on Ouro run "${runId}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined(`decide the Ouro checkpoint (${decision})`, gate.message)
    try {
      const run = await decideOuroRun(runId, { decision, editedText, note })
      return textResult(runJson(run))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const ouroStopRun = defineTool({
  name: 'kleron_ouro_stop_run',
  description: 'Gracefully stop an Ouro run and persist stopped state. Requires user approval.',
  inputSchema: {
    runId: z.string().describe('Run id to stop')
  },
  gate: gateAlways,
  async handler({ runId }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_ouro_stop_run',
      { runId },
      `Agent wants to stop Ouro run "${runId}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('stop the Ouro run', gate.message)
    try {
      return textResult(runJson(stopOuroRun(runId)))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const ouroKillRun = defineTool({
  name: 'kleron_ouro_kill_run',
  description:
    'Abort the active Ouro executor/runtime for a run and persist status killed. ' +
    'Requires user approval.',
  inputSchema: {
    runId: z.string().describe('Run id to kill')
  },
  gate: gateAlways,
  async handler({ runId }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_ouro_kill_run',
      { runId },
      `Agent wants to kill Ouro run "${runId}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('kill the Ouro run', gate.message)
    try {
      const run = await killOuroRun(runId)
      return textResult(runJson(run))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

const ouroDeleteRun = defineTool({
  name: 'kleron_ouro_delete_run',
  description:
    'Delete persisted Ouro run history (and its iterations) only — does not delete the loop ' +
    'definition. Requires user approval.',
  inputSchema: {
    runId: z.string().describe('Run id whose history should be deleted')
  },
  gate: gateAlways,
  async handler({ runId }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_ouro_delete_run',
      { runId },
      `Agent wants to delete Ouro run history "${runId}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('delete the Ouro run history', gate.message)
    try {
      return textResult(JSON.stringify({ deleted: deleteOuroRun(runId) }))
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

/** Ouro MCP / http-agentic tool family — appended to KLERON_TOOLS. */
export const OURO_TOOLS: KleronTool[] = [
  ouroListLoops,
  ouroGetLoop,
  ouroListRuns,
  ouroGetRun,
  ouroListIterations,
  ouroCreateLoop,
  ouroUpdateLoop,
  ouroDeleteLoop,
  ouroRunLoop,
  ouroPauseRun,
  ouroResumeRun,
  ouroDecideRun,
  ouroStopRun,
  ouroKillRun,
  ouroDeleteRun
]

/** Tool names in the Ouro family (for catalog parity / tests). */
export const OURO_TOOL_NAMES = OURO_TOOLS.map((t) => t.name)
