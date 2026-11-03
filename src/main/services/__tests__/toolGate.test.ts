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
import {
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

  function runHook(wire: GateHookWire, payload: unknown, gateUrl: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const env: NodeJS.ProcessEnv = { ...process.env, [SHELL_GATE_URL_ENV]: gateUrl }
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

  it.each([
    ['a 500', '/500'],
    ['a closed gate (401)', '/closed']
  ])('prints the refusal on %s', async (_label, path) => {
    for (const wire of ['pretooluse-hook', 'cursor-pre-tool-hook'] as const) {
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
