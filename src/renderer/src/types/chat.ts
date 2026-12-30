import type { RewindPoint } from '@shared/streamEvents'
import type { AgentBrand } from '@shared/adapters/types'
import type { ChatMessagePart, ChatMessageRole } from '@shared/chat'
import type { AnswerVersions } from '@shared/chatDb'

export type { ChatMessagePart, ChatMessageRole } from '@shared/chat'

/**
 * One item from the agent's task-tracking tools (Claude `TaskCreate` / `TaskUpdate`, verified on
 * claude 2.1.156). These are incremental, not a snapshot: `TaskCreate` adds one task and
 * `TaskUpdate` mutates one by id. The CLI numbers tasks sequentially, so the Nth `TaskCreate`
 * observed is task id "N".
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
   * Display text shown in place of `content` in the transcript, set when a user `/command` defines
   * `display-text` in its skill frontmatter. The raw command still goes to the agent via
   * `content`.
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
  streaming?: boolean
  /** Git HEAD SHA at the moment this user message was submitted — scopes diff cards to this turn. */
  baselineSha?: string
  /** Files dirty before this turn — excluded from the agent diff. */
  untrackedBaseline?: string[]
  rewindPoint?: RewindPoint
  answers?: AnswerVersions
}
