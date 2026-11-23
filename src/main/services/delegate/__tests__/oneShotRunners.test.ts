import { EventEmitter } from 'events'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { SubagentStep } from '../../../../shared/streamEvents'

// See runners.test.ts: the Antigravity helper reads the electron-bound settings singleton.
vi.mock('../../../adapters/antigravity/serverConfig', () => ({
  applyAntigravityServerConfig: vi.fn()
}))
vi.mock('../../shells', () => ({ resolveLoginShellPATH: () => undefined }))
// Keep spawns host-independent: on Windows the real resolver unwraps an
// installed `codex.cmd` into `node <script>`.
vi.mock('../../../platform/executable', () => ({
  resolveSpawnTarget: (command: string, args: string[]) => ({ command, args })
}))

/** A fake child process: records stdin, and closes with whatever the test scripts. */
class FakeProc extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  stdinText = ''
  killed: string | undefined
  stdin = {
    on: () => {},
    end: (text: string) => {
      this.stdinText = text
    }
  }
  kill(sig: string): void {
    this.killed = sig
    queueMicrotask(() => this.emit('close', null))
  }
  finish(stdout: string, code: number, stderr = ''): void {
    this.stdout.emit('data', Buffer.from(stdout))
    if (stderr) this.stderr.emit('data', Buffer.from(stderr))
    this.emit('close', code)
  }
}

const spawned: Array<{
  cmd: string
  args: string[]
  opts: { env: NodeJS.ProcessEnv; cwd?: string }
}> = []
let procs: FakeProc[] = []
vi.mock('child_process', () => ({
  spawn: (cmd: string, args: string[], opts: { env: NodeJS.ProcessEnv; cwd?: string }) => {
    spawned.push({ cmd, args, opts })
    const p = new FakeProc()
    procs.push(p)
    return p
  }
}))

import {
  parseClaudeOutput,
  parseCodexOutput,
  parseCursorOutput,
  runClaudeDelegate,
  runCodexDelegate,
  runCursorDelegate
} from '../runners'
import { codexDelegateArgs, cursorDelegateArgs, cursorDelegateConfig } from '../toolCatalog'

const fixture = (name: string): string => readFileSync(join(__dirname, 'fixtures', name), 'utf8')

/** Resolve once the runner has spawned (the Cursor runner awaits a config write first). */
async function nextProc(): Promise<FakeProc> {
  await vi.waitFor(() => expect(procs.length).toBeGreaterThan(0))
  return procs[procs.length - 1]
}

beforeEach(() => {
  spawned.length = 0
  procs = []
})

// ── Arg builders ────────────────────────────────────────────────────────────

describe('codexDelegateArgs', () => {
  it('runs sandboxed workspace-write when writable, with approvals off and /tmp excluded, never the bypass flag', () => {
    const args = codexDelegateArgs('gpt-5.3-codex', true, '/proj', [], false, true)
    expect(args.slice(0, 2)).toEqual(['exec', '--json'])
    expect(args).toContain('--ephemeral')
    expect(args.join(' ')).toContain('--sandbox workspace-write')
    expect(args).toContain('approval_policy="never"')
    expect(args).toContain('sandbox_workspace_write.exclude_slash_tmp=true')
    expect(args).toContain('sandbox_workspace_write.exclude_tmpdir_env_var=true')
    expect(args).toContain('web_search="disabled"')
    expect(args.join(' ')).toContain('--disable image_generation')
    expect(args).not.toContain('--dangerously-bypass-approvals-and-sandbox')
  })

  it('selects the model with -m and the root with -C, reading the prompt from stdin', () => {
    const args = codexDelegateArgs('gpt-5.3-codex-low', false, '/proj')
    expect(args[args.indexOf('-m') + 1]).toBe('gpt-5.3-codex-low')
    expect(args[args.indexOf('-C') + 1]).toBe('/proj')
    expect(args[args.length - 1]).toBe('-')
    expect(codexDelegateArgs('m', false)).not.toContain('-C')
  })

  it('disables both shell tools only when bash is off', () => {
    const off = codexDelegateArgs('m', false).join(' ')
    expect(off).toContain('--disable shell_tool')
    expect(off).toContain('--disable unified_exec')
    const on = codexDelegateArgs('m', true).join(' ')
    expect(on).not.toContain('shell_tool')
    expect(on).not.toContain('unified_exec')
  })

  it('uses a read-only sandbox when the call did not ask for writes, and when toolless', () => {
    const readOnly = codexDelegateArgs('m', true, '/proj').join(' ')
    expect(readOnly).toContain('--sandbox read-only')
    expect(readOnly).not.toContain('workspace-write')
    const toolless = codexDelegateArgs('m', false, '/scratch', [], true, true).join(' ')
    expect(toolless).toContain('--sandbox read-only')
    expect(toolless).not.toContain('workspace-write')
    expect(toolless).toContain('--disable shell_tool')
  })
})

