// familiar.ts — the kleron_familiar_* tools only a Familiar run's session sees:
// request and remember (spec-familiar §5.6 step 4, D14), findings, an upkeep
// run's report (WS31-20, §12 P2), and report, the run's own words on its feed
// card (spec-familiar-summary S6, §4.4). A supervisor turn (Tell Familiar…,
// §4.5) gets the run tools instead: runs, steer, run_control, run_budget,
// override, and propose, a stub until the proposals card lands.

import { z } from 'zod'
import {
  FAMILIAR_REQUEST_ACTIONS,
  RUN_CONTROL_ACTIONS,
  STEER_MAX_CHARS,
  type RunState
} from '../../shared/familiar/types'
import { WHY_REQUIRED } from '../familiar/approvals'
import { familiarToolBridge, type FamiliarToolBridge } from '../familiar/toolBridge'
import { slog, textResult, errMessage, defineTool } from './core'
import { gateFamiliar, gateProject, gateSupervisor } from './gate'

const NO_HOST = 'Familiar is not running, so nothing can be queued. Finish with a summary instead.'

export const familiarRequest = defineTool({
  name: 'kleron_familiar_request',
  description:
    "Ask the owner to approve an outward action you can't take on your own: push a branch, " +
    'open a PR, merge, comment, send email, write to a calendar or Notion, or spend past the ' +
    'budget. Returns an approval id at once and never waits: save a draft of what you meant ' +
    'to do, carry on with the rest of the work, and finish. Once approved you get one ' +
    'grant for exactly this action, used by your next matching call. Git actions name the ' +
    'target (branch for push/open_pr, PR number for merge/comment) and the remote. Other ' +
    'actions name the tool you will call and its exact input (for a shell tool, the command).',
  inputSchema: {
    action: z.enum(FAMILIAR_REQUEST_ACTIONS).describe('The outward action'),
    target: z
      .string()
      .optional()
      .describe('Git: branch (push, open_pr) or PR number (merge, comment)'),
    remote: z
      .string()
      .optional()
      .describe('Git: the remote for a push (e.g. "origin"), or the gh --repo'),
    tool: z.string().optional().describe('Non-git: the tool the action will call'),
    input: z
      .unknown()
      .optional()
      .describe('Non-git: the exact tool input, or the command string for a shell tool'),
    summary: z.string().describe('One line for the owner: what you want to do'),
    why: z
      .string({ error: WHY_REQUIRED })
      .describe('Required. The goal this action serves and what you checked first'),
    impact: z.string().optional().describe('What changes for the owner if it goes ahead')
  },
  gate: gateFamiliar,
  async handler(args, ctx) {
    const bridge = familiarToolBridge()
    if (!bridge) return textResult(NO_HOST, true)
    try {
      const { approvalId } = bridge.request(ctx.conversationId, args)
      slog('familiar-request', { action: args.action, approvalId })
      return textResult(
        `Queued as approval #${approvalId}. Don't wait for it: save a draft of what you meant ` +
          'to do, carry on with the rest of the work, then finish with a summary. Once the ' +
          'owner approves, a matching call passes exactly once.'
      )
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

export const familiarReport = defineTool({
  name: 'kleron_familiar_report',
  description:
    "Tell the owner, in your own words, where this run is: it updates the run's card in " +
    'their Familiar feed. Report at milestones: started, a plan, blocked, done. Keep it short.',
  inputSchema: {
    headline: z.string().min(1).max(200).describe('One line: what is happening'),
    body: z.string().max(2000).optional().describe('Short markdown: detail worth knowing'),
    next: z.string().max(300).optional().describe('What happens next, or what you need')
  },
  gate: gateFamiliar,
  async handler(args, ctx) {
    const bridge = familiarToolBridge()
    if (!bridge) return textResult(NO_HOST, true)
    try {
      bridge.report(ctx.conversationId, args)
      return textResult('Reported. Carry on.')
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

export const familiarRemember = defineTool({
  name: 'kleron_familiar_remember',
  description:
    'Keep a short private note for future runs under this mandate: a decision, a gotcha, ' +
    'where something lives. Notes come back in your next run. Never store secrets. In a ' +
    'chain step, set handoff to leave the next cards your handoff note instead.',
  inputSchema: {
    note: z.string().min(1).max(4000).describe('The note, in a sentence or two'),
    handoff: z
      .boolean()
      .optional()
      .describe(
        "Chain steps only: this is the card's handoff note (what you built, decisions later " +
          'cards must respect, follow-ups), read by the rest of the chain'
      )
  },
  gate: gateFamiliar,
  async handler({ note, handoff }, ctx) {
    const bridge = familiarToolBridge()
    if (!bridge) return textResult(NO_HOST, true)
    try {
      const { noteId } = bridge.remember(ctx.conversationId, note, { handoff })
      return textResult(handoff ? `Handoff noted (${noteId}).` : `Noted (${noteId}).`)
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

/** Findings per call; a template with more reports them over several calls. */
const FINDINGS_MAX = 50

export const familiarFindings = defineTool({
  name: 'kleron_familiar_findings',
  description:
    'Report what this upkeep run found. Only upkeep runs can call it. The host files each new ' +
    'finding as a triage card and skips ones already filed, so never create cards yourself. ' +
    'Report every finding you see on each run, including ones reported before: a finding a ' +
    'finished run leaves out is marked resolved. Give each a stable key that names the same ' +
    'problem the same way every run (e.g. "doc:README.md#install"), never a date or a count.',
  inputSchema: {
    findings: z
      .array(
        z.object({
          key: z.string().min(1).max(300).describe('Stable id for this problem across runs'),
          severity: z
            .enum(['info', 'warn', 'high'])
            .describe('high files a bug, else a suggestion'),
          title: z.string().min(1).max(200).describe('One line: what is wrong'),
          body: z.string().max(4000).describe('Markdown: where, the evidence, and a suggested fix')
        })
      )
      .min(1)
      .max(FINDINGS_MAX)
      .describe(`Up to ${FINDINGS_MAX} findings; call again for more`)
  },
  gate: (g) => gateFamiliar(g) && gateProject(g),
  async handler({ findings }, ctx) {
    const bridge = familiarToolBridge()
    if (!bridge) return textResult(NO_HOST, true)
    try {
      const { filed, known } = bridge.findings(ctx.conversationId, findings)
      slog('familiar-findings', { count: findings.length, filed, known })
      return textResult(
        `Recorded ${findings.length} finding(s): ${filed} new triage card(s), ${known} already ` +
          'filed. Report the rest the same way, then finish with a short summary.'
      )
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})

// ── Supervisor turns (spec-familiar-summary §4.5) ────────────────────────────

const RUN_STATES: [RunState, ...RunState[]] = [
  'queued',
  'running',
  'waiting-approval',
  'parked',
  'done',
  'failed',
  'interrupted'
]

/** Run a bridge call for the session, as the tool's text or its error. */
function viaBridge(call: (bridge: FamiliarToolBridge) => string): ReturnType<typeof textResult> {
  const bridge = familiarToolBridge()
  if (!bridge) return textResult(NO_HOST, true)
  try {
    return textResult(call(bridge))
  } catch (err) {
    return textResult(errMessage(err), true)
  }
}

export const familiarRuns = defineTool({
  name: 'kleron_familiar_runs',
  description:
    "List Familiar's runs, newest first, or read one run with its recent events. Use it to " +
    'find the run the owner means before you act on it.',
  inputSchema: {
    runId: z.string().optional().describe('Read this run in full, with its recent events'),
    states: z.array(z.enum(RUN_STATES)).optional().describe('Only runs in these states'),
    mandateId: z.string().optional().describe("Only this mandate's runs"),
    limit: z.number().int().min(1).max(50).optional().describe('At most this many (default 20)')
  },
  gate: gateSupervisor,
  async handler(args, ctx) {
    return viaBridge((b) => b.supervisorRuns(ctx.conversationId, args))
  }
})

export const familiarSteer = defineTool({
  name: 'kleron_familiar_steer',
  description:
    'Give a run an instruction from the owner. A running run takes it when its current turn ' +
    'ends (or at once with interrupt), a queued one when it starts, and a stopped one is ' +
    'resumed with it. It changes what the run does, never what it may do.',
  inputSchema: {
    runId: z.string().describe('The run'),
    message: z
      .string()
      .min(1)
      .max(STEER_MAX_CHARS)
      .describe("The instruction, in the owner's words where you can"),
    interrupt: z.boolean().optional().describe('Stop its current turn first')
  },
  gate: gateSupervisor,
  async handler(args, ctx) {
    return viaBridge((b) => b.supervisorSteer(ctx.conversationId, args))
  }
})

export const familiarRunControl = defineTool({
  name: 'kleron_familiar_run_control',
  description:
    "Change a run's lifecycle. pause: hold a queued run in the queue. stop: cancel a running " +
    'or queued run; it can resume later. resume: let a paused run start, or resume a stopped ' +
    'one. requeue: resume a stopped run, or run a finished one again. prioritize: start a ' +
    'queued run before the others.',
  inputSchema: {
    runId: z.string().describe('The run'),
    action: z.enum(RUN_CONTROL_ACTIONS).describe('What to do')
  },
  gate: gateSupervisor,
  async handler(args, ctx) {
    return viaBridge((b) => b.supervisorControl(ctx.conversationId, args))
  }
})

export const familiarRunBudget = defineTool({
  name: 'kleron_familiar_run_budget',
  description:
    "Change one run's budget or agent. capUsd replaces its mandate's daily paid cap for this " +
    'run; agentId switches its model (e.g. "claude:sonnet") from its next start. Both last ' +
    'only as long as this run and its resumes.',
  inputSchema: {
    runId: z.string().describe('The run'),
    capUsd: z.number().positive().optional().describe("The run's daily paid cap, in dollars"),
    agentId: z.string().min(1).optional().describe('The agent to run it on: brand or brand:model')
  },
  gate: gateSupervisor,
  async handler({ runId, capUsd, agentId }, ctx) {
    return viaBridge((b) =>
      b.supervisorOverride(
        ctx.conversationId,
        { runId, ...(capUsd !== undefined && { capUsd }), ...(agentId && { agentId }) },
        'run_budget'
      )
    )
  }
})

export const familiarOverride = defineTool({
  name: 'kleron_familiar_override',
  description:
    "Override the mandate for one run: instructions its prompt reads ahead of the mandate's " +
    'brief, and limits (a daily paid cap, a time limit). They apply from its next start and ' +
    'end with the run and its resumes. An empty instructions string clears earlier ones.',
  inputSchema: {
    runId: z.string().describe('The run'),
    instructions: z
      .string()
      .max(STEER_MAX_CHARS)
      .optional()
      .describe('What the run should do differently from its mandate'),
    limits: z
      .object({
        capUsd: z.number().positive().optional().describe("The run's daily paid cap, in dollars"),
        timeoutMinutes: z.number().int().min(1).optional().describe('Its wall-clock limit')
      })
      .optional()
  },
  gate: gateSupervisor,
  async handler({ runId, instructions, limits }, ctx) {
    return viaBridge((b) =>
      b.supervisorOverride(
        ctx.conversationId,
        {
          runId,
          ...(instructions !== undefined && { instructions }),
          ...(limits?.capUsd !== undefined && { capUsd: limits.capUsd }),
          ...(limits?.timeoutMinutes !== undefined && { timeoutMinutes: limits.timeoutMinutes })
        },
        'override'
      )
    )
  }
})

/** Until proposals land (S11), a lasting edit is only described to the owner. */
export const PROPOSE_UNAVAILABLE =
  "Lasting changes can't be proposed yet: proposals come in a later update. Nothing was " +
  'changed. Tell the owner in your closing message what you would change, and that they can ' +
  'make it in the mandate form for now.'

export const familiarPropose = defineTool({
  name: 'kleron_familiar_propose',
  description:
    'Propose a lasting change to a mandate, an upkeep job or a policy tier. Tightening ' +
    'changes apply at once; loosening ones wait for the owner to approve.',
  inputSchema: {
    target: z
      .object({
        kind: z.enum(['mandate', 'upkeep', 'policy']),
        id: z.string().describe('The mandate id, or the upkeep job id')
      })
      .describe('What to change'),
    change: z.string().min(1).max(STEER_MAX_CHARS).describe('The change, in words')
  },
  gate: gateSupervisor,
  // A stub: the proposals card replaces it (spec-familiar-summary S11).
  async handler() {
    return textResult(PROPOSE_UNAVAILABLE)
  }
})
