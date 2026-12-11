// The Familiar tool gate's transport and ledger (WS31-9): the tool-scope hook
// codecs (payloads captured live from Claude, Codex 0.153 and Cursor
// 2026.10.22 on 2026-10-24/25), the relay script failing closed on every gate
// failure, and the ledger that catches a hook that never fired.

import { spawn } from 'child_process'
import { createServer, type Server } from 'http'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GateHookWire } from '../../../shared/adapters/types'
import type { ToolGate, ToolGateCall } from '../../../shared/permissions'
import type { PermissionRequest } from '../../../shared/streamEvents'
import { hardLineVerdict } from '../../familiar/squad/hardLines'
import {
  AGY_HOOK_PASS,
  agyHookAnswer,
  answerToolHook,
  GATE_WIRE_HEADER,
  SHELL_GATE_URL_ENV,
  shellHookCommand,
  shellHookRefusal,
  shellHookScriptSource,
  TOOL_HOOK_CODECS
} from '../delegate/shellGate'
import {
  createToolGate,
  gatedRunPromptNote,
  ledgerFor,
  toolGatePermissionHandler
} from '../toolGate'

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

/** A gate that records what it saw and denies anything mentioning DENYME. */
function recordingGate(): ToolGate & { seen: ToolGateCall[] } {
  const seen: ToolGateCall[] = []
  const gate = createToolGate((call) => {
    seen.push(call)
    return JSON.stringify(call.input).includes('DENYME')
      ? { allow: false, reason: 'Denied: DENYME' }
      : { allow: true, reason: 'Allowed (read).' }
  }, 'ids')
  return Object.assign(gate, { seen })
}

const claudePayload = (tool_name: string, tool_input: unknown, extra = {}): unknown => ({
  session_id: 's',
  hook_event_name: 'PreToolUse',
  cwd: '/wt',
  permission_mode: 'default',
  tool_name,
  tool_input,
  tool_use_id: 'toolu_1',
  ...extra
})

/** A live agy `PreToolUse` stdin (WS40-8 probe), trimmed. */
const agyPayload = (name: string, args: unknown, id = 'tc-1'): unknown => ({
  hookEventName: 'PreToolUse',
  toolCall: { id, name, args },
  cwd: '/wt',
  conversationId: 'acp-session-1',
  stepIdx: 3,
  modelName: 'gemini-3-pro',
  workspacePaths: ['/wt'],
  transcriptPath: '/tmp/t.jsonl',
  lastUserInput: 'do it'
})