describe('cursorDelegateArgs / cursorDelegateConfig', () => {
  it('streams JSON with the sandbox on, never --force, and model + workspace set', () => {
    const args = cursorDelegateArgs('composer-2.5', '/proj')
    expect(args).toEqual([
      '-p',
      '--output-format',
      'stream-json',
      '--stream-partial-output',
      '--trust',
      '--sandbox',
      'enabled',
      '--model',
      'composer-2.5',
      '--workspace',
      '/proj'
    ])
    expect(args).not.toContain('--force')
    expect(args).not.toContain('--yolo')
    expect(cursorDelegateArgs('m')).not.toContain('--workspace')
  })

  it('denies every shell command when bash is off and allows it when on, once writes are granted', () => {
    expect(cursorDelegateConfig(false, true)).toMatchObject({
      permissions: { allow: [], deny: ['Shell(*)'] },
      approvalMode: 'allowlist'
    })
    expect(cursorDelegateConfig(true, true)).toMatchObject({
      permissions: { allow: ['Shell(*)'], deny: [] }
    })
  })

  it('denies edits when the call did not ask for writes', () => {
    expect(cursorDelegateConfig(false)).toMatchObject({
      permissions: { allow: [], deny: ['Shell(*)', 'Write(**)'] }
    })
    expect(cursorDelegateConfig(true)).toMatchObject({
      permissions: { allow: ['Shell(*)'], deny: ['Write(**)'] }
    })
  })
})

// ── Output parsers (captured CLI output) ────────────────────────────────────

describe('parseCodexOutput', () => {
  it('takes the LAST agent_message as the answer and turn usage, flagging cost unknown', () => {
    const out = parseCodexOutput(fixture('codex-exec-success.jsonl'), '', 0)
    expect(out).toEqual({
      ok: true,
      text: expect.stringMatching(/^Results:/),
      inputTokens: 33818,
      outputTokens: 351,
      costUnknown: true
    })
  })

  it('surfaces the inner API message of a failed turn, ignoring warning items', () => {
    const out = parseCodexOutput(fixture('codex-exec-failed.jsonl'), '', 0)
    expect(out).toEqual({
      ok: false,
      error:
        "codex: The 'no-such-model-xyz' model is not supported when using Codex with a ChatGPT account."
    })
  })

  it('reports a non-zero exit with stderr when no event explains it', () => {
    expect(parseCodexOutput('', 'error: unexpected argument', 2)).toEqual({
      ok: false,
      error: 'codex exited with code 2: error: unexpected argument'
    })
  })

  it('fails when the turn completed without an answer', () => {
    expect(parseCodexOutput('{"type":"turn.completed","usage":{}}\n', '', 0)).toEqual({
      ok: false,
      error: 'codex produced no result.'
    })
  })
})

