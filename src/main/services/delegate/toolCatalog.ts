// Read-only unless the call passes `needs: ['write']`, which confines `write_file` and `edit_file`
// to `resolveInCwd`. `bash` is off by default, and even when on each command must clear the
// deny-by-default `./commandPolicy`. Other mutating tools stay out until listed in
// `DELEGATE_WRITE_TOOLS`.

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
 * The tool catalog advertised to a KRA delegate: read tools, confined write tools when the call
 * asked for them, `bash` when explicitly allowed, and wiki read/search.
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
 * Guards a model-requested tool name before it reaches the core dispatcher. Returns a refusal when
 * the delegate may not call it (a small model can name `bash` from its priors though it was never
 * advertised), or null when the call is allowed through.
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
 * The core tool a tool-less delegate's marker directive runs as, or null for verbs delegates don't
 * get (the interaction and PM verbs route to chat-only `kleron_*` tools). The result still passes
 * through `refuseDelegateTool`, so `bash` stays behind its setting here too.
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
 * Default headless permissions decline writes, so a writable call pre-approves them.
 * `--allowedTools` is additive, so withholding needs `--disallowedTools` (denying only `Bash`
 * leaves `PowerShell`) and commands go through the PreToolUse hook (`./shellGate`), whose deny
 * beats any allow.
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
 * `workspace-write` with `approval_policy="never"` keeps writes in `-C <cwd>`; `/tmp` and `$TMPDIR`
 * are writable by default, so both are excluded. Codex reads files through the shell, so
 * `allowBash: false` leaves only the preloaded context. Never reuse the chat adapter's bypass flag.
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
 * Never reuse the chat adapter's `--force`: it runs every command. The prompt is on stdin, since
 * 200 KB exceeds Linux's 128 KB argument limit; output streams to feed the idle timer. `--sandbox
 * enabled` confines shell writes; `cursorDelegateConfig` is what withholds the shell.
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
 * The user's own config can't gate the shell, since its allowlist still applies in `-p` mode.
 * `allowBash: false` denies every Shell rule outright. A call without `needs: ['write']` denies
 * the Write rule. Auth is not stored here, so a fresh dir stays logged in.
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
