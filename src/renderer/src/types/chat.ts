import type { AgentBrand } from '@shared/adapters/types'
import type { ArtifactType } from '@shared/artifacts'
import type { ContextCardType } from '@shared/contextCards'
import type { SquadJobLine, SquadRouteOutcome } from '@shared/familiar/squadThread'
import type { DiffCardFile, DiffOmitted } from '@shared/diffCard'

export type ChatMessageRole = 'user' | 'agent' | 'system'

/** A discrete block of content within an agent message. */
export type ChatMessagePart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | {
      type: 'tool-use'
      toolName: string
      callId?: string
      summary: string
      filePath?: string
      /** Raw tool input arguments — preserved so payloads like ExitPlanMode's
       * `plan` markdown survive into plan-card extraction. */
      toolInput?: Record<string, unknown>
    }
  | {
      type: 'tool-result'
      callId?: string
      content: string
      isError?: boolean
      /** Shell exit code, when the brand reports one structurally (Codex, Kiro). */
      exitCode?: number
      /** Content was clipped upstream (TOOL_RESULT_MAX_CHARS). */
      truncated?: boolean
    }
  | {
      type: 'multiple-choice'
      choices: Array<{ key: string; text: string }>
      /** Set after the user picks a choice — locks the buttons and dims unselected ones. */
      selectedKey?: string
    }
  | {
      type: 'binary-choice'
      /** Set after the user picks — locks the buttons. */
      selectedKey?: 'yes' | 'no'
    }
  | {
      type: 'plan'
      content: string
      /** Absolute path to the plan file written by the agent during plan mode. */
      filePath?: string
      status: 'pending' | 'approved' | 'rejected'
    }
  | {
      type: 'diff-card'
      baselineSha: string
      /** Absolute path where the diff was captured (worktree or project root). */
      cwd: string
      files: DiffCardFile[]
      /** Files left off the card once its size budget ran out (WS20-12). */
      omitted?: DiffOmitted
      /** The baseline commit is no longer in the repo, so no diff could be taken. */
      baseMissing?: boolean
    }
  | {
      /**
       * A pasted/dragged image attached to a user message. Carries the (already
       * downscaled + re-encoded) base64 data URI inline so it renders in the
       * transcript and persists with the message via the `message_parts` table —
       * no separate on-disk attachment store needed (WS10-3).
       */
      type: 'image'
      dataUri: string
      /** Original filename, used for alt text / download affordances. */
      filename?: string
      /** e.g. "image/webp", "image/png". */
      mediaType: string
      /** Optional label shown under the image — set for agent preview screenshots (WS18-3). */
      caption?: string
    }
  | {
      /**
       * Compact kanban-card preview attached to a user message when a board
       * card was pinned at send time. Persists via `message_parts` like images.
       */
      type: 'kanban-card'
      taskId: string
      title: string
      /** Column title at pin time (display label). */
      status: string
      priority: string
      labels: string[]
      workstreamId?: string
      bodyExcerpt?: string
    }
  | {
      /**
       * Compact preview of any other pinned context card (file, code selection,
       * terminal output, element, insight, git diff, widget, pasted text)
       * attached to a user message at send time. Kanban cards and images keep
       * their richer dedicated parts. Persists via `message_parts`.
       */
      type: 'context-card'
      cardType: ContextCardType
      title: string
      summary?: string
      /** Bounded text excerpt of what was pinned. */
      excerpt?: string
      /** Set when the pin points at a file — the preview opens it in the editor. */
      filePath?: string
      /** 1-based line to land on when opening `filePath` (code selections). */
      line?: number
      /** Explorer pin of a folder rather than a file. */
      isDirectory?: boolean
      /** Downscaled element screenshot (preview element selections). */
      thumbnailDataUri?: string
    }
  | {
      /**
       * Inline reference to an artifact the agent published this turn (WS14-7).
       * Carries just enough to render the card and reopen the panel without a
       * store read, and pins the version that was current when the card was
       * emitted — clicking an old card reopens *that* revision, not the latest.
       * Persists via `message_parts` so the reference survives a restart; the
       * artifact itself lives on disk under `.kleron/artifacts/`.
       */
      type: 'artifact'
      artifactId: string
      artifactType: ArtifactType
      title: string
      version: number
    }
  | { type: 'error'; text: string }
  /** A job line in a Familiar's thread (spec-familiar-squad R25): a system row linking the job chat. */
  | { type: 'squad-job-line'; line: SquadJobLine }
  /**
   * A message the Hub chat sent to the squad (R12): who took it, read live for
   * the reply. `text` is the message, kept so a pick between two can send it.
   */
  | { type: 'squad-route'; text: string; outcome: SquadRouteOutcome }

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
  /** Structured message parts — used for agent messages with rich content. */
  parts?: ChatMessagePart[]
  /** True while the agent is still streaming output. */
  streaming?: boolean
  /** Git HEAD SHA at the moment this user message was submitted — scopes diff cards to this turn. */
  baselineSha?: string
  /** Files dirty before this turn — excluded from the agent diff. */
  untrackedBaseline?: string[]
}