describe('parseCursorOutput', () => {
  it('reads result + usage, summing the cache fields into input, flagging cost unknown', () => {
    expect(parseCursorOutput(fixture('cursor-print-success.json'), '', 0)).toEqual({
      ok: true,
      text: expect.stringMatching(/^## Results/),
      inputTokens: 9315 + 42404,
      outputTokens: 787,
      costUnknown: true
    })
  })

  it('surfaces the plain-text startup error of an unknown model', () => {
    const out = parseCursorOutput(fixture('cursor-unknown-model.txt'), '', 1)
    expect(out.ok).toBe(false)
    expect(!out.ok && out.error).toMatch(/^cursor agent exited with code 1: Cannot use this model/)
  })

  it('fails on an error result', () => {
    const body = JSON.stringify({
      type: 'result',
      subtype: 'error',
      is_error: true,
      result: 'boom'
    })
    expect(parseCursorOutput(body, '', 1)).toEqual({ ok: false, error: 'boom' })
  })

  it('reads the closing result event of a stream-json run', () => {
    const body = [
      '{"type":"system","subtype":"init","model":"Auto"}',
      '{"type":"thinking","subtype":"delta","text":"hm"}',
      '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"hi"}]}}',
      '{"type":"result","subtype":"success","is_error":false,"result":"hi","usage":{"inputTokens":7,"outputTokens":2,"cacheReadTokens":3,"cacheWriteTokens":0}}'
    ].join('\n')
    expect(parseCursorOutput(body, '', 0)).toEqual({
      ok: true,
      text: 'hi',
      inputTokens: 10,
      outputTokens: 2,
      costUnknown: true
    })
  })
})

describe('parseClaudeOutput', () => {
  it('keeps the real cost and sums cached input tokens', () => {
    const body = JSON.stringify({
      result: ' done ',
      total_cost_usd: 0.012,
      usage: { input_tokens: 5, output_tokens: 7, cache_read_input_tokens: 100 }
    })
    expect(parseClaudeOutput(body, '', 0)).toEqual({
      ok: true,
      text: 'done',
      inputTokens: 105,
      outputTokens: 7,
      costUsd: 0.012
    })
  })

  it('reads the result event of a stream-json run, whatever its key order', () => {
    // Captured shape (claude 2026.10): `type` is not the first key on the result line.
    const body = [
      '{"type":"system","subtype":"init","cwd":"/tmp"}',
      '{"type":"assistant","message":{"content":[{"type":"text","text":"hi"}]}}',
      '{"duration_api_ms":1324,"total_cost_usd":0.002,"usage":{"input_tokens":2,"output_tokens":4,"cache_read_input_tokens":10},"is_error":false,"subtype":"success","result":"hi","type":"result"}'
    ].join('\n')
    expect(parseClaudeOutput(body, '', 0)).toEqual({
      ok: true,
      text: 'hi',
      inputTokens: 12,
      outputTokens: 4,
      costUsd: 0.002
    })
  })
})

// ── Runners (spawn mocked) ──────────────────────────────────────────────────

describe('one-shot runners', () => {
  let configRoot: string
  beforeEach(() => {
    configRoot = mkdtempSync(join(tmpdir(), 'kleron-cursor-delegate-'))
  })
  afterEach(() => {
    rmSync(configRoot, { recursive: true, force: true })
    vi.useRealTimers()
  })

  it('runs codex with the preload + prompt on stdin in the cwd', async () => {
    const run = runCodexDelegate({
      model: 'gpt-5.3-codex',
      prompt: 'Summarize.',
      preload: [{ label: 'a.ts', content: 'const a = 1' }],
      cwd: '/proj'
    })
    const proc = await nextProc()
    expect(spawned[0].cmd).toMatch(/^codex/)
    expect(spawned[0].opts.cwd).toBe('/proj')
    expect(proc.stdinText).toContain('--- a.ts ---\nconst a = 1')
    expect(proc.stdinText.endsWith('Summarize.')).toBe(true)
    proc.finish(fixture('codex-exec-success.jsonl'), 0)
    const result = await run
    expect(result).toMatchObject({
      success: true,
      model: 'gpt-5.3-codex',
      inputTokens: 33818,
      outputTokens: 351,
      costUnknown: true
    })
    expect(result.costUsd).toBeUndefined()
  })

  it('writes the cursor shell gate into its own CURSOR_CONFIG_DIR before spawning', async () => {
    const run = runCursorDelegate({
      model: 'composer-2.5',
      prompt: 'hi',
      allowBash: false,
      cwd: '/proj',
      configDir: configRoot
    })
    const proc = await nextProc()
    const dir = join(configRoot, 'bash-off-write-off')
    expect(spawned[0].cmd).toBe('agent')
    expect(spawned[0].opts.env.CURSOR_CONFIG_DIR).toBe(dir)
    expect(JSON.parse(readFileSync(join(dir, 'cli-config.json'), 'utf8'))).toEqual(
      cursorDelegateConfig(false)
    )
    expect(proc.stdinText).toBe('hi')
    proc.finish(fixture('cursor-print-success.json'), 0)
    expect(await run).toMatchObject({ success: true, costUnknown: true })
  })

  it('keeps bash-on runs in a separate config dir', async () => {
    const run = runCursorDelegate({
      model: 'm',
      prompt: 'hi',
      allowBash: true,
      configDir: configRoot
    })
    const proc = await nextProc()
    expect(spawned[0].opts.env.CURSOR_CONFIG_DIR).toBe(join(configRoot, 'bash-on-write-off'))
    proc.finish(fixture('cursor-print-success.json'), 0)
    await run
  })

  it('refuses to run cursor when its permissions config cannot be written', async () => {
    const blocker = join(configRoot, 'file')
    await import('fs').then((fs) => fs.writeFileSync(blocker, ''))
    const result = await runCursorDelegate({ model: 'm', prompt: 'hi', configDir: blocker })
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/^Refusing to run the Cursor delegate/)
    expect(spawned).toHaveLength(0)
  })

  it('kills the child on abort and reports the cancel', async () => {
    const controller = new AbortController()
    const run = runCodexDelegate({ model: 'm', prompt: 'p', signal: controller.signal })
    const proc = await nextProc()
    controller.abort()
    expect(await run).toMatchObject({ success: false, error: 'Delegate was cancelled.' })
    expect(proc.killed).toBe('SIGKILL')
  })

  it('kills the child on timeout', async () => {
    vi.useFakeTimers()
    const run = runClaudeDelegate({ model: 'haiku', prompt: 'p', timeoutMs: 1000 })
    const proc = procs[0]
    await vi.advanceTimersByTimeAsync(1000)
    expect(proc.killed).toBe('SIGKILL')
    expect(await run).toMatchObject({ success: false, error: 'Delegate timed out after 1s.' })
  })

  it('kills a child that goes quiet, but not one that keeps printing', async () => {
    vi.useFakeTimers()
    const run = runCodexDelegate({ model: 'm', prompt: 'p', idleTimeoutMs: 1000 })
    const proc = procs[0]
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(900)
      proc.stdout.emit('data', Buffer.from('{"type":"item.started"}\n'))
    }
    expect(proc.killed).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1000)
    expect(proc.killed).toBe('SIGKILL')
    expect(await run).toMatchObject({
      success: false,
      error: 'Delegate timed out: no activity for 1s.'
    })
  })

  it('streams claude, keeping only the result line through split chunks', async () => {
    const run = runClaudeDelegate({ model: 'haiku', prompt: 'p' })
    const proc = await nextProc()
    expect(spawned[0].args.slice(0, 5)).toEqual([
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages'
    ])
    const delta = '{"type":"stream_event","event":{"type":"content_block_delta"}}\n'
    const result = '{"result":"done","is_error":false,"total_cost_usd":0.01,"type":"result"}\n'
    proc.stdout.emit('data', Buffer.from(delta.repeat(3) + result.slice(0, 20)))
    proc.finish(result.slice(20), 0)
    expect(await run).toMatchObject({ success: true, text: 'done', costUsd: 0.01 })
  })

  it('runs claude toolless with no tools, no MCP servers and no permission flags', async () => {
    const run = runClaudeDelegate({ model: 'haiku', prompt: 'p', toolless: true })
    const proc = await nextProc()
    const args = spawned[0].args
    expect(args.slice(-3)).toEqual(['--strict-mcp-config', '--tools', ''])
    expect(args).not.toContain('--allowedTools')
    proc.finish('{"result":"ok","is_error":false,"type":"result"}\n', 0)
    expect(await run).toMatchObject({ success: true, text: 'ok' })
  })

  it('leads a CLI message with the shell rules only when the shell is on', async () => {
    const withShell = runClaudeDelegate({
      model: 'haiku',
      prompt: 'Summarize.',
      allowBash: true,
      commandAllowlist: ['npx prettier --check']
    })
    const proc = await nextProc()
    expect(proc.stdinText).toMatch(/^You may run ONLY these allowlisted verification commands/)
    expect(proc.stdinText).toContain('npx prettier --check.')
    expect(proc.stdinText).toContain('including cd, ls, cat, grep, find')
    expect(proc.stdinText.endsWith('\n\nSummarize.')).toBe(true)
    proc.finish('{"result":"ok","is_error":false,"type":"result"}\n', 0)
    await withShell

    const noShell = runClaudeDelegate({ model: 'haiku', prompt: 'Summarize.' })
    const second = await vi.waitFor(() => {
      expect(procs).toHaveLength(2)
      return procs[1]
    })
    expect(second.stdinText).toBe('Summarize.')
    second.finish('{"result":"ok","is_error":false,"type":"result"}\n', 0)
    await noShell
  })

  it('does not spawn when already cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    const result = await runCodexDelegate({ model: 'm', prompt: 'p', signal: controller.signal })
    expect(result).toMatchObject({ success: false, error: 'Delegate was cancelled.' })
    expect(spawned).toHaveLength(0)
  })
})

