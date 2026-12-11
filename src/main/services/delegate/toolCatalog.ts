// delegate/toolCatalog.ts — the delegate's tool catalog, kept pure (WS14-10).
//
// Split out of `./index` (which is electron-bound) so the catalog policy — which
// core tools a delegate may call, and which are refused — is unit-testable
// (vitest has no electron stub, see [[vitest-no-electron-stub]]). `./index` owns
// the wiring: it reads the settings gate and executes the wiki tools against
// `wikiService`.
//
// Policy (spec-artifacts §10, WS23-13): a delegate is read-only unless the call
// passes `needs: ['write']`. Read tools (and wiki read/search) are always
// available. `write_file`/`edit_file` are granted only for that call, and even
// then confined by `resolveInCwd`, so the blast radius is the project. `bash`
// stays behind its own off-by-default setting, because a shell escapes that
// confinement. Any OTHER mutating core tool added later still stays out until
// it is listed in `DELEGATE_WRITE_TOOLS` on purpose.
//
// Turning that setting on does NOT grant a general shell: the command must also
// clear `./commandPolicy`, which is deny-by-default. This module decides whether
// the *tool* is available; that one decides whether the *command* is.

import { CORE_TOOLS } from '../../adapters/http-agentic/tools/coreTools'
import { MARKER_VERB_TO_TOOL } from '../../adapters/http-agentic/tools/markerVerbTools'
import type { ToolDefinition } from '../../adapters/http-agentic/request'
import type { MarkerVerb } from '../../../shared/adapters/markerGrammar'
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST, governedShellSummary } from './commandPolicy'

/** Delegate-private wiki tool names (read-only; not the kleron MCP registry). */
export const WIKI_READ = 'wiki_read'
export const WIKI_SEARCH = 'wiki_search'

/** The gated core tool: a shell breaks project-root confinement, so it is opt-in. */
export const BASH_TOOL = 'bash'

/**
 * Mutating core tools a delegate may use when the call passes `needs: ['write']`.
 * Both resolve their path through `resolveInCwd`, so they cannot touch anything
 * outside the project root. Without that hint they are withheld and refused.
 */
export const DELEGATE_WRITE_TOOLS: ReadonlySet<string> = new Set(['write_file', 'edit_file'])

/** The refusal a delegate sees when it calls `bash` with the setting off. */
export const BASH_REFUSAL =
  "Tool 'bash' is disabled for delegates. Enable Settings → Delegation → " +
  '"Allow Shell Commands" to let delegates run allowlisted commands.'

/** The refusal a read-only delegate sees when it calls `write_file` or `edit_file`. */
export function writeToolRefusal(name: string): string {
  return (
    `Tool '${name}' is refused: this delegate is read-only. ` +
    "The caller must pass needs: ['write'] to author files."
  )
}

/**
 * The delegate-facing `bash` description. The setting grants a *governed* shell,
 * not a general one, so the advertised contract names the allowlist up front.
 */
function delegateBashDescription(allowlist: readonly string[]): string {
  return (
    'Run ONE allowlisted verification command in the project directory and return its ' +
    'combined stdout/stderr and exit code. ' +
    governedShellSummary(allowlist)
  )
}

/** Whether the delegate's catalog includes a given core tool. */
function isDelegateTool(
  name: string,
  mutating: boolean,
  allowBash: boolean,
  writable: boolean
): boolean {
  if (name === BASH_TOOL) return allowBash
  if (DELEGATE_WRITE_TOOLS.has(name)) return writable
  return !mutating
}

/**
 * The tool catalog advertised to a KRA delegate: the read tools (read_file,
 * list_dir, grep), the confined write tools when the call asked for them,
 * `bash` when explicitly allowed, plus wiki read/search.
 */