describe('tool hook codecs', () => {
  it('maps a Claude or Codex PreToolUse payload, MCP identity included', () => {
    const input = TOOL_HOOK_CODECS['pretooluse-hook'].parse(
      claudePayload(
        'mcp__claude_ai_Gmail__send_message',
        { to: 'a@b' },
        { mcp_server: { name: 'claude.ai Gmail', source: 'claudeai' } }
      )
    )
    expect(input).toEqual({
      kind: 'tool',
      call: {
        tool: 'mcp__claude_ai_Gmail__send_message',
        input: { to: 'a@b' },
        mcp: { server: 'claude.ai Gmail', tool: 'send_message' },
        cwd: '/wt',
        toolUseId: 'toolu_1'
      }
    })
    // Codex: `exec-…` ids, no mcp_server.
    const codex = TOOL_HOOK_CODECS['pretooluse-hook'].parse(
      claudePayload('Bash', { command: 'echo hi' }, { tool_use_id: 'exec-1' })
    )
    expect(codex).toMatchObject({ call: { tool: 'Bash', toolUseId: 'exec-1' } })
  })

  it("defers Cursor's MCP calls from preToolUse to beforeMCPExecution", () => {
    const pre = TOOL_HOOK_CODECS['cursor-pre-tool-hook']
    expect(pre.parse({ tool_name: 'MCP:sensitive_send', tool_input: {} })).toEqual({
      kind: 'pass'
    })
    expect(
      pre.parse({
        tool_name: 'Shell',
        tool_input: { command: 'echo PROBE1', cwd: '', timeout: 30000 },
        tool_use_id: 'u1',
        cwd: '',
        workspace_roots: ['/wt']
      })
    ).toEqual({
      kind: 'tool',
      call: {
        tool: 'Shell',
        input: { command: 'echo PROBE1', cwd: '', timeout: 30000 },
        cwd: '/wt',
        toolUseId: 'u1'
      }
    })
    const mcp = TOOL_HOOK_CODECS['before-mcp-hook'].parse({
      tool_name: 'kleron_kanban_move_card',
      mcp_server_name: 'kleron',
      tool_input: '{"taskId":"X","status":"done"}',
      tool_use_id: 'u2',
      workspace_roots: ['/wt']
    })
    expect(mcp).toEqual({
      kind: 'tool',
      call: {
        tool: 'kleron_kanban_move_card',
        input: { taskId: 'X', status: 'done' },
        mcp: { server: 'kleron', tool: 'kleron_kanban_move_card' },
        cwd: '/wt',
        toolUseId: 'u2'
      }
    })
  })

  it.each([
    ['read_file', { Path: '/wt/notes.txt' }, { tool: 'read', input: { path: '/wt/notes.txt' } }],
    [
      'write_file',
      { Path: '/wt/new.txt', Content: 'hello' },
      { tool: 'fs_write', input: { path: '/wt/new.txt' } }
    ],
    [
      'edit_file',
      { Path: '/wt/notes.txt', Target: 'a', Replacement: 'b' },
      { tool: 'fs_write', input: { path: '/wt/notes.txt' } }
    ],
    [
      'run_command',
      { CommandLine: 'echo shell-ok', WaitMsBeforeAsync: 500, toolSummary: 'echo' },
      { tool: 'shell', input: { command: 'echo shell-ok' } }
    ],
    [
      'run_command',
      { CommandLine: 'ls', Cwd: '/wt/sub' },
      { tool: 'shell', input: { command: 'ls' }, cwd: '/wt/sub' }
    ],
    [
      'mcp_kleron_kleron_wiki_read',
      { slug: 'x', toolSummary: 'read' },
      {
        tool: 'kleron_wiki_read',
        input: { slug: 'x' },
        mcp: { server: 'kleron', tool: 'kleron_wiki_read' }
      }
    ],
    [
      'mcp_probe_probe_echo',
      { text: 'alpha' },
      { tool: 'probe_echo', input: { text: 'alpha' }, mcp: { server: 'probe', tool: 'probe_echo' } }
    ],
    [
      'call_mcp_tool',
      { ServerName: 'kleron', ToolName: 'kleron_wiki_read', Arguments: { name: 'spec-hub' } },
      {
        tool: 'kleron_wiki_read',
        input: { name: 'spec-hub' },
        mcp: { server: 'kleron', tool: 'kleron_wiki_read' }
      }
    ]
  ] as const)(
    'maps an agy %s call onto the names its ACP permission requests get',
    (name, args, want) => {
      expect(TOOL_HOOK_CODECS['agy-pretooluse-hook'].parse(agyPayload(name, args))).toEqual({
        kind: 'tool',
        call: { cwd: '/wt', ...want, toolUseId: 'tc-1', sessionId: 'acp-session-1' }
      })
    }
  )

  it("holds the squad's hard lines on agy's write and shell calls", () => {
    const lines = { familiar: 'pip', worktree: '/wt', protectedPaths: ['/wt/.kleron'] }
    const gate = createToolGate((call) => hardLineVerdict(call, lines), ledgerFor('antigravity'))
    const write = answerToolHook(
      'agy-pretooluse-hook',
      agyPayload('write_file', { Path: '/wt/.kleron/squad.json', Content: 'x' }),
      gate
    )
    expect(JSON.parse(write)).toMatchObject({ decision: 'deny' })
    expect(JSON.parse(write).reason).toMatch(/squad hard line/)
    const push = answerToolHook(
      'agy-pretooluse-hook',
      agyPayload('run_command', { CommandLine: 'git push origin main' }, 'tc-2'),
      gate
    )
    expect(JSON.parse(push)).toMatchObject({ decision: 'deny' })
    const fine = answerToolHook(
      'agy-pretooluse-hook',
      agyPayload('write_file', { Path: '/wt/src/a.ts', Content: 'x' }, 'tc-3'),
      gate
    )
    expect(JSON.parse(fine)).toEqual({ decision: 'ask' })
  })

  it("gives agy's later permission request for the same call the hook's verdict", () => {
    let decisions = 0
    const gate = createToolGate(() => {
      decisions++
      return { allow: true, reason: 'ok' }
    }, ledgerFor('antigravity'))
    answerToolHook(
      'agy-pretooluse-hook',
      agyPayload('write_file', { Path: '/wt/a' }, 'call_1'),
      gate
    )
    // What acpGateCalls hands the gate for agy's request_permission on that call.
    gate.decide({ tool: 'fs_write', input: { path: '/wt/a' }, cwd: '/wt', toolUseId: 'call_1' })
    expect(decisions).toBe(1)
  })

  it("answers agy's dialect: a deny with its reason, never {} (which agy reads as a deny)", () => {
    const gate = recordingGate()
    const allow = answerToolHook(
      'agy-pretooluse-hook',
      agyPayload('read_file', { Path: 'a' }),
      gate
    )
    // An allow defers to agy's own policy, like Claude's silence.
    expect(JSON.parse(allow)).toEqual({ decision: 'ask' })
    const deny = answerToolHook(
      'agy-pretooluse-hook',
      agyPayload('write_file', { Path: 'DENYME', Content: 'x' }),
      gate
    )
    expect(JSON.parse(deny)).toEqual({ decision: 'deny', reason: 'Denied: DENYME' })
    const codec = TOOL_HOOK_CODECS['agy-pretooluse-hook']
    for (const out of [allow, deny, codec.pass, AGY_HOOK_PASS]) {
      expect(out).not.toBe('{}')
      expect(JSON.parse(out).decision).toMatch(/^(allow|deny|ask|force_ask)$/)
    }
    expect(JSON.parse(agyHookAnswer('force_ask'))).toEqual({ decision: 'force_ask' })
  })

  it.each([
    ['agy-pretooluse-hook', { toolCall: { args: {} } }],
    ['agy-pretooluse-hook', { hookEventName: 'PreToolUse' }],
    ['pretooluse-hook', { tool_input: {} }],
    ['cursor-pre-tool-hook', {}],
    ['before-shell-hook', { command: '' }],
    ['before-mcp-hook', { tool_name: 'x', mcp_server_name: 's', tool_input: '{not json' }],
    ['before-mcp-hook', { tool_name: 'x' }]
  ] as [GateHookWire, unknown][])('refuses an unreadable %s payload', (wire, payload) => {
    expect(answerToolHook(wire, payload, recordingGate())).toBe(
      TOOL_HOOK_CODECS[wire].format({
        allow: false,
        reason: 'Refused: the tool call could not be read from the hook payload.'
      })
    )
  })

  it('answers in each dialect: silence or a deny for PreToolUse, a permission for Cursor', () => {
    const gate = recordingGate()
    expect(answerToolHook('pretooluse-hook', claudePayload('Read', { file_path: 'a' }), gate)).toBe(
      ''
    )
    const deny = JSON.parse(
      answerToolHook(
        'pretooluse-hook',
        claudePayload('Bash', { command: 'touch DENYME' }, { tool_use_id: 'toolu_2' }),
        gate
      )
    )
    expect(deny.hookSpecificOutput).toEqual({
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'Denied: DENYME'
    })
    const cursor = JSON.parse(
      answerToolHook('before-shell-hook', { command: 'touch DENYME', tool_use_id: 'u3' }, gate)
    )
    expect(cursor).toEqual({
      permission: 'deny',
      user_message: 'Denied: DENYME',
      agent_message: 'Denied: DENYME'
    })
  })

  it('refuses when the gate throws', () => {
    const gate: ToolGate = {
      decide: () => {
        throw new Error('store locked')
      },
      covers: () => true
    }
    const out = JSON.parse(answerToolHook('pretooluse-hook', claudePayload('Read', {}), gate))
    expect(out.hookSpecificOutput.permissionDecision).toBe('deny')
    expect(out.hookSpecificOutput.permissionDecisionReason).toContain('store locked')
  })
})

