// familiar/policy/toolCall.ts — reading one tool call, whichever brand made
// it: the tool-name tables (shell, file-writing), its shell command or patched
// files, and the program a shell word names. The squad's hard lines, hand-backs
// and threads build on these. Electron-free.

/** Shell tools across brands: Claude/Codex `Bash`, Cursor, HTTP `bash`, Kiro `shell`. */
export const SHELL_TOOLS = new Set([
  'bash',
  'powershell',
  'shell',
  'exec_command',
  'local_shell',
  'run_terminal_cmd',
  'run_shell_command',
  'execute_bash'
])

/** File-writing tools; the path decides the class. */
export const WRITE_TOOLS = new Set([
  'write',
  'edit',
  'multiedit',
  'notebookedit',
  'write_file',
  'edit_file',
  'create_file',
  'delete_file',
  'delete',
  'str_replace',
  'strreplace',
  'search_replace',
  'fs_write'
])

/** Path fields the write tools use. */
export const PATH_FIELDS = ['file_path', 'path', 'notebook_path', 'target_file', 'filePath', 'file']

/** Programs that only read (`find`, `sed` and `sort` need their flags checked too). */
export const READ_PROGRAMS = new Set([
  'ls',
  'cat',
  'head',
  'tail',
  'wc',
  'grep',
  'egrep',
  'fgrep',
  'rg',
  'ag',
  'pwd',
  'echo',
  'printf',
  'which',
  'type',
  'file',
  'stat',
  'du',
  'df',
  'tree',
  'diff',
  'cmp',
  'uniq',
  'cut',
  'tr',
  'jq',
  'nl',
  'column',
  'basename',
  'dirname',
  'realpath',
  'readlink',
  'date',
  'true',
  'false',
  'test',
  '[',
  '[[',
  'sleep',
  'fi',
  'done',
  'esac'
])

/** Programs whose non-option arguments are paths they write, move or delete. */
export const FILE_WRITERS = new Set([
  'mkdir',
  'touch',
  'rm',
  'rmdir',
  'mv',
  'cp',
  'ln',
  'tee',
  'truncate',
  'unlink',
  'chmod'
])

/** Leading words that run the rest of the command as it is. */
const PASS_THROUGH = new Set([
  '{',
  '}',
  '!',
  'time',
  'command',
  'builtin',
  'exec',
  'nohup',
  'then',
  'else',
  'elif',
  'do',
  'if',
  'while',
  'until'
])

export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])

export const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/
const MCP_NAME = /^mcp__(.+?)__(.+)$/
const DETAIL_MAX = 200

/** A tool call's name, plus the MCP identity some brands report apart from it. */
export interface NamedCall {
  /** The tool name as the brand reported it (`Bash`, `mcp__kleron__kleron_wiki_read`). */
  tool: string
  /** MCP server identity, when the brand reports one apart from the name (Kiro, Claude's `mcp_server`). */
  mcp?: { server: string; tool: string }
}

/** The Kleron tool a call names (`kleron_task_blocked`), however its brand spells it; else null. */
export function kleronTool(call: NamedCall): string | null {
  const named = MCP_NAME.exec(call.tool)
  const mcp = call.mcp ?? (named ? { server: named[1], tool: named[2] } : undefined)
  if (mcp) return /^kleron$/i.test(mcp.server) ? mcp.tool : null
  return call.tool.startsWith('kleron_') ? call.tool : null
}

/** A shell tool's command: a string, or an argv (`["bash", "-lc", "…"]`). */
export function shellCommand(input: unknown): string | undefined {
  const raw = field(input, 'command') ?? field(input, 'cmd')
  if (typeof raw === 'string') return raw
  if (!Array.isArray(raw) || !raw.every((w) => typeof w === 'string') || !raw.length) {
    return undefined
  }
  const argv = raw as string[]
  if (argv.length === 3 && SHELLS.has(programName(argv[0])) && /^-\w*c$/.test(argv[1])) {
    return argv[2]
  }
  return argv.map(shellQuote).join(' ')
}

function shellQuote(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`
}

/** Paths a Codex `apply_patch` body adds, updates, deletes or moves to. */
export function patchFiles(input: unknown): string[] {
  const raw = field(input, 'command') ?? field(input, 'patch') ?? field(input, 'input') ?? input
  const text = Array.isArray(raw)
    ? raw.filter((w): w is string => typeof w === 'string').join('\n')
    : typeof raw === 'string'
      ? raw
      : ''
  const files: string[] = []
  for (const m of text.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)) {
    files.push(m[1].trim())
  }
  return files
}

/** Drop env assignments and wrappers that run the rest of the command unchanged. */
export function stripPrefixes(words: readonly string[]): string[] {
  const out = [...words]
  for (;;) {
    const w = out[0]
    if (w === undefined) return out
    if (ASSIGNMENT.test(w) || PASS_THROUGH.has(w)) out.shift()
    else if (w === 'env') {
      out.shift()
      while (out.length && (out[0].startsWith('-') || ASSIGNMENT.test(out[0]))) {
        if (out.shift() === '-u') out.shift()
      }
    } else if (w === 'nice') {
      out.shift()
      if (out[0] === '-n') out.splice(0, 2)
      else if (out[0]?.startsWith('-')) out.shift()
    } else if (w === 'timeout') {
      out.shift()
      while (out[0]?.startsWith('-')) out.shift()
      out.shift() // the duration
    } else return out
  }
}

export function programName(word: string): string {
  return word.replace(/^.*[/\\]/, '').replace(/\.(?:exe|cmd|bat|com)$/i, '')
}

/** `text` on one line, cut to a reason-sized length. */
export function clip(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > DETAIL_MAX ? `${flat.slice(0, DETAIL_MAX - 1)}…` : flat
}

function field(obj: unknown, key: string): unknown {
  return typeof obj === 'object' && obj !== null ? (obj as Record<string, unknown>)[key] : undefined
}
