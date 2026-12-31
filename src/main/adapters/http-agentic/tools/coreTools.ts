// Core agentic tools (read_file, write_file, edit_file, list_dir, bash), cwd-scoped; mutating or
// executing ones are permission-gated through the KleronMcpInteractionBroker. Executors are pure:
// they return result text, and a throw becomes an error result the model sees.

import { promises as fs } from 'fs'
import { spawn } from '../../../platform/process'
import { killProcessGroup } from '../../../platform/processTree'
import { join, relative, resolve, sep } from 'path'
import { StringDecoder } from 'string_decoder'
import {
  isReadableWithinRoot,
  isRealPathWithinRoot,
  isWithinProjectRoot
} from '../../../util/pathConfinement'
import { recordAgentOom, wrapAgentSpawn } from '../../../platform/agentContainment'
import { formatMemoryLimit } from '../../../../shared/agentMemory'
import { isWindows } from '../../../../shared/platform'
import { applyEdit, overwriteRefusal } from './fileEdits'

export type { ToolResult, ToolResultImage } from '../../../kleron-tools/toolResult'

/** Resolved context the session threads into every tool execution. */
export interface ToolExecContext {
  /** Project root every path is resolved against and, with `extraRoots`, confined to. */
  cwd: string
  /** The workspace's other folders, reachable by absolute path. */
  extraRoots?: readonly string[]
  /** Aborted when the turn is interrupted — kills in-flight bash. */
  signal: AbortSignal
  /** Extra env merged over `process.env` for `bash` (e.g. the delegate's npx guard). */
  env?: Record<string, string>
}

export interface CoreTool {
  name: string
  description: string
  /** JSON Schema for the tool's arguments object (OpenAI `function.parameters`). */
  parameters: Record<string, unknown>
  /** Mutates the workspace or executes commands → routed through a permission gate. */
  mutating: boolean
  /** Rich-UI surface for the invocation event; omit for a plain tool-use chip. */
  surface?: 'file-edit' | 'shell-cmd'
  /**
   * Throws when the call can't go through, without changing anything. `execute` applies the same
   * rules; a chat asks first, so the user never gets a permission card for a call that must fail.
   */
  check?(input: Record<string, unknown>, ctx: ToolExecContext): Promise<void>
  execute(input: Record<string, unknown>, ctx: ToolExecContext): Promise<string>
}

/** Largest file body / command output we read back into the model's context. */
const MAX_READ_BYTES = 100_000
const MAX_OUTPUT_BYTES = 30_000
/** Hard ceiling on a bash command's wall-clock time. */
const DEFAULT_BASH_TIMEOUT_MS = 120_000
const BASH_KILL_GRACE_MS = 2_000
/** After `exit`, how long to wait for the pipes to drain before reporting it. */
const BASH_CLOSE_AFTER_EXIT_MS = 100

function truncate(text: string, max: number, total = text.length): string {
  if (total <= max) return text
  return `${text.slice(0, max)}\n…(truncated; ${total} chars total)`
}

function requireString(input: Record<string, unknown>, key: string): string {
  const value = input[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`'${key}' is required and must be a non-empty string`)
  }
  return value
}

/**
 * Confines a model-supplied path to the session's roots after resolving it against cwd. Writes
 * must stay inside once symlinks and junctions resolve; reads pass either check, so a worktree's
 * junctioned node_modules and a macOS /private/var alias stay readable.
 */
function resolveInRoots(
  { cwd, extraRoots = [] }: Pick<ToolExecContext, 'cwd' | 'extraRoots'>,
  rawPath: string,
  access: 'read' | 'write' = 'read'
): string {
  const abs = resolve(cwd, rawPath)
  const isInside = access === 'write' ? isRealPathWithinRoot : isReadableWithinRoot
  if (![cwd, ...extraRoots].some((root) => isInside(root, abs))) {
    throw new Error(`path escapes the project directory: ${rawPath}`)
  }
  return abs
}

const readFile: CoreTool = {
  name: 'read_file',
  description:
    'Read a UTF-8 text file from the project. Returns the file contents (large ' +
    'files are truncated). Paths are relative to the project root.',
  mutating: false,
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path relative to the project root' }
    },
    required: ['path']
  },
  async execute(input, ctx) {
    const abs = resolveInRoots(ctx, requireString(input, 'path'))
    const content = await fs.readFile(abs, 'utf8')
    return content.length === 0 ? '(empty file)' : truncate(content, MAX_READ_BYTES)
  }
}

/**
 * Sets `before_content` to the existing UTF-8 body, or null when the file is new or unreadable, so
 * the renderer can show a before/after diff before the file-edit event is emitted.
 */
