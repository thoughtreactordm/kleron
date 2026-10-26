// familiar.ts — kleron_familiar_request and kleron_familiar_remember, the two
// tools only a Familiar run's session sees (spec-familiar §5.6 step 4, D14).

import { z } from 'zod'
import { FAMILIAR_REQUEST_ACTIONS } from '../../shared/familiar/types'
import { familiarToolBridge } from '../familiar/toolBridge'
import { slog, textResult, errMessage, defineTool } from './core'
import { gateFamiliar } from './gate'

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
    summary: z.string().describe('One line for the owner: what you want to do and why')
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

export const familiarRemember = defineTool({
  name: 'kleron_familiar_remember',
  description:
    'Keep a short private note for future runs under this mandate: a decision, a gotcha, ' +
    'where something lives. Notes come back in your next run. Never store secrets.',
  inputSchema: {
    note: z.string().min(1).max(4000).describe('The note, in a sentence or two')
  },
  gate: gateFamiliar,
  async handler({ note }, ctx) {
    const bridge = familiarToolBridge()
    if (!bridge) return textResult(NO_HOST, true)
    try {
      const { noteId } = bridge.remember(ctx.conversationId, note)
      return textResult(`Noted (${noteId}).`)
    } catch (err) {
      return textResult(errMessage(err), true)
    }
  }
})
