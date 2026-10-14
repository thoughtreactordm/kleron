// ---------------------------------------------------------------------------
// Executors — RemoteExecContract (LM-16 spike findings)
// ---------------------------------------------------------------------------
// Brand-specific async dispatch→poll→apply recipes that feed ClaudeCloudExecutor
// (LM-17) and CodexCloudExecutor (LM-18). Do NOT cross-copy flags between brands.
// Source of truth for the research: wiki `executors-remote-cli`.
// ---------------------------------------------------------------------------

import type { ExecStatusKind } from './executor'

/** Which remote/async runtime a brand's "cloud" executor actually talks to. */
export type RemoteExecKind =
  /** Local supervisor background session (`claude --bg` + agent view). */
  | 'claude-local-bg'
  /** Claude Code on the web (`claude --cloud` / `--teleport`) — TTY-gated today. */
  | 'claude-web'
  /** Codex Cloud sandbox (`codex cloud exec|list|status|apply|diff`). */
  | 'codex-cloud'

/** How Ouro should surface `awaiting-remote` while polling. */
export type RemotePollStrategy =
  /** Poll a JSON list endpoint until terminal state. */
  | 'list-json'
  /** Poll a single-id status command. */
  | 'status-cmd'
  /** Interactive / TTY-only — not automatable without a PTY wrapper. */
  | 'tty-only'

/**
 * Per-brand recipe describing how an async Executor maps onto real CLI verbs.
 * Implementations live in main; this type is the shared contract note from LM-16.
 */
export interface RemoteExecContract {
  brand: 'claude' | 'codex'
  kind: RemoteExecKind
  /** CLI versions verified during the spike (informational). */
  verifiedCliVersion: string
  /** Whether a live dispatch→poll round-trip was proven in this repo. */
  liveSmokeProven: boolean
  pollStrategy: RemotePollStrategy
  /**
   * Map vendor state strings onto {@link ExecStatusKind}.
   * Unknown states should be treated as `running` / `pending`.
   */
  statusMap: Record<string, ExecStatusKind>
  /** Shell-shaped recipes — argv templates, not cross-brand copies. */
  commands: {
    /** Dispatch; must return promptly with a handle id. */
    dispatch: string
    /** Poll status for a handle (or list filter). */
    poll: string
    /** Cancel / stop when supported. */
    cancel?: string
    /**
     * Pull result into the local tree.
     * Claude local-bg: merge/cherry-pick the session worktree (not `claude logs`).
     * Codex: `codex cloud apply <task-id>`.
     */
    apply?: string
  }
  /**
   * Quota / rate-limit notes (informational). Numbers drift — re-check vendor docs.
   * Claude Max verified on this machine; Codex Plus/Pro from published docs.
   */
  quotaNotes: string
  /** Hard constraints Ouro must respect. */
  constraints: string[]
}

/**
 * Spike-locked contracts (2026-07-23). Update when re-verifying CLI flags —
 * never invent flags by copying from the other brand.
 */
export const REMOTE_EXEC_CONTRACTS: readonly RemoteExecContract[] = [
  {
    brand: 'claude',
    kind: 'claude-local-bg',
    verifiedCliVersion: '2.1.217',
    liveSmokeProven: true,
    pollStrategy: 'list-json',
    statusMap: {
      working: 'running',
      busy: 'running',
      blocked: 'running', // awaiting human — runtime should pause / checkpoint
      done: 'done',
      failed: 'failed',
      stopped: 'cancelled',
      idle: 'done'
    },
    commands: {
      dispatch: 'claude --bg "<prompt>"',
      poll: 'claude agents --json [--all] [--cwd <path>]',
      cancel: 'claude stop <short-id>',
      apply: 'merge session worktree under .claude/worktrees/ (not claude logs)'
    },
    quotaNotes:
      'Each background session burns local Claude Code subscription quota independently (Max verified). Not Anthropic cloud VM quota.',
    constraints: [
      'Cannot combine --bg with -p/--print',
      'Prompt is positional, not -p',
      'claude logs <id> returns ANSI TTY dump — not a clean result payload',
      'Completed rows + logs auto-clean ~5 minutes after exit — poll promptly',
      'Edits isolate into .claude/worktrees/ inside git repos'
    ]
  },
  {
    brand: 'claude',
    kind: 'claude-web',
    verifiedCliVersion: '2.1.217',
    liveSmokeProven: false,
    pollStrategy: 'tty-only',
    statusMap: {},
    commands: {
      dispatch: 'claude --cloud "<prompt>"  # hidden from --help; requires TTY',
      poll: 'claude.ai session UI / CLAUDE_CODE_REMOTE_SESSION_ID (no scriptable list yet)',
      apply: 'claude --teleport [<session>]  # pull cloud session into local terminal'
    },
    quotaNotes:
      'Claude Code on the web / Max plan. ultrareview and ultraplan are separate cloud-scoped verbs (review/plan), not general Task exec.',
    constraints: [
      '--cloud requires an interactive TTY (rejects piped/non-interactive)',
      '--remote is a deprecated alias for --cloud',
      'ultrareview is review-only; ultraplan is plan-only',
      'Remote Control (--remote-control) steers a local session from phone/web — not a remote sandbox'
    ]
  },
  {
    brand: 'codex',
    kind: 'codex-cloud',
    verifiedCliVersion: '0.144.0',
    liveSmokeProven: false,
    pollStrategy: 'list-json',
    statusMap: {
      // Vendor enums from Codex CLI cloud-tasks (`PENDING|READY|APPLIED|ERROR`).
      pending: 'pending',
      ready: 'done',
      applied: 'done',
      error: 'failed'
    },
    commands: {
      dispatch: 'codex cloud exec --env <ENV_ID> "<prompt>"',
      poll: 'codex cloud list --json [--env <ENV_ID>] [--limit N]  OR  codex cloud status <TASK_ID>',
      apply: 'codex cloud apply <TASK_ID> [--attempt N]',
      cancel: undefined
    },
    quotaNotes:
      'ChatGPT plan cloud-task window (~5h). Published ballpark: Plus ~10–60 cloud tasks / 5h; Pro ~5× (or 20× on higher Pro). Re-check openai.com / ChatGPT plan docs — numbers drift.',
    constraints: [
      'exec REQUIRES --env <ENV_ID> (discover via interactive `codex cloud` picker or Settings ouro.codexCloudEnvId)',
      'Optional --attempts N for best-of-N',
      'diff via `codex cloud diff <TASK_ID>`; apply runs git-apply locally',
      'No cancel verb — Ouro cancel stops local polling only',
      'Quota exhaustion must fail immediately (guard notify), never hang/retry',
      'No ENV_ID configured on spike machine — live smoke deferred'
    ]
  }
] as const

/** Convenience lookup — prefer kind when a brand has multiple contracts. */
export function remoteExecContract(
  brand: 'claude' | 'codex',
  kind?: RemoteExecKind
): RemoteExecContract | undefined {
  if (kind) return REMOTE_EXEC_CONTRACTS.find((c) => c.brand === brand && c.kind === kind)
  return REMOTE_EXEC_CONTRACTS.find((c) => c.brand === brand)
}