export async function attachWriteFileBeforeSnapshot(
  input: Record<string, unknown>,
  ctx: Pick<ToolExecContext, 'cwd' | 'extraRoots'>
): Promise<Record<string, unknown>> {
  const rawPath = typeof input.path === 'string' ? input.path : ''
  if (!rawPath) return { ...input, before_content: null }
  try {
    const abs = resolveInRoots(ctx, rawPath)
    const before = await fs.readFile(abs, 'utf8')
    return { ...input, before_content: before }
  } catch {
    // the file doesn't exist yet (a new file) or is outside the roots: no before-content for the diff
    return { ...input, before_content: null }
  }
}

async function planWrite(
  input: Record<string, unknown>,
  ctx: ToolExecContext
): Promise<{ rawPath: string; abs: string; content: string; before: string | null }> {
  const rawPath = requireString(input, 'path')
  const abs = resolveInRoots(ctx, rawPath, 'write')
  const { content } = input
  if (typeof content !== 'string') {
    throw new Error(`'content' is required. Nothing was written to ${rawPath}.`)
  }
  const before = await fs.readFile(abs, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null
    throw err
  })
  const refusal =
    before !== null && input.replace_file !== true && overwriteRefusal(rawPath, before, content)
  if (refusal) throw new Error(refusal)
  return { rawPath, abs, content, before }
}

const writeFile: CoreTool = {
  name: 'write_file',
  description:
    'Create a text file with the given content, creating parent directories as ' +
    'needed. To change part of an existing file, use edit_file instead. Replacing ' +
    'most of an existing file is refused unless replace_file is true. ' +
    'Paths are relative to the project root.',
  mutating: true,
  surface: 'file-edit',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path relative to the project root' },
      content: { type: 'string', description: 'Full file contents to write' },
      replace_file: {
        type: 'boolean',
        description: 'Set to true only when an existing file is meant to be rewritten as a whole'
      }
    },
    required: ['path', 'content']
  },
  async check(input, ctx) {
    await planWrite(input, ctx)
  },
  async execute(input, ctx) {
    const { rawPath, abs, content, before } = await planWrite(input, ctx)
    if (content === before) return `${rawPath} already had exactly this content; nothing changed.`
    await fs.mkdir(resolve(abs, '..'), { recursive: true })
    await fs.writeFile(abs, content, 'utf8')
    return `Wrote ${content.length} chars to ${rawPath}`
  }
}

async function planEdit(
  input: Record<string, unknown>,
  ctx: ToolExecContext
): Promise<{ abs: string; updated: string; reply: string }> {
  const rawPath = requireString(input, 'path')
  const abs = resolveInRoots(ctx, rawPath, 'write')
  const { old_string: oldString, new_string: newString } = input
  if (typeof oldString !== 'string' || oldString.length === 0) {
    throw new Error(
      "'old_string' is required and must not be empty. To add text, copy an existing line next " +
        'to where it goes into old_string, and repeat that line in new_string with your addition.'
    )
  }
  if (typeof newString !== 'string') {
    throw new Error("'new_string' is required. To delete the text, pass an empty string.")
  }
  const original = await fs.readFile(abs, 'utf8')
  const replaceAll = input.replace_all === true
  return { abs, ...applyEdit(rawPath, original, { oldString, newString, replaceAll }) }
}

const editFile: CoreTool = {
  name: 'edit_file',
  description:
    'Replace an exact string in a file with a new string. By default the old ' +
    'string must occur exactly once; set replace_all to replace every match. ' +
    'Paths are relative to the project root.',
  mutating: true,
  surface: 'file-edit',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path relative to the project root' },
      old_string: { type: 'string', description: 'Exact text to replace' },
      new_string: { type: 'string', description: 'Replacement text' },
      replace_all: {
        type: 'boolean',
        description: 'Replace every occurrence instead of requiring a unique match'
      }
    },
    required: ['path', 'old_string', 'new_string']
  },
  async check(input, ctx) {
    await planEdit(input, ctx)
  },
  async execute(input, ctx) {
    const { abs, updated, reply } = await planEdit(input, ctx)
    await fs.writeFile(abs, updated, 'utf8')
    return reply
  }
}

const listDir: CoreTool = {
  name: 'list_dir',
  description:
    'List the entries of a directory in the project (directories are marked ' +
    'with a trailing slash). Defaults to the project root.',
  mutating: false,
  parameters: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description: 'Directory path relative to the project root (default ".")'
      }
    }
  },
  async execute(input, ctx) {
    const rawPath = typeof input.path === 'string' && input.path ? input.path : '.'
    const abs = resolveInRoots(ctx, rawPath)
    const entries = await fs.readdir(abs, { withFileTypes: true })
    if (entries.length === 0) return '(empty directory)'
    return entries
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
      .sort()
      .join('\n')
  }
}

