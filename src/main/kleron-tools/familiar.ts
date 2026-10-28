// familiar.ts — the kleron_familiar_* tools only a Familiar run's session sees:
// request and remember (spec-familiar §5.6 step 4, D14), findings, an upkeep
// run's report (WS31-20, §12 P2), and report, the run's own words on its feed
// card (spec-familiar-summary S6, §4.4).

import { z } from 'zod'
import { FAMILIAR_REQUEST_ACTIONS } from '../../shared/familiar/types'
import { WHY_REQUIRED } from '../familiar/approvals'
import { familiarToolBridge } from '../familiar/toolBridge'
import { slog, textResult, errMessage, defineTool } from './core'
import { gateFamiliar, gateProject } from './gate'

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