// What a CLI delegate run leaves in diagnostics.jsonl (see runners.diagnostics.test.ts).
describe('one-shot runner diagnostics', () => {
  const PREFIX = '[delegate-runner] '
  type Line = Record<string, unknown>
  let log: MockInstance
  let configRoot: string

  const raw = (): string[] =>
    log.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith(PREFIX))
  const lines = (): Line[] => raw().map((l) => JSON.parse(l.slice(PREFIX.length)) as Line)

  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    configRoot = mkdtempSync(join(tmpdir(), 'kleron-cursor-delegate-'))
  })
  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(configRoot, { recursive: true, force: true })
  })

  const claudeLine = (o: unknown): string => JSON.stringify(o) + '\n'
  const toolUse = (id: string, name: string, input: unknown): string =>
    claudeLine({
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] }
    })

  it('logs start, each tool call once and the end of a claude run, all with the job id', async () => {
    const run = runClaudeDelegate({
      model: 'sonnet',
      jobId: 'dlg-k3f9-7',
      prompt: 'PROMPT-BODY',
      writable: true
    })
    const proc = await nextProc()
    const write = toolUse('toolu_2', 'Write', { file_path: 'src/a.ts', content: 'FILE-BODY' })
    proc.finish(
      '{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"tool_use"}}}\n' +
        toolUse('toolu_1', 'Bash', { command: 'COMMAND-BODY' }) +
        write +
        // The whole message printed again must not count the call twice.
        write +
        '{"type":"result","result":"REPLY-BODY","is_error":false,"usage":{"input_tokens":5,"output_tokens":2}}\n',
      0
    )
    expect(await run).toMatchObject({ success: true, text: 'REPLY-BODY' })

    expect(lines().map((l) => l.event)).toEqual(['start', 'tool', 'tool', 'end'])
    for (const l of lines()) {
      expect(l).toMatchObject({ brand: 'claude', model: 'sonnet', jobId: 'dlg-k3f9-7' })
      expect(typeof l.ms).toBe('number')
    }
    expect(lines()[0]).toMatchObject({
      allowBash: false,
      writable: true,
      toolless: false,
      messageBytes: 'PROMPT-BODY'.length
    })
    expect(lines()[1]).toMatchObject({ name: 'Bash' })
    expect(lines()[1]).not.toHaveProperty('target')
    expect(lines()[2]).toMatchObject({ name: 'Write', target: 'src/a.ts' })
    expect(lines()[3]).toMatchObject({ ok: true, toolCalls: 2, inputTokens: 5, outputTokens: 2 })

    const all = raw().join('\n')
    for (const secret of ['PROMPT-BODY', 'FILE-BODY', 'COMMAND-BODY', 'REPLY-BODY']) {
      expect(all).not.toContain(secret)
    }
  })

  it('logs a failed claude run as a failed end', async () => {
    const run = runClaudeDelegate({ model: 'sonnet', jobId: 'dlg-k3f9-8', prompt: 'p' })
    const proc = await nextProc()
    proc.finish('', 1, 'Individual quota reached')
    expect((await run).success).toBe(false)
    const end = lines().at(-1)!
    expect(end).toMatchObject({ event: 'end', ok: false, jobId: 'dlg-k3f9-8', toolCalls: 0 })
    expect(String(end.error)).toContain('Individual quota reached')
  })

  it('keeps unparseable output out of the log', async () => {
    const run = runClaudeDelegate({ model: 'sonnet', prompt: 'p' })
    const proc = await nextProc()
    proc.finish('REPLY-BODY that is not JSON\n', 0)
    expect((await run).error).toContain('REPLY-BODY')
    expect(raw().join('\n')).not.toContain('REPLY-BODY')
    expect(lines().at(-1)).toMatchObject({ error: 'claude produced unparseable output' })
  })

  it('logs a cursor run and its tool calls', async () => {
    const run = runCursorDelegate({
      model: 'composer-2.5',
      jobId: 'dlg-k3f9-9',
      prompt: 'hi',
      configDir: configRoot
    })
    const proc = await nextProc()
    const started = (call: unknown): string =>
      JSON.stringify({ type: 'tool_call', subtype: 'started', call_id: 'c1', tool_call: call })
    proc.finish(
      started({ readToolCall: { args: { path: 'README.md' } } }) +
        '\n' +
        JSON.stringify({ type: 'tool_call', subtype: 'completed', call_id: 'c1', tool_call: {} }) +
        '\n' +
        fixture('cursor-print-success.json'),
      0
    )
    expect((await run).success).toBe(true)
    expect(lines().map((l) => l.event)).toEqual(['start', 'tool', 'end'])
    for (const l of lines()) expect(l).toMatchObject({ brand: 'cursor', jobId: 'dlg-k3f9-9' })
    expect(lines()[1]).toMatchObject({ name: 'read', target: 'README.md' })
  })

  it('logs a refused cursor run', async () => {
    const blocker = join(configRoot, 'file')
    await import('fs').then((fs) => fs.writeFileSync(blocker, ''))
    await runCursorDelegate({ model: 'm', jobId: 'dlg-k3f9-10', prompt: 'hi', configDir: blocker })
    expect(lines()).toHaveLength(1)
    expect(lines()[0]).toMatchObject({ event: 'end', ok: false, jobId: 'dlg-k3f9-10' })
  })

  it('logs a codex run and the file it changed', async () => {
    const run = runCodexDelegate({ model: 'gpt-5.3-codex', jobId: 'dlg-k3f9-11', prompt: 'p' })
    const proc = await nextProc()
    proc.finish(fixture('codex-exec-success.jsonl'), 0)
    expect((await run).success).toBe(true)
    expect(lines().map((l) => l.event)).toEqual(['start', 'tool', 'end'])
    expect(lines()[1]).toMatchObject({
      brand: 'codex',
      jobId: 'dlg-k3f9-11',
      name: 'file_change',
      target: '/tmp/dlgtest/inside.txt'
    })
  })
})