/** Directories never worth walking for a content search. */
const GREP_SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'out',
  'build',
  'coverage',
  '.cache',
  '.next',
  '.nuxt',
  '.output'
])
/** Bounds on a single grep call so a delegate can't stall the loop. */
const GREP_MAX_MATCHES = 100
const GREP_MAX_FILES = 5_000
const GREP_MAX_FILE_BYTES = 500_000

/** Compile a minimal `*`/`?` glob (basename match) to a RegExp. */
function globToRegExp(glob: string): RegExp {
  const body = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${body}$`)
}

const grep: CoreTool = {
  name: 'grep',
  description:
    'Search file contents across the project for a regular-expression pattern. ' +
    'Returns matching lines as "path:line: text" (capped). Read-only. Optionally ' +
    'scope to a subdirectory (path) and filter filenames by a glob (e.g. "*.ts").',
  mutating: false,
  parameters: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'Regular expression to search for' },
      path: {
        type: 'string',
        description:
          'Directory or file to search within, relative to the project root (default ".")'
      },
      glob: {
        type: 'string',
        description: 'Optional filename glob filter, e.g. "*.ts" (matches the basename)'
      }
    },
    required: ['pattern']
  },
  async execute(input, ctx) {
    const pattern = requireString(input, 'pattern')
    let re: RegExp
    try {
      re = new RegExp(pattern)
    } catch (err) {
      throw new Error(`invalid regex: ${err instanceof Error ? err.message : String(err)}`)
    }
    const nameFilter =
      typeof input.glob === 'string' && input.glob ? globToRegExp(input.glob) : null
    const rawRoot = typeof input.path === 'string' && input.path ? input.path : '.'
    const root = resolveInRoots(ctx, rawRoot)

    const matches: string[] = []
    let filesScanned = 0
    let truncated = false

    const searchFile = async (abs: string): Promise<void> => {
      if (nameFilter && !nameFilter.test(abs.slice(abs.lastIndexOf(sep) + 1))) return
      let stat: Awaited<ReturnType<typeof fs.stat>>
      try {
        stat = await fs.stat(abs)
      } catch {
        // a file that vanished or can't be stat'd is skipped; per-file, so no log
        return
      }
      if (!stat.isFile() || stat.size > GREP_MAX_FILE_BYTES) return
      if (filesScanned >= GREP_MAX_FILES) {
        truncated = true
        return
      }
      filesScanned++
      let content: string
      try {
        content = await fs.readFile(abs, 'utf8')
      } catch {
        // an unreadable file (permissions, removed mid-scan) is skipped; per-file, so no log
        return
      }
      if (content.includes('\0')) return // skip binary
      // Workspace-relative with forward slashes on every platform, as paths are
      // everywhere else the model sees them; the path tools accept either. A
      // sibling folder's files keep their absolute path.
      const shown = isWithinProjectRoot(ctx.cwd, abs) ? relative(ctx.cwd, abs) : abs
      const rel = shown.replace(/\\/g, '/')
      const lines = content.split('\n')
      for (let i = 0; i < lines.length; i++) {
        if (!re.test(lines[i])) continue
        if (matches.length >= GREP_MAX_MATCHES) {
          truncated = true
          return
        }
        matches.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 300)}`)
      }
    }

    const walk = async (dir: string): Promise<void> => {
      let entries: import('fs').Dirent[]
      try {
        entries = await fs.readdir(dir, { withFileTypes: true })
      } catch {
        // an unreadable subdirectory (permissions, removed mid-walk) is skipped; per-directory, so no log
        return
      }
      for (const entry of entries) {
        if (truncated) return
        const abs = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (GREP_SKIP_DIRS.has(entry.name) || entry.name.startsWith('.git')) continue
          await walk(abs)
        } else if (entry.isFile()) {
          await searchFile(abs)
        }
      }
    }

    const rootStat = await fs.stat(root).catch(() => null) // missing root: reported as "path not found" next
    if (!rootStat) throw new Error(`path not found: ${rawRoot}`)
    if (rootStat.isFile()) await searchFile(root)
    else await walk(root)

    const fileLimit = `only the first ${GREP_MAX_FILES} files were searched; narrow path or glob`
    if (matches.length === 0) return truncated ? `(no matches; ${fileLimit})` : '(no matches)'
    if (!truncated) return matches.join('\n')
    const limit =
      matches.length >= GREP_MAX_MATCHES ? `showing first ${GREP_MAX_MATCHES} matches` : fileLimit
    return `(${limit})\n${matches.join('\n')}`
  }
}