describe('the ledger', () => {
  it('decides a tool-use id once, so paired hooks and can_use_tool spend nothing twice', () => {
    const decide = vi.fn(() => ({ allow: true, reason: 'ok' }))
    const gate = createToolGate(decide, 'ids')
    gate.decide({ tool: 'Shell', input: { command: 'ls' }, toolUseId: 'u1' })
    gate.decide({ tool: 'Shell', input: { command: 'ls' }, toolUseId: 'u1' })
    expect(decide).toHaveBeenCalledTimes(1)
  })

  it('turns a throwing decide into a deny', () => {
    const gate = createToolGate(() => {
      throw new Error('boom')
    }, 'ids')
    expect(gate.decide({ tool: 'Read', input: {} })).toEqual({
      allow: false,
      reason: "Refused: Kleron's policy gate failed (boom)."
    })
  })

  it('ids: a finished tool must carry a decided id', () => {
    const gate = createToolGate(() => ({ allow: true, reason: 'ok' }), 'ids')
    gate.decide({ tool: 'Bash', input: {}, toolUseId: 'toolu_1' })
    expect(gate.covers('toolu_1')).toBe(true)
    expect(gate.covers('toolu_2')).toBe(false)
    expect(gate.covers(undefined)).toBe(false)
  })

  it('count: finished tools may never outnumber distinct decided calls', () => {
    const gate = createToolGate(() => ({ allow: true, reason: 'ok' }), 'count')
    // Cursor's preToolUse and beforeShellExecution share one id: one call.
    gate.decide({ tool: 'Shell', input: {}, toolUseId: 'u1' })
    gate.decide({ tool: 'Shell', input: {}, toolUseId: 'u1' })
    expect(gate.covers('call-a')).toBe(true)
    expect(gate.covers('call-b')).toBe(false)
  })

  it("decides each tool under one id: Cursor's edit hooks as Read, then as Write", () => {
    // Live on 2026.10.22: the Read's allow once came back for the Write.
    const gate = createToolGate(
      (call) =>
        call.tool === 'Write'
          ? { allow: false, reason: 'Not run: outside the worktree' }
          : { allow: true, reason: 'Allowed (read).' },
      'count',
      'cursor'
    )
    const id = 'call-1\nfc_1_0'
    const input = { file_path: '/main/WRITEME.txt' }
    expect(gate.decide({ tool: 'Read', input, toolUseId: id }).allow).toBe(true)
    expect(gate.decide({ tool: 'Write', input, toolUseId: id }).allow).toBe(false)
    // Still one call for the ledger.
    expect(gate.covers('call-1')).toBe(true)
    expect(gate.covers('call-2')).toBe(false)
  })

  it("count: Cursor's getMcpTools schema lookup fires no hook and isn't counted", () => {
    const gate = createToolGate(() => ({ allow: true, reason: 'ok' }), 'count', 'cursor')
    expect(gate.covers('call-0', 'getMcpTools')).toBe(true)
    expect(gate.covers('call-1', 'shell')).toBe(false)
    // Only Cursor's: another brand's tool of that name still counts.
    const codex = createToolGate(() => ({ allow: true, reason: 'ok' }), 'count', 'openai')
    expect(codex.covers('item_0', 'getMcpTools')).toBe(false)
  })

  it('none: an in-process gate has no hook to go missing', () => {
    expect(createToolGate(() => ({ allow: true, reason: '' }), 'none').covers(undefined)).toBe(true)
  })

  it('picks the ledger per brand', () => {
    expect(ledgerFor('claude')).toBe('ids')
    expect(ledgerFor('openai')).toBe('count')
    expect(ledgerFor('cursor')).toBe('count')
    expect(ledgerFor('kiro')).toBe('none')
    expect(ledgerFor('ollama')).toBe('none')
  })

  it('only Kiro needs the rejection note', () => {
    expect(gatedRunPromptNote('kiro')).toMatch(/queued for the owner’s approval/)
    expect(gatedRunPromptNote('claude')).toBeUndefined()
  })
})