export function buildDelegateTools(
  allowBash: boolean,
  allowlist: readonly string[] = DEFAULT_DELEGATE_COMMAND_ALLOWLIST,
  writable = false
): ToolDefinition[] {
  const tools: ToolDefinition[] = CORE_TOOLS.filter((t) =>
    isDelegateTool(t.name, t.mutating, allowBash, writable)
  ).map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      // The shared core description promises a general shell; for a delegate the
      // command still has to clear `./commandPolicy`, so advertise the real
      // contract rather than letting the model discover it through refusals.
      description: t.name === BASH_TOOL ? delegateBashDescription(allowlist) : t.description,
      parameters: t.parameters
    }
  }))
  tools.push(
    {
      type: 'function',
      function: {
        name: WIKI_READ,
        description:
          'Read a single wiki document from the `.kleron/wiki/` vault by its vault-relative ' +
          'name (without the `.md` extension). Returns null when not found.',
        parameters: {
          type: 'object',
          properties: { name: { type: 'string', description: 'Vault-relative document name' } },
          required: ['name']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: WIKI_SEARCH,
        description:
          'Search wiki documents and board cards by title and content. Returns scored results.',
        parameters: {
          type: 'object',
          properties: { query: { type: 'string', description: 'Search query' } },
          required: ['query']
        }
      }
    }
  )
  return tools
}

/**
 * Guard a model-requested tool name before it reaches the core dispatcher.
 * Returns a refusal message when the delegate may not call it (a small model can
 * still name `bash` from its priors even though it was never advertised), or null
 * when the call is allowed through.
 */
export function refuseDelegateTool(
  name: string,
  allowBash: boolean,
  writable = false
): string | null {
  if (name === BASH_TOOL && !allowBash) return BASH_REFUSAL
  if (DELEGATE_WRITE_TOOLS.has(name) && !writable) return writeToolRefusal(name)
  const core = CORE_TOOLS.find((t) => t.name === name)
  if (core && !isDelegateTool(core.name, core.mutating, allowBash, writable)) {
    return `Tool '${name}' is not available to delegates.`
  }
  return null
}

/**
 * The core tool a tool-less delegate's marker directive runs as, or null for a
 * verb delegates don't get (the interaction/PM verbs route to `kleron_*` tools,
 * which are chat-only). The result still passes through `refuseDelegateTool`,
 * so `bash` stays behind its setting on this path too.
 */
export function delegateMarkerTool(verb: MarkerVerb): string | null {
  const name = MARKER_VERB_TO_TOOL[verb]
  return CORE_TOOLS.some((t) => t.name === name) ? name : null
}

/** Claude CLI tool names a delegate may always use (the KRA read catalog, CLI-side). */
const CLAUDE_READ_TOOLS = ['Read', 'Glob', 'Grep']
/** Claude CLI file tools, granted only when the call passes `needs: ['write']`. */
const CLAUDE_WRITE_TOOLS = ['Write', 'Edit']
/**
 * The Claude CLI's shell tools: `Bash` everywhere, plus `PowerShell` on
 * Windows. Both follow the shell setting, and both are gated by the hook.
 */
const SHELL_TOOLS_CLI = ['Bash', 'PowerShell']

/**
 * Permission flags for the Claude one-shot runner — the same policy the KRA
 * catalog advertises, expressed in CLI tool names.
 *
 * `--allowedTools` pre-approves the writes when the call passed
 * `needs: ['write']` (the CLI's default headless permissions decline them, so
 * without it a writable delegate cannot write). It is additive, NOT exclusive —
 * smoke-tested: a one-shot with `Bash` absent from the allowlist still ran
 * `echo hi`, because the user's own settings allowlist still applies. So
 * withholding the shell, and withholding writes, needs the deny side:
 * `--disallowedTools` removes the tools outright. Denying only `Bash` left
 * Windows' `PowerShell` tool usable with the setting off; denying only `Write`
 * would leave `Edit`.
 *
 * That same additivity is why the command policy is NOT expressed as scoped
 * `Bash(npm run lint:*)` patterns here: they would not subtract anything the
 * user's own Claude settings already permit. With `allowBash` on, `Bash` is
 * pre-approved and each command is instead gated by the `PreToolUse` hook from
 * `CLAUDE_ADAPTER.shellGate` (see `./shellGate`), whose deny beats any allow.
 */
export function claudeDelegatePermissionArgs(
  allowBash: boolean,
  writable = false,
  extraAllowedTools: readonly string[] = []
): string[] {
  const allowed = [
    ...CLAUDE_READ_TOOLS,
    ...(writable ? CLAUDE_WRITE_TOOLS : []),
    ...(allowBash ? SHELL_TOOLS_CLI : []),
    ...extraAllowedTools
  ]
  const denied = [...(writable ? [] : CLAUDE_WRITE_TOOLS), ...(allowBash ? [] : SHELL_TOOLS_CLI)]
  const args = ['--allowedTools', allowed.join(',')]
  if (denied.length > 0) args.push('--disallowedTools', denied.join(','))
  return args
}

