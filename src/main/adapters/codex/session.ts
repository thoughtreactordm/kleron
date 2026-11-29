// CodexExecSession — multi-turn Codex chat over `codex exec` / `codex exec
// resume`. Turn 1 spawns `codex exec --json … -` and captures the thread id
// from `thread.started`; later turns spawn `codex exec resume <threadId> …`.
// The thread id is the resume anchor (Codex's `claudeSessionId` analogue).
// Session lifecycle, MCP bridge, and idle expiry live in PerTurnCliSession.
//
// Plan flow is emulated (prompt discipline + kleron_propose_plan), not
// CLI-enforced — the renderer prepends the plan prompt at send time.

import { squadWorktreeOf } from '../../familiar/squad/squadHooks'
import { gitDirsOf } from '../../git/gitDirs'
import { settingsService } from '../../services/SettingsService'
import { PerTurnCliSession, type PerTurnSessionEntry } from '../perTurnCliSession'

/**
 * How a chat turn's Codex is sandboxed. Sandboxed, the `-c` config keys work
 * on `codex exec resume` too, which has no `--sandbox` flag (codex-cli 0.168:
 * both validate `sandbox_mode`).
 */
export function codexChatSandboxArgs(sandboxed: boolean, cwd?: string): string[] {
  if (!sandboxed) return ['--dangerously-bypass-approvals-and-sandbox']
  const args = ['-c', 'sandbox_mode="workspace-write"', '-c', 'approval_policy="never"']
  const roots = codexGitWritableRoots(cwd)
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
  const dirs = gitDirsOf(cwd)
  if (!dirs || squadWorktreeOf(cwd)) return []
  return dirs.gitDir === dirs.commonDir ? [dirs.commonDir] : [dirs.commonDir, dirs.gitDir]
}

export class CodexExecSession extends PerTurnCliSession {
  protected readonly logTag = 'CodexExecSession'
  // Codex's brand id predates the rename; it is persisted in settings and the
  // chat DB, so it stays `'openai'`.
  protected readonly brand = 'openai'
  protected readonly defaultLabel = 'Codex'
  // Bare name: resolveSpawnTarget walks PATHEXT, so npm's `codex.cmd` and a
  // standalone `codex.exe` both resolve.
  protected readonly command = 'codex'
  protected readonly promptViaStdin = true
  protected readonly resumeIdProbe = '"thread_id"'

  /** Options precede the positional SESSION_ID / `-`. */
  protected buildTurnArgs(entry: PerTurnSessionEntry): string[] {
    const args = ['exec']
    if (entry.resumeId) args.push('resume')
    args.push(
      '--json',
      ...codexChatSandboxArgs(settingsService.get('chat.codexSandbox') === true, entry.cwd)
    )
    if (entry.model) args.push('-m', entry.model)
    if (entry.effort) args.push('-c', `model_reasoning_effort="${entry.effort}"`)
    args.push(...entry.mcpArgs, ...entry.gateArgs)
    if (entry.resumeId) args.push(entry.resumeId)
    args.push('-') // read the prompt from stdin
    return args
  }

  protected resumeIdFrom(obj: Record<string, unknown>): string | undefined {
    return typeof obj.thread_id === 'string' ? obj.thread_id : undefined
  }
}

export const codexExecSession = new CodexExecSession()