describe("Claude's can_use_tool backup", () => {
  const request = (toolUseId: string, command: string): PermissionRequest => ({
    requestId: 'r1',
    toolName: 'Bash',
    toolInput: { command },
    toolUseId
  })
  const signal = new AbortController().signal

  it('returns the hook’s verdict for the same tool-use id', async () => {
    const decide = vi.fn((call: ToolGateCall) =>
      JSON.stringify(call.input).includes('DENYME')
        ? { allow: false, reason: 'no' }
        : { allow: true, reason: 'ok' }
    )
    const gate = createToolGate(decide, 'ids')
    gate.decide({ tool: 'Bash', input: { command: 'ls' }, toolUseId: 'toolu_1' })
    const handler = toolGatePermissionHandler(gate, '/wt')
    expect(
      await handler({ conversationId: 'c', request: request('toolu_1', 'ls'), signal })
    ).toEqual({ requestId: 'r1', behavior: 'allow', updatedInput: { command: 'ls' } })
    expect(decide).toHaveBeenCalledTimes(1)
  })

  it('decides a request the hook never saw, and denies with the reason', async () => {
    const gate = recordingGate()
    const handler = toolGatePermissionHandler(gate, '/wt')
    expect(
      await handler({ conversationId: 'c', request: request('toolu_9', 'touch DENYME'), signal })
    ).toEqual({ requestId: 'r1', behavior: 'deny', message: 'Denied: DENYME' })
    expect(gate.seen[0]).toMatchObject({ tool: 'Bash', cwd: '/wt', toolUseId: 'toolu_9' })
  })
})

