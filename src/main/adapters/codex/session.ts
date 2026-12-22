// CodexExecSession — multi-turn Codex chat over `codex exec` / `codex exec
// resume`. Turn 1 spawns `codex exec --json … -` and captures the thread id
// from `thread.started`; later turns spawn `codex exec resume <threadId> …`.
// The thread id is the resume anchor (Codex's `claudeSessionId` analogue).
// Session lifecycle, MCP bridge, and idle expiry live in PerTurnCliSession.
//
// Plan flow is emulated (prompt discipline + kleron_propose_plan), not
// CLI-enforced — the renderer prepends the plan prompt at send time.

import path from 'path'
import { squadWorktreeOf } from '../../familiar/squad/squadHooks'
import {
  restoreGitConfig,
  snapshotGitConfig,
  type GitConfigSnapshot
} from '../../git/gitConfigGuard'
import { gitDirsOf, type GitDirs } from '../../git/gitDirs'
import { settingsService } from '../../services/SettingsService'
import { broadcast } from '../../services/windowBroadcast'
import { NOTIFICATIONS_IPC, type NotificationToast } from '../../../shared/notifications'
import { PerTurnCliSession, type PerTurnSessionEntry } from '../perTurnCliSession'

/**
 * How a chat turn's Codex is sandboxed. Sandboxed, the `-c` config keys work
 * on `codex exec resume` too, which has no `--sandbox` flag (codex-cli 0.168:
 * both validate `sandbox_mode`). `siblings` are the workspace's other folders:
 * writable, but their `.git` stays read-only, so a turn can't commit there.
 */
export function codexChatSandboxArgs(
  sandboxed: boolean,
  cwd?: string,
  siblings: readonly string[] = []
): string[] {
  if (!sandboxed) return ['--dangerously-bypass-approvals-and-sandbox']
  const args = ['-c', 'sandbox_mode="workspace-write"', '-c', 'approval_policy="never"']
  const roots = [...codexGitWritableRoots(cwd), ...siblings]
  // A JSON array of strings is also a valid TOML array, which `-c` parses.
  if (roots.length)
    args.push('-c', `sandbox_workspace_write.writable_roots=${JSON.stringify(roots)}`)
  return args
}

/**
 * The git dirs a sandboxed Codex must write for `git add` / `git commit` to
 * work in `cwd`. Codex keeps `.git` read-only even inside a writable root, and
 * in a linked worktree it also keeps the worktree's own git dir read-only, so
 * a worktree needs both its git dir and the shared one (verified on codex-cli
 * 0.168, WS11-10). This also makes `.git/hooks` and `.git/config` writable.
 *
 * A squad worktree gets none: its git dir holds the Familiar's pre-push hook,
 * which a sandboxed run must not be able to rewrite. Its commits fail as
 * before. Outside a checkout there is nothing to add.
 */
export function codexGitWritableRoots(cwd: string | undefined): string[] {
  const dirs = codexWritableGitDirs(cwd)
  if (!dirs) return []
  return dirs.gitDir === dirs.commonDir ? [dirs.commonDir] : [dirs.commonDir, dirs.gitDir]
}

/** The checkout whose git dirs a sandboxed Codex may write, or null (see above). */
function codexWritableGitDirs(cwd: string | undefined): GitDirs | null {
  const dirs = gitDirsOf(cwd)
  return dirs && !squadWorktreeOf(cwd) ? dirs : null
}

export interface CodexSessionEntry extends PerTurnSessionEntry {
  /** Whether the turn in flight runs sandboxed: read once per turn, before its spawn. */
  sandboxed?: boolean
  /**
   * The git command keys and hooks before a sandboxed turn that may write the
   * repo's git dirs, put back after it (spec-agent-sandboxing S9).
   */
  gitGuard?: { dirs: GitDirs; snapshot: GitConfigSnapshot }
}

