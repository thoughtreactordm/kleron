// hookTrust.ts — trust Kleron's gate hook, and only it, on a Codex App Server.
//
// App Server skips a `-c`-injected hook until its hash is trusted, and the
// exec-only `--dangerously-bypass-hook-trust` has no effect there (codex-cli
// 0.179.0). Trust is set per spawn as an inline `-c hooks.state={…}`
// override, which merges with the user's own trusted hooks and writes no
// config file. A first server lists the hooks to read our hook's hash; the
// session's server starts with that hash trusted and is checked again before
// any turn. Every mismatch fails closed: a session that cannot prove its gate
// does not start.

import { lstat, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { shellHookScriptSource } from '../../services/delegate/shellGate'

/** Codex's key for the first `PreToolUse` hook in the session flags: Kleron injects only that one. */
export const CODEX_SESSION_HOOK_KEY = '/<session-flags>/config.toml:pre_tool_use:0:0'

const HASH = /^sha256:[0-9a-f]{64}$/

export interface CodexHookState {
  key: string
  hash: string
  trusted: boolean
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

/**
 * Kleron's hook in a `hooks/list` reply for one cwd. Null unless exactly one
 * session-flag hook is listed and it is ours: a `preToolUse` command hook,
 * enabled, with the expected command, matcher and key, and a well-formed hash.
 */
export function findKleronHook(
  reply: unknown,
  expected: { command: string; matcher: string }
): CodexHookState | null {
  const data = record(reply).data
  if (!Array.isArray(data) || data.length !== 1) return null
  const hooks = record(data[0]).hooks
  if (!Array.isArray(hooks)) return null
  const flagged = hooks.map(record).filter((hook) => hook.source === 'sessionFlags')
  if (flagged.length !== 1) return null
  const hook = flagged[0]
  if (
    hook.key !== CODEX_SESSION_HOOK_KEY ||
    hook.eventName !== 'preToolUse' ||
    hook.handlerType !== 'command' ||
    hook.command !== expected.command ||
    hook.matcher !== expected.matcher ||
    hook.enabled !== true ||
    hook.async === true ||
    typeof hook.currentHash !== 'string' ||
    !HASH.test(hook.currentHash)
  )
    return null
  return { key: hook.key, hash: hook.currentHash, trusted: hook.trustStatus === 'trusted' }
}

/** The `-c` override that trusts one hook for this spawn. Validated, so nothing else reaches the TOML. */
export function trustOverride(state: Pick<CodexHookState, 'key' | 'hash'>): string[] {
  if (state.key !== CODEX_SESSION_HOOK_KEY || !HASH.test(state.hash))
    throw new Error('Refusing to trust an unexpected Codex hook')
  return [
    '-c',
    `hooks.state={${JSON.stringify(state.key)}={trusted_hash=${JSON.stringify(state.hash)}}}`
  ]
}

/**
 * The relay script a trusted hook runs must be exactly Kleron's, in an
 * owner-only directory nobody else can swap it in. Codex hashes the hook's
 * definition, not the script, so this is what keeps the trust meaningful.
 */
export async function verifyGateScript(scriptPath: string): Promise<void> {
  const fail = (why: string): never => {
    throw new Error(`Kleron's Codex policy hook is not protected (${why}). Restart the chat.`)
  }
  const uid = process.getuid?.()
  for (const [path, dir] of [
    [dirname(scriptPath), true],
    [scriptPath, false]
  ] as const) {
    const stat = await lstat(path).catch(() => fail('missing'))
    if (stat.isSymbolicLink() || (dir ? !stat.isDirectory() : !stat.isFile())) fail('wrong type')
    // POSIX only: Windows reports no meaningful owner or mode bits.
    if (uid !== undefined && (stat.uid !== uid || (stat.mode & 0o022) !== 0)) fail('permissions')
  }
  const content = await readFile(scriptPath, 'utf-8').catch(() => fail('unreadable'))
  if (content !== shellHookScriptSource()) fail('modified')
}