const bash: CoreTool = {
  name: 'bash',
  description:
    'Run a shell command in the project directory and return its combined ' +
    'stdout/stderr and exit code. Use for builds, tests, git, and search.',
  mutating: true,
  surface: 'shell-cmd',
  parameters: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'Shell command to execute' },
      timeout_ms: {
        type: 'number',
        description: `Optional timeout in milliseconds (default ${DEFAULT_BASH_TIMEOUT_MS})`
      }
    },
    required: ['command']
  },
  execute(input, ctx) {
    const command = requireString(input, 'command')
    const timeoutMs =
      typeof input.timeout_ms === 'number' && input.timeout_ms > 0
        ? input.timeout_ms
        : DEFAULT_BASH_TIMEOUT_MS

    return new Promise<string>((resolvePromise, reject) => {
      if (ctx.signal.aborted) {
        reject(new Error('aborted'))
        return
      }
      const wrapped =
        process.platform === 'linux'
          ? wrapAgentSpawn({ command: '/bin/sh', args: ['-c', command] }, { role: 'http-tool' })
          : null
      const child = wrapped?.scope
        ? spawn(wrapped.command, wrapped.args, {
            cwd: ctx.cwd,
            ...(ctx.env && { env: { ...process.env, ...ctx.env } }),
            signal: ctx.signal,
            detached: true
          })
        : spawn(command, {
            cwd: ctx.cwd,
            shell: true,
            ...(ctx.env && { env: { ...process.env, ...ctx.env } }),
            signal: ctx.signal,
            detached: !isWindows()
          })
      const kill = (): void => {
        killProcessGroup(child, 'SIGTERM')
        setTimeout(() => killProcessGroup(child, 'SIGKILL'), BASH_KILL_GRACE_MS).unref()
      }
      const timer = setTimeout(kill, timeoutMs)
      let output = ''
      let outputChars = 0
      const collect = (text: string): void => {
        outputChars += text.length
        if (output.length < MAX_OUTPUT_BYTES) output += text
      }
      for (const stream of [child.stdout, child.stderr]) {
        const decoder = new StringDecoder('utf8')
        stream?.on('data', (chunk: Buffer) => collect(decoder.write(chunk)))
        stream?.on('end', () => collect(decoder.end()))
      }
      let settled = false
      child.on('error', (err: NodeJS.ErrnoException) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (err.code === 'ABORT_ERR') kill()
        // Surface the abort or spawn failure as a result, not a thrown rejection,
        // so the model sees what happened.
        const reason = err.code === 'ABORT_ERR' ? 'aborted' : err.message
        const body = truncate(output, MAX_OUTPUT_BYTES, outputChars)
        resolvePromise(`${body}\n[command ${reason}]`.trim())
      })
      const settle = (code: number | null, sig: NodeJS.Signals | null): void => {
        if (settled) return
        settled = true
        const body = truncate(output, MAX_OUTPUT_BYTES, outputChars).trim() || '(no output)'
        const finish = (status: string): void => {
          resolvePromise(`${body}\n[${status}]`)
        }
        if (wrapped?.scope && (sig || (code ?? 0) !== 0)) {
          void wrapped.scope
            .inspectExit({ code, signal: sig })
            .then((oom) => {
              if (oom.oomKilled) {
                recordAgentOom({
                  role: 'http-tool',
                  unitName: oom.unitName,
                  memoryLimitBytes: oom.memoryLimitBytes,
                  memoryPeakBytes: oom.memoryPeakBytes
                })
                finish(
                  `oom-kill: exceeded Kleron's ${formatMemoryLimit(oom.memoryLimitBytes)} agent memory limit`
                )
                return
              }
              finish(sig ? `signal ${sig}` : `exit code ${code ?? 0}`)
            })
            .catch(() => {
              // scope inspection failed: report raw signal/exit code
              finish(sig ? `signal ${sig}` : `exit code ${code ?? 0}`)
            })
          return
        }
        finish(sig ? `signal ${sig}` : `exit code ${code ?? 0}`)
      }
      // `close` waits for every holder of the pipes, so a process the command
      // left in the background must not delay the result.
      child.once('exit', (code, sig) => {
        clearTimeout(timer)
        child.once('close', () => settle(code, sig))
        setTimeout(() => settle(code, sig), BASH_CLOSE_AFTER_EXIT_MS).unref()
      })
    })
  }
}

/** The core tool set, in catalog order. */
export const CORE_TOOLS: CoreTool[] = [readFile, writeFile, editFile, listDir, grep, bash]
