import type { AutoContinueRefusal } from './autoContinue'
import type { AgentBrand } from './adapters/types'
import type { VerifyChatEvent } from './checks'
import type { ArtifactType } from './artifacts'
import type { ContextCardType } from './contextCards'
import type { SquadJobLine, SquadRouteOutcome } from './familiar/squadThread'
import type { DiffCardFile, DiffOmitted } from './diffCard'
import type { CompactionTrigger } from './streamEvents'
import type { SessionStopReason } from './sessionStop'
import type { WarningAction } from './museTrust'

// Chat message shapes that cross the process boundary: the main process
// persists and reads them (ChatDatabase, Hub tools), the renderer renders them.

export type ChatMessageRole = 'user' | 'agent' | 'system'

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
      /** Files left off the card once its size budget ran out. */
      omitted?: DiffOmitted
      /** The baseline commit is no longer in the repo, so no diff could be taken. */
      baseMissing?: boolean
    }
  | {
      /**
       * A pasted or dragged image attached to a user message. Carries the already downscaled,
       * re-encoded base64 data URI inline, so it renders in the transcript and persists via the
       * `message_parts` table with no separate on-disk attachment store.
       */
      type: 'image'
      dataUri: string
      /** Original filename, used for alt text / download affordances. */
      filename?: string
      /** e.g. "image/webp", "image/png". */
      mediaType: string
      /** Optional label shown under the image, set for agent preview screenshots. */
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
       * Inline reference to an artifact the agent published this turn. It pins the version current
       * when emitted, so an old card reopens that revision, not the latest. Persists via
       * `message_parts`; the artifact itself lives under `.kleron/artifacts/`.
       */
      type: 'artifact'
      artifactId: string
      artifactType: ArtifactType
      title: string
      version: number
    }
  | { type: 'error'; text: string; action?: WarningAction }
  /** A job line in a Familiar's thread: a system row linking the job chat. */
  | { type: 'squad-job-line'; line: SquadJobLine }
  /**
   * A message the Hub chat sent to the squad: who took it, read live for the reply. `text` is the
   * message, kept so a pick between two can send it.
   */
  | { type: 'squad-route'; text: string; outcome: SquadRouteOutcome }
  /** On an `interrupted` stop marker: why the turn never finished. */
  | {
      type: 'cut-off'
      reason: SessionStopReason
      /** The agent's process crashed or was killed, with nothing else to blame. */
      died?: true
      /** Kleron was meant to continue it by itself, and why it didn't. */
      notContinued?: AutoContinueRefusal
    }
  /** On a Continue message that Kleron sent, not the user. `attempt` counts those in a row. */
  | { type: 'auto-continue'; attempt: number }
  /** A chat-run card stuck in Verify: the digest and the three ways out. */
  | { type: 'verify-stuck'; event: VerifyChatEvent }
  /** Lightweight user reaction on a Familiar's message or job update. */
  | { type: 'squad-reaction'; reaction: 'up' | 'down'; at: number }
  /** Context for a user reply that answered an inline Familiar ask. */
  | {
      type: 'squad-ask-answer'
      askId: string
      action: 'do' | 'dismiss' | 'take-over'
      context: string
    }
  /** Deep-link pill on a Familiar reply pointing to its underlying job chat. */
  | {
      type: 'squad-job-link'
      jobId: string
      spaceId: string
      chatId: string
      title: string
    }
  | CompactionDividerPart
  | HandoffLinkPart
  | HandoffDividerPart

/**
 * A context compaction: inside the reply it interrupted, or on its own `role: 'system'` row when
 * no reply had started. The messages before it stay in the transcript: compaction never deletes.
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

/** What `chat:compact` answers. `error` says why it didn't start. */
export interface ChatCompactResult {
  ok: boolean
  checkpointId?: string
  error?: string
}

/** A link between a chat and the fresh chat it was continued in. */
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
