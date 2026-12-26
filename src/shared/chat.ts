import type { AgentBrand } from './adapters/types'
import type { VerifyChatEvent } from './checks'
import type { ArtifactType } from './artifacts'
import type { ContextCardType } from './contextCards'
import type { SquadJobLine, SquadRouteOutcome } from './familiar/squadThread'
import type { DiffCardFile, DiffOmitted } from './diffCard'
import type { CompactionTrigger } from './streamEvents'
import type { SessionStopReason } from './sessionStop'

// Chat message shapes that cross the process boundary: the main process
// persists and reads them (ChatDatabase, Hub tools), the renderer renders them.

export type ChatMessageRole = 'user' | 'agent' | 'system'

/** A discrete block of content within an agent message. */
export type ChatMessagePart =
  | { type: 'text'; text: string; segmentId?: string; replaceSegment?: boolean }
  | { type: 'thinking'; text: string; segmentId?: string; replaceSegment?: boolean }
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
      /** Background task id associated with this tool result (e.g. `task-730`). */
      taskId?: string
      /** Originating command/tool summary when rendered standalone or reconciled. */
      sourceSummary?: string
      /** Final elapsed duration in ms for a background task completion. */
      durationMs?: number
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
      /** Full raw text for expandable plain-text cards when longer than `excerpt` (capped at 64 KB). */
      fullText?: string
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
  /** On an `interrupted` stop marker: why the turn never finished. */
  | { type: 'cut-off'; reason: SessionStopReason }
  /** A chat-run card stuck in Verify (WS43-9, K49): the digest and the three ways out. */
  | { type: 'verify-stuck'; event: VerifyChatEvent }
  /** Lightweight user reaction on a Familiar's message or job update (spec-familiar-conversational-feed CF7). */
  | { type: 'squad-reaction'; reaction: 'up' | 'down'; at: number }
  /** Context for a user reply that answered an inline Familiar ask (spec-familiar-conversational-feed CF5). */
  | {
      type: 'squad-ask-answer'
      askId: string
      action: 'do' | 'dismiss' | 'take-over'
      context: string
    }
  | CompactionDividerPart
  | HandoffLinkPart
  | HandoffDividerPart

/**
 * A context compaction (spec-chat-compaction CC2): inside the reply it interrupted,
 * or on its own `role: 'system'` row when no reply had started. The messages before
 * it stay in the transcript: compaction never deletes.
 */
export interface CompactionDividerPart {
  type: 'compaction-divider'
  /** Absent on rows saved before dividers could sit inside a reply. */
  id?: string
  /** When it happened, epoch ms. */
  at?: number
  trigger: CompactionTrigger
  preTokens?: number
  postTokens?: number
  /** Present when Kleron generated or received a summary (editable for HTTP/Ollama checkpoints). */
  summary?: string
  checkpointId?: string
  editable?: boolean
}

/** What `chat:compact` answers (spec-chat-compaction §3.4). `error` says why it didn't start. */
export interface ChatCompactResult {
  ok: boolean
  checkpointId?: string
  error?: string
}

/** A link between a chat and the fresh chat it was continued in (spec-chat-compaction CC7). */
export interface HandoffLinkPart {
  type: 'handoff-link'
  direction: 'from' | 'to'
  conversationId: string
  conversationTitle: string
}

export type HandoffDeliveryMode = 'verbatim' | 'delta' | 'summary' | 'native-model-switch'

/**
 * A mid-chat agent handoff recorded on a standalone `role: 'system'` row right
 * before the turn carrying the handoff (spec-mid-chat-agent-handoff AH7).
 */
export interface HandoffDividerPart {
  type: 'handoff-divider'
  fromAgentLabel: string
  fromBrand?: AgentBrand
  toAgentLabel: string
  toBrand?: AgentBrand
  mode: HandoffDeliveryMode
  /** Prior turns (or intervening turns, for `delta`) represented in the handoff. */
  turnsIncluded: number
  /** Estimated tokens of the injected handoff block (0 for `native-model-switch`). */
  estimatedTokens: number
  /** Whether a compaction checkpoint was used as the starting floor. */
  usedCheckpoint?: boolean
  /** Exact injected handoff text (or brief) for inspection in the collapsible UI. */
  payloadPreview?: string
  /** Set if brief summarization failed and Kleron fell back to truncated transcript. */
  degraded?: boolean
}