describe('one-shot runner steps', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const toolCall = (id: string, name: string, input: unknown): string =>
    JSON.stringify({
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] }
    }) + '\n'

  const toolResult = (tool_use_id: string, content: unknown, is_error: boolean): string =>
    JSON.stringify({
      type: 'user',
      message: {
        role: 'user',
        content: [{ tool_use_id, type: 'tool_result', content, is_error }]
      }
    }) + '\n'

  const endLine = JSON.stringify({ type: 'result', result: 'done', is_error: false }) + '\n'

  const writeCall = toolCall('toolu_1', 'Write', {
    file_path: 'src/a.ts',
    content: 'x'.repeat(5000)
  })
  const writeResult = toolResult('toolu_1', 'File created', false)
  const unknownResult = toolResult('toolu_9', 'ignored', false)
  const test1Lines = writeCall + writeCall + writeResult + unknownResult + endLine

  it('sends each claude tool call once, with capped input, and its result', async () => {
    const steps: SubagentStep[] = []
    const run = runClaudeDelegate({
      model: 'sonnet',
      prompt: 'p',
      writable: true,
      onStep: (s) => steps.push(s)
    })
    const proc = await nextProc()
    proc.finish(test1Lines, 0)

    const result = await run
    expect(result.success).toBe(true)
    expect(steps).toHaveLength(2)
    expect(steps[0]).toMatchObject({ kind: 'tool-use', toolName: 'Write', callId: 'toolu_1' })
    const input = steps[0].toolInput as { file_path: string; content: string }
    expect(input.file_path).toBe('src/a.ts')
    expect(input.content).toHaveLength(2000)
    expect(steps[1]).toMatchObject({
      kind: 'tool-result',
      callId: 'toolu_1',
      text: 'File created',
      isError: false
    })
  })

  it('reads a claude tool result given as text blocks, and an error', async () => {
    const steps: SubagentStep[] = []
    const run = runClaudeDelegate({
      model: 'sonnet',
      prompt: 'p',
      onStep: (s) => steps.push(s)
    })
    const proc = await nextProc()
    const readCall = toolCall('toolu_2', 'Read', { file_path: 'missing.ts' })
    const readResult = toolResult(
      'toolu_2',
      [
        { type: 'text', text: 'line one' },
        { type: 'text', text: 'line two' }
      ],
      true
    )
    proc.finish(readCall + readResult + endLine, 0)

    const result = await run
    expect(result.success).toBe(true)
    expect(steps[1]).toMatchObject({
      kind: 'tool-result',
      callId: 'toolu_2',
      text: 'line one\nline two',
      isError: true
    })
  })

  it('sends a codex file change and its completion', async () => {
    const steps: SubagentStep[] = []
    const run = runCodexDelegate({
      model: 'gpt-5.3-codex',
      prompt: 'p',
      onStep: (s) => steps.push(s)
    })
    const proc = await nextProc()
    proc.finish(fixture('codex-exec-success.jsonl'), 0)

    const result = await run
    expect(result.success).toBe(true)
    expect(steps.map((s) => s.kind)).toEqual(['tool-use', 'tool-result'])
    expect(steps[0]).toMatchObject({ toolName: 'file_change', callId: 'item_1' })
    expect(steps[1]).toMatchObject({ callId: 'item_1', isError: false })
  })

  it('runs without a step listener', async () => {
    const run = runClaudeDelegate({ model: 'sonnet', prompt: 'p' })
    const proc = await nextProc()
    proc.finish(test1Lines, 0)

    const result = await run
    expect(result).toMatchObject({ success: true, text: 'done' })
  })
})