export class CodexExecSession extends PerTurnCliSession<CodexSessionEntry> {
  protected readonly logTag: string = 'CodexExecSession'
  // Codex's brand id predates the rename; it is persisted in settings and the
  // chat DB, so it stays `'openai'`.
  protected readonly brand = 'openai'
  protected readonly defaultLabel = 'Codex'
  // Bare name: resolveSpawnTarget walks PATHEXT, so npm's `codex.cmd` and a
  // standalone `codex.exe` both resolve.
  protected readonly command = 'codex'
  protected readonly promptViaStdin = true

  /** Options precede the positional SESSION_ID / `-`. */
  protected buildTurnArgs(entry: CodexSessionEntry): string[] {
    const args = ['exec']
    if (entry.resumeId) args.push('resume')
    args.push(
      '--json',
      ...codexChatSandboxArgs(entry.sandboxed === true, entry.cwd, this.siblingDirs(entry))
    )
    if (entry.model) args.push('-m', entry.model)
    if (entry.effort) args.push('-c', `model_reasoning_effort="${entry.effort}"`)
    args.push(...entry.mcpArgs, ...entry.gateArgs)
    if (entry.resumeId) args.push(entry.resumeId)
    args.push('-') // read the prompt from stdin
    return args
  }

  protected resumeIdFrom(obj: Record<string, unknown>): string | undefined {
    return obj.type === 'thread.started' && typeof obj.thread_id === 'string'
      ? obj.thread_id
      : undefined
  }

  /** Whether the next turn runs sandboxed. Exec follows the setting alone; App Server also reads the mode. */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the App Server override reads the entry
  protected wantsSandbox(_entry: CodexSessionEntry): boolean {
    return settingsService.get('chat.codexSandbox') === true
  }

  /** Snapshot the git command keys and hooks a sandboxed turn could plant. */
  protected async beforeSpawn(entry: CodexSessionEntry): Promise<void> {
    entry.sandboxed = this.wantsSandbox(entry)
    entry.gitGuard = undefined
    const dirs = entry.sandboxed ? codexWritableGitDirs(entry.cwd) : null
    if (!dirs) return
    try {
      entry.gitGuard = { dirs, snapshot: await snapshotGitConfig(dirs) }
    } catch (err) {
      this.slog('git-guard-snapshot-failed', entry.conversationId, { error: String(err) })
      this.toast({
        title: "Couldn't guard this Codex turn's git settings",
        description: `Kleron couldn't read the repo's git settings before the sandboxed turn, so it can't undo changes to .git/config or .git/hooks. Look them over after the turn. (${String(err)})`
      })
    }
  }

  /** Put back any command key or hook the turn changed, and say what. */
  protected async afterTurn(entry: CodexSessionEntry): Promise<void> {
    const guard = entry.gitGuard
    entry.gitGuard = undefined
    if (!guard) return
    const root = path.dirname(guard.dirs.commonDir)
    const label = (file: string): string => path.relative(root, file) || file
    let restored: string[]
    try {
      restored = await restoreGitConfig(guard.snapshot, label)
    } catch (err) {
      this.slog('git-guard-restore-failed', entry.conversationId, { error: String(err) })
      this.toast({
        title: "Couldn't check git settings after a Codex turn",
        description: `Look over .git/config and .git/hooks for anything you didn't add before you run git. (${String(err)})`
      })
      return
    }
    if (!restored.length) return
    this.slog('git-guard-restored', entry.conversationId, { restored })
    this.toast({
      title: 'Kleron undid git changes from a sandboxed Codex turn',
      description: `These could run commands outside Codex's sandbox: ${restored.join('; ')}. If you want one of them, set it yourself.`
    })
  }

  /**
   * In-app, not in the chat: the turn's bubble has already closed by the time
   * its process exits, and the chat drops parts that arrive after that.
   */
  private toast(toast: Omit<NotificationToast, 'color' | 'icon'>): void {
    broadcast(NOTIFICATIONS_IPC.toast, {
      ...toast,
      color: 'warning',
      icon: 'i-tabler-shield-exclamation'
    })
  }
}

export const codexExecSession = new CodexExecSession()
