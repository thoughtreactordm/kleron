// CodexExecSession — multi-turn Codex chat over `codex exec` / `codex exec
// resume`. Turn 1 spawns `codex exec --json … -` and captures the thread id
// from `thread.started`; later turns spawn `codex exec resume <threadId> …`.
// The thread id is the resume anchor (Codex's `claudeSessionId` analogue).
// Session lifecycle, MCP bridge, and idle expiry live in PerTurnCliSession.
//
// Plan flow is emulated (prompt discipline + kleron_propose_plan), not
// CLI-enforced — the renderer prepends the plan prompt at send time.

import { PerTurnCliSession, type PerTurnSessionEntry } from '../perTurnCliSession'

export class CodexExecSession extends PerTurnCliSession {
  protected readonly logTag = 'CodexExecSession'
  // Codex's brand id predates the rename; it is persisted in settings and the
  // chat DB, so it stays `'openai'`.
  protected readonly brand = 'openai'
  protected readonly defaultLabel = 'Codex'
  protected readonly command = process.platform === 'win32' ? 'codex.cmd' : 'codex'
  protected readonly promptViaStdin = true
  protected readonly resumeIdProbe = '"thread_id"'

  /** Options precede the positional SESSION_ID / `-`. */
  protected buildTurnArgs(entry: PerTurnSessionEntry): string[] {
    const args = ['exec']
    if (entry.resumeId) args.push('resume')
    args.push('--json', '--dangerously-bypass-approvals-and-sandbox')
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
