// tools/coreTools.ts — the Kleron-owned core agentic tools (read_file,
// write_file, edit_file, list_dir, bash), cwd-scoped and — for the mutating /
// executing ones — permission-gated by the session via the
// KleronMcpInteractionBroker. These are what make a tool-capable model an agent
// (Q5). The Kleron MCP tool family (kanban/wiki/…) layers on in card 5.
//
// Each tool declares its JSON-Schema `parameters` (the source of truth the
// catalog renders into the provider's native `tools[]`), whether it `mutating`s
// the workspace (→ permission gate), and which rich-UI surface its invocation
// maps to (`file-edit` → diff card, `shell-cmd` → shell card). Implementations
// are pure executors: given a resolved cwd + parsed input they do the work and
// return the result text (or throw, which the dispatcher turns into an error
// result the model sees).

import { promises as fs } from 'fs'
import { spawn } from 'child_process'
import { isAbsolute, relative, resolve, sep } from 'path'

/** The normalized result every tool (core + Kleron) returns to the loop. */
export interface ToolResult {
  /** Text injected back into the model's context as the tool-role reply. */
  content: string
  isError: boolean
}

/** Resolved context the session threads into every tool execution. */
export interface ToolExecContext {
  /** Project root every path is resolved against and confined to. */
  cwd: string
  /** Aborted when the turn is interrupted — kills in-flight bash. */
  signal: AbortSignal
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
  execute(input: Record<string, unknown>, ctx: ToolExecContext): Promise<string>
}

/** Largest file body / command output we read back into the model's context. */
const MAX_READ_BYTES = 100_000
const MAX_OUTPUT_BYTES = 30_000
/** Hard ceiling on a bash command's wall-clock time. */
const DEFAULT_BASH_TIMEOUT_MS = 120_000

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}\n…(truncated; ${text.length} chars total)`
}

function requireString(input: Record<string, unknown>, key: string): string {
  const value = input[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`'${key}' is required and must be a non-empty string`)
  }
  return value
}

/**
 * Resolve a model-supplied path against the project cwd and confine it there —
 * an absolute path or `../` escape outside the root is rejected. Returns the
 * absolute path on success.
 */
function resolveInCwd(cwd: string, rawPath: string): string {
  const abs = resolve(cwd, rawPath)
  const rel = relative(cwd, abs)
  if (rel.startsWith('..' + sep) || rel === '..' || isAbsolute(rel)) {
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
    const abs = resolveInCwd(ctx.cwd, requireString(input, 'path'))
    const content = await fs.readFile(abs, 'utf8')
    return content.length === 0 ? '(empty file)' : truncate(content, MAX_READ_BYTES)
  }
}

const writeFile: CoreTool = {
  name: 'write_file',
  description:
    'Create or overwrite a text file with the given content, creating parent ' +
    'directories as needed. Paths are relative to the project root.',
  mutating: true,
  surface: 'file-edit',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path relative to the project root' },
      content: { type: 'string', description: 'Full file contents to write' }
    },
    required: ['path', 'content']
  },
  async execute(input, ctx) {
    const rawPath = requireString(input, 'path')
    const abs = resolveInCwd(ctx.cwd, rawPath)
    const content = typeof input.content === 'string' ? input.content : ''
    await fs.mkdir(resolve(abs, '..'), { recursive: true })
    await fs.writeFile(abs, content, 'utf8')
    return `Wrote ${content.length} chars to ${rawPath}`
  }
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
  async execute(input, ctx) {
    const rawPath = requireString(input, 'path')
    const abs = resolveInCwd(ctx.cwd, rawPath)
    const oldString = requireString(input, 'old_string')
    const newString = typeof input.new_string === 'string' ? input.new_string : ''
    const replaceAll = input.replace_all === true

    const original = await fs.readFile(abs, 'utf8')
    const occurrences = original.split(oldString).length - 1
    if (occurrences === 0) throw new Error('old_string not found in file')
    if (occurrences > 1 && !replaceAll) {
      throw new Error(
        `old_string is not unique (${occurrences} matches); pass replace_all or add more context`
      )
    }
    const updated = replaceAll
      ? original.split(oldString).join(newString)
      : original.replace(oldString, newString)
    await fs.writeFile(abs, updated, 'utf8')
    return `Edited ${rawPath} (${occurrences} replacement${occurrences === 1 ? '' : 's'})`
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
    const abs = resolveInCwd(ctx.cwd, rawPath)
    const entries = await fs.readdir(abs, { withFileTypes: true })
    if (entries.length === 0) return '(empty directory)'
    return entries
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
      .sort()
      .join('\n')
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
      const child = spawn(command, {
        cwd: ctx.cwd,
        shell: true,
        signal: ctx.signal,
        timeout: timeoutMs
      })
      let output = ''
      const collect = (chunk: Buffer): void => {
        if (output.length < MAX_OUTPUT_BYTES) output += chunk.toString('utf8')
      }
      child.stdout?.on('data', collect)
      child.stderr?.on('data', collect)
      child.on('error', (err: NodeJS.ErrnoException) => {
        // spawn signalled abort (SIGTERM) or timeout — surface as a result, not
        // a thrown rejection, so the model sees what happened.
        const reason = err.code === 'ABORT_ERR' ? 'aborted' : err.message
        resolvePromise(truncate(`${output}\n[command ${reason}]`.trim(), MAX_OUTPUT_BYTES))
      })
      child.on('close', (code, sig) => {
        const status = sig ? `signal ${sig}` : `exit code ${code ?? 0}`
        const body = output.trim() || '(no output)'
        resolvePromise(truncate(`${body}\n[${status}]`, MAX_OUTPUT_BYTES))
      })
    })
  }
}

/** The core tool set, in catalog order. Card 5 appends the Kleron MCP tools. */
export const CORE_TOOLS: CoreTool[] = [readFile, writeFile, editFile, listDir, bash]
