import type { AgentBrand } from '@shared/adapters/types'
import type { ChatMessagePart, ChatMessageRole } from '@shared/chat'

export type { ChatMessagePart, ChatMessageRole } from '@shared/chat'
export type { DiffCardFile } from '@shared/diffCard'

/**
 * A single item from the agent's task-tracking tools (Claude `TaskCreate` /
 * `TaskUpdate`, verified on claude 2.1.156). Unlike a snapshot tool, these are
 * incremental: `TaskCreate` adds one task and `TaskUpdate` mutates one by id.
 * The CLI assigns ids sequentially in creation order (#1, #2, …), so the Nth
 * `TaskCreate` we observe is task id "N".
 */
export interface AgentTask {
  id: string
  subject: string
  status: 'pending' | 'in_progress' | 'completed'
  /** Present-tense form the agent shows while the task is in progress. */
  activeForm?: string
}

export interface ChatMessage {
  id: string
  role: ChatMessageRole
  content: string
  /**
   * Optional display text rendered in place of `content` in the chat transcript.
   * Populated when a user submits a `/command` whose skill defines `display-text`
   * in its frontmatter — the raw command still goes to the agent via `content`,
   * but the UI shows this friendlier label instead.
   */
  displayContent?: string
  timestamp: string
  terminalId?: string
  agentLabel?: string
  /** Iconify name for the brand backing this agent (e.g. 'simple-icons:claude'). */
  agentIcon?: string
  /**
   * Brand that produced this agent message. Used to gate the plain-text MCQ /
   * binary-choice heuristics off for the in-process HTTP-agentic runtime
   * (ollama/openrouter/kimi), which surfaces real prompts via the structured
   * `kleron_ask_user` tool instead of having intent scraped from prose.
   */
  brand?: AgentBrand
  /** Model id that produced this agent message (e.g. 'claude-sonnet-4-6', 'gpt-5.4'). */
  model?: string
  /** Structured message parts — used for agent messages with rich content. */
  parts?: ChatMessagePart[]
  /** True while the agent is still streaming output. */
  streaming?: boolean
  /** Git HEAD SHA at the moment this user message was submitted — scopes diff cards to this turn. */
  baselineSha?: string
  /** Files dirty before this turn — excluded from the agent diff. */
  untrackedBaseline?: string[]
}
