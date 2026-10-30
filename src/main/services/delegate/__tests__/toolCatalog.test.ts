import { promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CORE_TOOLS } from '../../../adapters/http-agentic/tools/coreTools'
import { dispatchToolCall } from '../../../adapters/http-agentic/tools/dispatcher'
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST } from '../commandPolicy'
import {
  BASH_REFUSAL,
  DELEGATE_WRITE_TOOLS,
  buildDelegateTools,
  claudeDelegatePermissionArgs,
  codexDelegateArgs,
  cursorDelegateConfig,
  delegateMarkerTool,
  refuseDelegateTool,
  writeToolRefusal
} from '../toolCatalog'

const names = (allowBash: boolean, writable = false): string[] =>
  buildDelegateTools(allowBash, undefined, writable).map((t) => t.function.name)

describe('buildDelegateTools', () => {
  it('is read-only unless the call asks for writes: reads and wiki, no write or edit', () => {
    expect(names(false)).toEqual(['read_file', 'list_dir', 'grep', 'wiki_read', 'wiki_search'])
    expect(names(true)).not.toContain('write_file')
    expect(names(true)).not.toContain('edit_file')
  })

  it("advertises the confined write tools when writable, and keeps today's catalog", () => {
    expect(names(false, true)).toEqual([
      'read_file',
      'write_file',
      'edit_file',
      'list_dir',
      'grep',
      'wiki_read',
      'wiki_search'
    ])
  })

  it('withholds bash by default and adds it once allowed, with or without writes', () => {
    expect(names(false)).not.toContain('bash')
    expect(names(true)).toContain('bash')
    expect(names(true, true)).toContain('bash')
  })

  it('never advertises a mutating core tool that was not opted in', () => {
    const mutatingAdvertised = CORE_TOOLS.filter(
      (t) => t.mutating && names(true, true).includes(t.name)
    ).map((t) => t.name)
    for (const name of mutatingAdvertised) {
      expect(DELEGATE_WRITE_TOOLS.has(name) || name === 'bash').toBe(true)
    }
  })

  it('describes the bash tool with every allowlisted command', () => {
    const bash = buildDelegateTools(true).find((t) => t.function.name === 'bash')
    expect(bash).toBeDefined()
    for (const entry of DEFAULT_DELEGATE_COMMAND_ALLOWLIST) {
      expect(bash!.function.description).toContain(entry)
    }
  })
})

describe('refuseDelegateTool', () => {
  it('refuses bash with an actionable message while the setting is off', () => {
    expect(refuseDelegateTool('bash', false)).toBe(BASH_REFUSAL)
    expect(BASH_REFUSAL).toContain('Allow Shell Commands')
  })

  it('lets bash through once allowed, even when the delegate is read-only', () => {
    expect(refuseDelegateTool('bash', true)).toBeNull()
    expect(refuseDelegateTool('bash', true, false)).toBeNull()
  })

  it('lets the read tools through and refuses writes until the call asks for them', () => {
    for (const name of ['read_file', 'grep', 'list_dir']) {
      expect(refuseDelegateTool(name, false)).toBeNull()
    }
    for (const name of ['write_file', 'edit_file']) {
      const refusal = refuseDelegateTool(name, false)
      expect(refusal).toBe(writeToolRefusal(name))
      expect(refusal).toContain('read-only')
      expect(refusal).toContain("needs: ['write']")
      expect(refuseDelegateTool(name, false, true)).toBeNull()
    }
  })

  it('passes unknown names to the dispatcher, which reports them', () => {
    expect(refuseDelegateTool('wiki_read', false)).toBeNull()
    expect(refuseDelegateTool('not_a_tool', false)).toBeNull()
  })
})

describe('claudeDelegatePermissionArgs', () => {
  it('pre-approves reads and writes and denies both shell tools when writable and the shell is off', () => {
    // `--allowedTools` is additive over the user's own settings (a one-shot
    // without Bash allowlisted still ran a command), so the deny side is what
    // actually withholds the shell — including Windows' PowerShell tool.
    expect(claudeDelegatePermissionArgs(false, true)).toEqual([
      '--allowedTools',
      'Read,Glob,Grep,Write,Edit',
      '--disallowedTools',
      'Bash,PowerShell'
    ])
  })

  it('allowlists both shell tools and drops the shell denial once allowed, when writable', () => {
    expect(claudeDelegatePermissionArgs(true, true)).toEqual([
      '--allowedTools',
      'Read,Glob,Grep,Write,Edit,Bash,PowerShell'
    ])
  })

  it('drops Write and Edit from the allowlist and denies them when the call did not ask for writes', () => {
    expect(claudeDelegatePermissionArgs(false)).toEqual([
      '--allowedTools',
      'Read,Glob,Grep',
      '--disallowedTools',
      'Write,Edit,Bash,PowerShell'
    ])
    expect(claudeDelegatePermissionArgs(true)).toEqual([
      '--allowedTools',
      'Read,Glob,Grep,Bash,PowerShell',
      '--disallowedTools',
      'Write,Edit'
    ])
  })
})

