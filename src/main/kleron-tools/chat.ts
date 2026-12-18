// chat.ts — the in-chat parity verbs (ask_user / propose_plan / task_* /
// report_progress) and chat-history search.

import { z } from 'zod'
import { searchMessages } from '../services/ChatDatabase'
import { INTERACTION_DETACHED_MESSAGE } from '../../shared/streamEvents'
import { textResult, errMessage, isDetached, defineTool, toolRoot } from './core'
import { gateAlways, gateAskUser, gateTaskTools, gateProposePlan } from './gate'
import { nextTaskId } from './conversation'

// ── Parity verbs: propose_plan / ask_user / task_* / report_progress ─────────

export const proposePlan = defineTool({
  name: 'kleron_propose_plan',
  description:
    'Present your implementation plan to the user for approval and wait for their decision. ' +
    'Call this when you are in plan mode and the plan is ready. ' +
    'Only one blocking interaction may be outstanding — do not call this while a question or another plan is awaiting the user. ' +
    'If the user requests changes, the result tells you their feedback — revise and call again. ' +
    'Do not begin implementation until a later turn.',
  inputSchema: {
    plan: z.string().describe('The complete implementation plan as markdown for the user to review')
  },
  gate: gateProposePlan,
  async handler({ plan }, ctx) {
    try {
      // Shaped exactly like Claude's native ExitPlanMode can_use_tool request so
      // the existing plan-review card renders it with zero UI changes.
      const decision = await ctx.requestDecision({
        toolName: 'ExitPlanMode',
        toolInput: { plan },
        message: 'Plan ready for review'
      })
      if (decision.behavior === 'allow') {
        return textResult(
          JSON.stringify({
            approved: true,
            message:
              'The user approved the plan. Stop here — implementation begins on the next user turn.'
          })
        )
      }
      return textResult(
        JSON.stringify({
          approved: false,
          feedback:
            decision.message ??
            'The user requested changes. Revise the plan and call kleron_propose_plan again.'
        })
      )
    } catch (err) {
      // Plan review runs long by nature — detach means "still under review",
      // not "rejected". Re-proposing would only hit the busy refusal.
      if (isDetached(err)) return textResult(INTERACTION_DETACHED_MESSAGE)
      return textResult(errMessage(err), true)
    }
  }
})

export const askUser = defineTool({
  name: 'kleron_ask_user',
  description:
    'Ask the user one or more multiple-choice questions through the Kleron UI and wait for their answers. ' +
    'Use this whenever you need a decision, clarification, or preference from the user mid-task. ' +
    "Issue only one outstanding blocking interaction at a time — if a question or approval is already waiting, wait for the user's answer before calling this again. " +
    "Pack related choices into this call's questions array (max 4) instead of firing parallel calls. " +
    'Returns a JSON object mapping each question to the chosen option label(s), plus optional free-text notes.',
  inputSchema: {
    questions: z
      .array(
        z.object({
          question: z.string().describe('The complete question to ask the user'),
          header: z.string().optional().describe('Very short label/chip (max ~12 chars)'),
          multiSelect: z.boolean().optional().describe('Allow selecting multiple options'),
          options: z
            .array(
              z.object({
                label: z.string().describe('Concise display text for this choice'),
                description: z.string().optional().describe('What this option means or implies')
              })
            )
            .min(2)
            .describe('2-4 distinct choices; the user can always answer free-form')
        })
      )
      .min(1)
      .max(4)
  },
  gate: gateAskUser,
  async handler({ questions }, ctx) {
    try {
      const decision = await ctx.requestDecision({
        toolName: 'AskUserQuestion',
        toolInput: { questions },
        message: 'Question from agent'
      })
      if (decision.behavior === 'allow') {
        const input = decision.updatedInput ?? {}
        return textResult(
          JSON.stringify({
            answers: input.answers ?? {},
            ...(input.annotations ? { annotations: input.annotations } : {})
          })
        )
      }
      return textResult(
        `The user declined to answer.${decision.message ? ` Feedback: ${decision.message}` : ''}`
      )
    } catch (err) {
      // The user is slower than the MCP client's 60s request timeout — the
      // normal case for a multi-question planning card. Not an error: the card
      // is live and their answers arrive as the next user turn.
      if (isDetached(err)) return textResult(INTERACTION_DETACHED_MESSAGE)
      return textResult(errMessage(err), true)
    }
  }
})

