import type { NotifyRequest } from '@shared/notifications'

export type ChatNotificationEvent =
  | { type: 'attention'; toolName: string }
  | { type: 'turnComplete' }
  | { type: 'turnError'; message?: string }
  | { type: 'turnContinued' }

export interface ChatNotificationContext {
  conversationId: string
  /** The chat's title, for the OS notification only: chat titles are generated from prompts. */
  chatTitle: string
  /** The agent's display name, e.g. "Claude Opus 5.5". */
  agentName: string
  /** The brand's label, e.g. "Claude"; safe for ntfy. */
  brandLabel: string
  /** The project folder's name; safe for ntfy. */
  projectName: string | null
}

const MAX_BODY = 160

const clip = (text: string): string =>
  text.length > MAX_BODY ? `${text.slice(0, MAX_BODY - 1).trimEnd()}…` : text

/** What a pending card asks of you, after the agent's name ("has a question"). */
export function attentionLine(toolName: string): string {
  if (toolName === 'ExitPlanMode') return 'has a plan for you to review'
  if (toolName === 'AskUserQuestion' || /ask_user/i.test(toolName)) return 'has a question'
  return `wants to use ${toolName}`
}

/**
 * The notify request for a chat event. The OS half may name the chat and the tool; the push half
 * carries only the type line, the brand and the project folder, never chat titles, prompts, output
 * or file names.
 */
export function chatNotifyRequest(
  event: ChatNotificationEvent,
  ctx: ChatNotificationContext
): NotifyRequest {
  const where = [ctx.brandLabel, ctx.projectName].filter(Boolean).join(' · ')
  const target = { kind: 'conversation' as const, conversationId: ctx.conversationId }
  switch (event.type) {
    case 'attention':
      return {
        type: 'attention',
        title: `${ctx.agentName} needs you`,
        body: clip(`${ctx.chatTitle}: ${attentionLine(event.toolName)}`),
        push: { title: 'Needs your input', message: where, priority: 4, tags: ['bell'] },
        target
      }
    case 'turnComplete':
      return {
        type: 'turnComplete',
        title: `${ctx.agentName} finished`,
        body: clip(ctx.chatTitle),
        push: { title: 'Turn finished', message: where, tags: ['white_check_mark'] },
        target
      }
    case 'turnError':
      return {
        type: 'turnError',
        title: `${ctx.agentName} hit an error`,
        body: clip(event.message ? `${ctx.chatTitle}: ${event.message}` : ctx.chatTitle),
        push: { title: 'Agent error', message: where, priority: 4, tags: ['warning'] },
        target
      }
    case 'turnContinued':
      return {
        type: 'turnError',
        title: `${ctx.agentName} was cut off, and Kleron continued it`,
        body: clip(ctx.chatTitle),
        push: { title: 'Turn cut off and continued', message: where, tags: ['arrow_forward'] },
        target
      }
  }
}