describe('codexDelegateArgs', () => {
  it('uses a read-only sandbox unless the call asks for writes', () => {
    expect(codexDelegateArgs('m', true, '/proj').join(' ')).toContain('--sandbox read-only')
    expect(codexDelegateArgs('m', true, '/proj').join(' ')).not.toContain('workspace-write')
  })

  it('keeps workspace-write when writable, including the /tmp exclusions', () => {
    const args = codexDelegateArgs('m', true, '/proj', [], false, true)
    expect(args.join(' ')).toContain('--sandbox workspace-write')
    expect(args).toContain('sandbox_workspace_write.exclude_slash_tmp=true')
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox')
  })
})

describe('cursorDelegateConfig', () => {
  it('denies edits unless the call asks for writes, and still gates the shell', () => {
    expect(cursorDelegateConfig(false)).toMatchObject({
      permissions: { allow: [], deny: ['Shell(*)', 'Write(**)'] },
      approvalMode: 'allowlist'
    })
    expect(cursorDelegateConfig(true)).toMatchObject({
      permissions: { allow: ['Shell(*)'], deny: ['Write(**)'] }
    })
  })

  it('leaves writes ungated when writable, matching the previous shell-only config', () => {
    expect(cursorDelegateConfig(false, true)).toMatchObject({
      permissions: { allow: [], deny: ['Shell(*)'] }
    })
    expect(cursorDelegateConfig(true, true)).toMatchObject({
      permissions: { allow: ['Shell(*)'], deny: [] }
    })
  })
})

// The delegate's write blast radius is the project root — enforced by the core
// tools themselves (`resolveInCwd`), which is the reason write/edit need no gate.
describe('delegate writes are confined to the project root', () => {
  let cwd: string

  beforeAll(async () => {
    cwd = await fs.mkdtemp(join(tmpdir(), 'kleron-delegate-'))
  })
  afterAll(async () => {
    await fs.rm(cwd, { recursive: true, force: true })
  })

  const ctx = (): { cwd: string; signal: AbortSignal } => ({
    cwd,
    signal: new AbortController().signal
  })

  it('writes and edits a file inside the root', async () => {
    const write = await dispatchToolCall(
      'write_file',
      { path: 'notes/a.md', content: 'hello' },
      ctx()
    )
    expect(write.isError).toBe(false)
    expect(await fs.readFile(join(cwd, 'notes/a.md'), 'utf8')).toBe('hello')

    const edit = await dispatchToolCall(
      'edit_file',
      { path: 'notes/a.md', old_string: 'hello', new_string: 'goodbye' },
      ctx()
    )
    expect(edit.isError).toBe(false)
    expect(await fs.readFile(join(cwd, 'notes/a.md'), 'utf8')).toBe('goodbye')
  })

  it('rejects a path that escapes the root', async () => {
    const escaped = await dispatchToolCall(
      'write_file',
      { path: '../escaped.md', content: 'nope' },
      ctx()
    )
    expect(escaped.isError).toBe(true)
    expect(escaped.content).toContain('escapes the project directory')
    await expect(fs.readFile(join(cwd, '../escaped.md'), 'utf8')).rejects.toThrow()
  })

  it('rejects an absolute path', async () => {
    const absolute = await dispatchToolCall(
      'write_file',
      { path: '/tmp/kleron-delegate-absolute.md', content: 'nope' },
      ctx()
    )
    expect(absolute.isError).toBe(true)
    expect(absolute.content).toContain('escapes the project directory')
  })
})

describe('delegateMarkerTool', () => {
  it('maps core verbs to their core tool and refuses the chat-only kleron verbs', () => {
    expect(delegateMarkerTool('read_file')).toBe('read_file')
    expect(delegateMarkerTool('edit_file')).toBe('edit_file')
    expect(delegateMarkerTool('bash')).toBe('bash') // still gated by refuseDelegateTool
    expect(delegateMarkerTool('task_create')).toBeNull()
    expect(delegateMarkerTool('ask_user')).toBeNull()
  })
})