export const taskCreate = defineTool({
  name: 'kleron_task_create',
  description:
    'Add a task to the live checklist Kleron shows the user above the chat composer. ' +
    'Create tasks when starting multi-step work so the user can follow progress. ' +
    'Returns the taskId to use with kleron_task_update.',
  inputSchema: {
    subject: z.string().describe('Brief task title in imperative form'),
    activeForm: z
      .string()
      .optional()
      .describe('Present-continuous form shown while in progress (e.g. "Running tests")')
  },
  gate: gateTaskTools,
  async handler({ subject, activeForm }, ctx) {
    const count = nextTaskId(ctx.conversationId)
    ctx.emit({
      type: 'agent:tool-use',
      toolName: 'TaskCreate',
      toolInput: { taskId: String(count), subject, activeForm },
      message: `Task created: ${subject}`
    })
    return textResult(JSON.stringify({ taskId: String(count) }))
  }
})

export const taskUpdate = defineTool({
  name: 'kleron_task_update',
  description:
    "Update a task on the user's live checklist — set status to in_progress when starting " +
    'and completed when done. Only mark completed when fully accomplished.',
  inputSchema: {
    taskId: z.string().describe('Id returned by kleron_task_create'),
    status: z.enum(['pending', 'in_progress', 'completed']).optional(),
    subject: z.string().optional().describe('New task title'),
    activeForm: z.string().optional().describe('New present-continuous form')
  },
  gate: gateTaskTools,
  async handler({ taskId, status, subject, activeForm }, ctx) {
    ctx.emit({
      type: 'agent:tool-use',
      toolName: 'TaskUpdate',
      toolInput: { taskId, status, subject, activeForm },
      message: `Task ${taskId} updated`
    })
    return textResult(JSON.stringify({ ok: true }))
  }
})

export const reportProgress = defineTool({
  name: 'kleron_report_progress',
  description:
    'Surface a short progress note to the user in the Kleron chat transcript. ' +
    'Use sparingly for meaningful milestones during long-running work.',
  inputSchema: {
    message: z.string().describe('One-line progress note')
  },
  appendNudge: true,
  gate: gateAlways,
  async handler({ message }, ctx) {
    ctx.emit({ type: 'agent:reasoning', message, content: message })
    return textResult(JSON.stringify({ ok: true }))
  }
})

// ── Chat history ───────────────────────────────────────────────────────────

export const chatSearch = defineTool({
  name: 'kleron_chat_search',
  description:
    "Full-text search this project's chat history and return the matching messages. Use it to " +
    'locate a past conversation from a detail you already know — a commit hash, a file path, an ' +
    'error string, a distinctive phrase. When the user shows you a screenshot of a past chat, ' +
    'read the distinctive text out of the image yourself and pass it as `query`; this tool ' +
    'searches text only. Returns conversationId + messageId, so a hit can be opened or read back.',
  inputSchema: {
    query: z
      .string()
      .describe(
        'Text to match. Tokens are ANDed, and each is matched literally — file paths, hashes ' +
          'and punctuation are safe to pass verbatim.'
      ),
    conversationId: z.string().optional().describe('Restrict the search to one conversation'),
    role: z
      .enum(['user', 'agent', 'system'])
      .optional()
      .describe('Only match messages from this speaker'),
    limit: z.number().int().min(1).max(25).optional().describe('Max results (default 5, max 25)'),
    includeContent: z
      .boolean()
      .optional()
      .describe(
        'Return each full message body instead of just a snippet. Off by default — whole ' +
          'messages are long, so narrow the search first and re-run with this on.'
      )
  },
  gate: gateAlways,
  async handler({ query, conversationId, role, limit, includeContent }, ctx) {
    const projectPath = toolRoot(ctx)
    if (!projectPath)
      return textResult('No project is open — there is no chat history to search.', true)

    try {
      const results = searchMessages(projectPath, query, {
        conversationId,
        role,
        limit: limit ?? 5,
        includeContent
      })
      if (results.length === 0) return textResult(`No chat messages match "${query}".`)
      return textResult(JSON.stringify(results))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})