/**
 * `codex exec` args for a delegate one-shot (codex-cli 0.153, smoke-tested).
 * The chat adapter's `--dangerously-bypass-approvals-and-sandbox` is NOT reused:
 *
 * - `--sandbox workspace-write` + `approval_policy="never"` confine writes to
 *   `-C <cwd>`: an out-of-root `apply_patch` is rejected, and a shell write
 *   hits a read-only filesystem. workspace-write also makes `/tmp` and
 *   `$TMPDIR` writable by default, so both are excluded (a delegate wrote
 *   `/tmp/elsewhere` in testing until they were).
 * - `allowBash: false` → `--disable shell_tool --disable unified_exec` removes
 *   the shell tools, leaving `apply_patch`. Codex reads files through the
 *   shell, so a shell-less delegate sees only its preloaded context.
 * - Web search and image generation are off; the delegate catalog has neither.
 * - `--ephemeral` keeps one-shots out of the user's Codex session history.
 * - The prompt (preload included) comes in on stdin (`-`).
 * - `toolless`, or a call that did not pass `needs: ['write']`, swaps the
 *   sandbox for `read-only`, so `apply_patch` is refused too.
 */
export function codexDelegateArgs(
  model: string,
  allowBash: boolean,
  cwd?: string,
  hookArgs: readonly string[] = [],
  toolless = false,
  writable = false,
  mcpArgs: readonly string[] = []
): string[] {
  const args = [
    'exec',
    '--json',
    '--ephemeral',
    '--skip-git-repo-check',
    '--sandbox',
    toolless || !writable ? 'read-only' : 'workspace-write',
    '-c',
    'approval_policy="never"',
    '-c',
    'sandbox_workspace_write.exclude_slash_tmp=true',
    '-c',
    'sandbox_workspace_write.exclude_tmpdir_env_var=true',
    '-c',
    'web_search="disabled"',
    '--disable',
    'image_generation',
    '-m',
    model
  ]
  if (!allowBash) args.push('--disable', 'shell_tool', '--disable', 'unified_exec')
  // The shell-gate hook (`adapter.shellGate`) and optional companion MCP config, before `-C` / `-`.
  args.push(...hookArgs, ...mcpArgs)
  if (cwd) args.push('-C', cwd)
  args.push('-')
  return args
}

/**
 * `agent` (Cursor CLI) args for a delegate one-shot (2026.09, smoke-tested).
 * The chat adapter's `--force` (run every command) is NOT reused. Without it,
 * `-p` still auto-applies file edits, and the CLI itself rejects writes outside
 * `--workspace`. `--sandbox enabled` also confines shell commands' writes when
 * the shell is allowed. The prompt comes in on stdin: a 200 KB preload would
 * exceed Linux's 128 KB single-argument limit as argv. Output streams
 * (`stream-json` + `--stream-partial-output`) so the runner's idle timer sees
 * a working run; the closing result event carries the `json` mode fields.
 *
 * Cursor has no flag to withhold the shell. That lives in `cli-config.json`
 * (see `cursorDelegateConfig`), which the runner writes to a Kleron-owned
 * `CURSOR_CONFIG_DIR`.
 */
export function cursorDelegateArgs(model: string, cwd?: string): string[] {
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--stream-partial-output',
    '--trust',
    '--sandbox',
    'enabled',
    '--model',
    model
  ]
  if (cwd) args.push('--workspace', cwd)
  return args
}

/**
 * The Cursor CLI config a delegate runs under. The user's own config can't be
 * trusted to gate the shell: its allowlist (e.g. `Shell(ls)`) still applies in
 * `-p` mode. So `allowBash: false` denies `Shell(*)` outright
 * ("Command blocked by permissions configuration" in testing), and
 * `allowBash: true` allows it under the sandbox. A call that did not pass
 * `needs: ['write']` denies `Write(**)`, which covers creates, edits and
 * deletes. Auth is not stored here, so a fresh dir stays logged in.
 */
export function cursorDelegateConfig(
  allowBash: boolean,
  writable = false
): Record<string, unknown> {
  return {
    version: 1,
    permissions: {
      allow: allowBash ? ['Shell(*)'] : [],
      deny: [...(allowBash ? [] : ['Shell(*)']), ...(writable ? [] : ['Write(**)'])]
    },
    approvalMode: 'allowlist'
  }
}