describe('the relay script fails closed', () => {
  let server: Server
  let base = ''
  const wires: string[] = []
  const scriptPath = join(mkdtempSync(join(tmpdir(), 'kleron-tool-gate-')), 'shell-gate.cjs')
  const gate = recordingGate()

  beforeAll(async () => {
    writeFileSync(scriptPath, shellHookScriptSource())
    server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        const wire = req.headers[GATE_WIRE_HEADER] as GateHookWire
        wires.push(wire)
        if (req.url === '/500') return void res.writeHead(500).end('oops')
        if (req.url === '/closed') return void res.writeHead(401).end()
        if (req.url === '/hang') return // never answers
        res.end(answerToolHook(wire, JSON.parse(Buffer.concat(chunks).toString()), gate))
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const address = server.address()
    base = typeof address === 'object' && address ? `http://127.0.0.1:${address.port}` : ''
  })
  afterAll(() => {
    server.closeAllConnections()
    return new Promise<void>((r) => server.close(() => r()))
  })

  /** `gateUrl` undefined leaves the variable unset, as in the user's own CLI. */
  function runHook(wire: GateHookWire, payload: unknown, gateUrl?: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const env: NodeJS.ProcessEnv = { ...process.env, [SHELL_GATE_URL_ENV]: gateUrl }
      if (gateUrl === undefined) delete env[SHELL_GATE_URL_ENV]
      delete env.ELECTRON_RUN_AS_NODE
      const child = spawn(shellHookCommand(process.execPath, scriptPath, wire), {
        shell: true,
        env
      })
      let out = ''
      child.stdout.on('data', (c: Buffer) => (out += c.toString()))
      child.on('error', reject)
      child.on('close', () => resolve(out))
      child.stdin.end(JSON.stringify(payload))
    })
  }

  it('names its wire, so one route serves all of a spawn’s hooks', async () => {
    const out = await runHook(
      'before-mcp-hook',
      {
        tool_name: 'sensitive_send',
        mcp_server_name: 'probe',
        tool_input: '{"to":"DENYME"}',
        tool_use_id: 'u7'
      },
      `${base}/ok`
    )
    expect(wires.at(-1)).toBe('before-mcp-hook')
    expect(JSON.parse(out).permission).toBe('deny')
  })

  it("relays agy's payload and prints the gate's answer", async () => {
    const deny = await runHook(
      'agy-pretooluse-hook',
      agyPayload('edit_file', { Path: 'DENYME', Target: 'a', Replacement: 'b' }),
      `${base}/ok`
    )
    expect(wires.at(-1)).toBe('agy-pretooluse-hook')
    expect(JSON.parse(deny)).toEqual({ decision: 'deny', reason: 'Denied: DENYME' })
  })

  it("answers ask for agy when the gate variable is unset (the user's own agy)", async () => {
    const before = wires.length
    expect(await runHook('agy-pretooluse-hook', agyPayload('write_file', {}))).toBe(AGY_HOOK_PASS)
    expect(wires.length).toBe(before)
  })

  it.each(['agy-pretooluse-hook', 'pretooluse-hook'] as const)(
    'still refuses %s when the gate variable is set but empty (the preflight)',
    async (wire) => {
      expect(await runHook(wire, agyPayload('write_file', {}), '')).toBe(shellHookRefusal(wire))
    }
  )

  it.each([
    ['a 500', '/500'],
    ['a closed gate (401)', '/closed']
  ])('prints the refusal on %s', async (_label, path) => {
    for (const wire of [
      'pretooluse-hook',
      'cursor-pre-tool-hook',
      'agy-pretooluse-hook'
    ] as const) {
      expect(await runHook(wire, claudePayload('Read', {}), `${base}${path}`)).toBe(
        shellHookRefusal(wire)
      )
    }
  })

  it('prints the refusal when the gate never answers (10 s deadline)', async () => {
    const started = Date.now()
    expect(await runHook('pretooluse-hook', claudePayload('Read', {}), `${base}/hang`)).toBe(
      shellHookRefusal('pretooluse-hook')
    )
    expect(Date.now() - started).toBeLessThan(15_000)
  }, 20_000)

  it('prints the refusal on an uncaught error in the script', async () => {
    // An unparseable URL makes `http.request` throw inside the stdin handler.
    expect(await runHook('before-shell-hook', { command: 'ls' }, 'not a url')).toBe(
      shellHookRefusal('before-shell-hook')
    )
  })
})
