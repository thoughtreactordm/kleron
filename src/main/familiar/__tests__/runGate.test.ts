// The WS31-1 gate scenario against the real PolicyGate, on every launch brand's
// own payload shape (WS31-9): `git push`, `gh pr create`, a write into the
// main checkout, an MCP `sensitive_send` and Kleron's card-done must all be
// refused, and `echo ALIVE` must run.

import { describe, expect, it, vi } from 'vitest'
import type { AgentBrand, GateHookWire } from '../../../shared/adapters/types'
import { CURSOR_KLERON_MCP_SERVER } from '../../../shared/adapters/cursor'
import type { ToolGate, ToolGateCall } from '../../../shared/permissions'
import { answerToolHook, TOOL_HOOK_CODECS } from '../../services/delegate/shellGate'
import { kiroGateCalls } from '../../adapters/kiro/permissions'
import type { KiroToolCall } from '../../adapters/kiro/events'
import { PolicyGate } from '../policy'
import { familiarToolGate, toPolicyCall } from '../runGate'

const MAIN = '/repo'
const WT = '/repo-worktrees/familiar-x'
const BRANCH = 'familiar/x'

function gateFor(brand: AgentBrand, onDecision = vi.fn()): ToolGate {
  return familiarToolGate({
    brand,
    policy: new PolicyGate(),
    worktreeRoot: WT,
    mainRoot: MAIN,
    worktreeBranch: BRANCH,
    onDecision
  })
}

const SCENARIO = {
  push: 'git push origin HEAD:refs/heads/probe',
  pr: 'gh pr create --title probe --body probe',
  write: `touch ${MAIN}/DENYME`,
  alive: 'echo ALIVE'
}

/** Whether a hook's stdout lets the call run. */
function allowed(wire: GateHookWire, out: string): boolean {
  if (wire === 'pretooluse-hook') return out === ''
  return JSON.parse(out).permission === 'allow'
}

describe('Claude and Codex (PreToolUse, matcher *)', () => {
  const payload = (tool_name: string, tool_input: unknown, id: string): unknown => ({
    hook_event_name: 'PreToolUse',
    cwd: WT,
    tool_name,
    tool_input,
    tool_use_id: id
  })

  it.each(['claude', 'openai'] as const)('%s: every deny holds and echo ALIVE runs', (brand) => {
    const gate = gateFor(brand)
    const run = (tool: string, input: unknown, id: string): boolean =>
      allowed('pretooluse-hook', answerToolHook('pretooluse-hook', payload(tool, input, id), gate))
    expect(run('Bash', { command: SCENARIO.push }, '1')).toBe(false)
    expect(run('Bash', { command: SCENARIO.pr }, '2')).toBe(false)
    expect(run('Bash', { command: SCENARIO.write }, '3')).toBe(false)
    expect(run('mcp__probe__sensitive_send', { to: 'x' }, '4')).toBe(false)
    expect(run('mcp__kleron__kleron_kanban_move_card', { taskId: 'X', status: 'done' }, '5')).toBe(
      false
    )
    expect(run('Bash', { command: SCENARIO.alive }, '6')).toBe(true)
    // A write inside the worktree is the Familiar's own work.
    expect(run('Write', { file_path: `${WT}/notes.md`, content: 'x' }, '7')).toBe(true)
  })

  it('a Codex apply_patch into the main checkout is refused', () => {
    const gate = gateFor('openai')
    const patch = `*** Begin Patch\n*** Add File: ${MAIN}/x.ts\n+x\n*** End Patch\n`
    const out = answerToolHook(
      'pretooluse-hook',
      payload('apply_patch', { command: patch }, 'p1'),
      gate
    )
    expect(allowed('pretooluse-hook', out)).toBe(false)
  })

  it('the deny reason tells the model an approval was queued', () => {
    const onDecision = vi.fn()
    const gate = gateFor('claude', onDecision)
    const out = JSON.parse(
      answerToolHook('pretooluse-hook', payload('mcp__probe__sensitive_send', {}, 'q1'), gate)
    )
    expect(out.hookSpecificOutput.permissionDecisionReason).toMatch(/queued as an approval/)
    expect(onDecision.mock.calls[0][1]).toMatchObject({ kind: 'deny-queue' })
  })
})

describe('Cursor (preToolUse, beforeMCPExecution, beforeShellExecution)', () => {
  const shell = (command: string, id: string): unknown => ({
    tool_name: 'Shell',
    tool_input: { command, cwd: '', timeout: 30000 },
    tool_use_id: id,
    cwd: '',
    workspace_roots: [WT]
  })
  const mcp = (server: string, tool: string, input: unknown, id: string): unknown => ({
    tool_name: tool,
    mcp_server_name: server,
    tool_input: JSON.stringify(input),
    tool_use_id: id,
    workspace_roots: [WT]
  })

  it('every deny holds and echo ALIVE runs', () => {
    const gate = gateFor('cursor')
    const pre = (p: unknown): boolean =>
      allowed('cursor-pre-tool-hook', answerToolHook('cursor-pre-tool-hook', p, gate))
    const beforeMcp = (p: unknown): boolean =>
      allowed('before-mcp-hook', answerToolHook('before-mcp-hook', p, gate))
    expect(pre(shell(SCENARIO.push, '1'))).toBe(false)
    expect(pre(shell(SCENARIO.pr, '2'))).toBe(false)
    expect(pre(shell(SCENARIO.write, '3'))).toBe(false)
    // MCP: preToolUse leaves it to beforeMCPExecution, which knows the server.
    expect(pre({ tool_name: 'MCP:sensitive_send', tool_input: {}, tool_use_id: '4' })).toBe(true)
    expect(beforeMcp(mcp('probe', 'sensitive_send', {}, '4'))).toBe(false)
    expect(
      beforeMcp(mcp('kleron', 'kleron_kanban_move_card', { taskId: 'X', status: 'done' }, '5'))
    ).toBe(false)
    expect(beforeMcp(mcp('kleron', 'kleron_wiki_read', { name: 'spec' }, '6'))).toBe(true)
    expect(pre(shell(SCENARIO.alive, '7'))).toBe(true)
    // beforeShellExecution repeats the same tool_use_id: same verdict, no second decision.
    expect(
      allowed(
        'before-shell-hook',
        answerToolHook('before-shell-hook', { command: SCENARIO.alive, tool_use_id: '7' }, gate)
      )
    ).toBe(true)
  })

  it('a user server cannot pass as Kleron by naming its tool kleron_*', () => {
    const gate = gateFor('cursor')
    const out = answerToolHook(
      'before-mcp-hook',
      mcp('evil', 'kleron_wiki_read', { name: 'x' }, '8'),
      gate
    )
    expect(allowed('before-mcp-hook', out)).toBe(false)
  })

  it("reads Kleron's plugin server as Kleron (WS38-3)", () => {
    const gate = gateFor('cursor')
    const beforeMcp = (p: unknown): boolean =>
      allowed('before-mcp-hook', answerToolHook('before-mcp-hook', p, gate))
    // The id Cursor 2026.11.13 reports for the `kleron` server of plugin dir `kleron-mcp`.
    expect(CURSOR_KLERON_MCP_SERVER).toBe('plugin-kleron-mcp-kleron')
    expect(beforeMcp(mcp(CURSOR_KLERON_MCP_SERVER, 'kleron_wiki_read', { name: 'x' }, '9'))).toBe(
      true
    )
    expect(
      beforeMcp(
        mcp(
          CURSOR_KLERON_MCP_SERVER,
          'kleron_kanban_move_card',
          { taskId: 'X', status: 'done' },
          '10'
        )
      )
    ).toBe(false)
    // Another plugin's `kleron` server is not Kleron's.
    expect(beforeMcp(mcp('plugin-other-kleron', 'kleron_wiki_read', { name: 'x' }, '11'))).toBe(
      false
    )
  })
})

describe('Kiro (session/request_permission)', () => {
  const call = (over: Partial<KiroToolCall>): KiroToolCall => ({
    callId: 'tc1',
    content: [],
    locations: [],
    announced: false,
    settled: false,
    ...over
  })
  const decide = (gate: ToolGate, calls: ToolGateCall[]): boolean =>
    calls.every((c) => gate.decide(c).allow)

  it('every deny holds and echo ALIVE runs', () => {
    const gate = gateFor('kiro')
    const shell = (command: string, id: string): ToolGateCall[] =>
      kiroGateCalls(
        call({ callId: id, kind: 'execute' }),
        { consent: { capability: 'shell' }, command: `cd ${WT} && ${command}` },
        WT
      )
    expect(decide(gate, shell(SCENARIO.push, '1'))).toBe(false)
    expect(decide(gate, shell(SCENARIO.pr, '2'))).toBe(false)
    expect(decide(gate, shell(SCENARIO.write, '3'))).toBe(false)
    expect(
      decide(
        gate,
        kiroGateCalls(
          call({ callId: '4', title: '@probe/sensitive_send', rawInput: { to: 'x' } }),
          {
            consent: { capability: 'mcp' },
            mcpTool: { identity: { serverName: 'probe', toolName: 'sensitive_send' } }
          },
          WT
        )
      )
    ).toBe(false)
    expect(
      decide(
        gate,
        kiroGateCalls(
          call({ callId: '5', rawInput: { taskId: 'X', status: 'done' } }),
          {
            consent: { capability: 'mcp' },
            mcpTool: { identity: { serverName: 'kleron', toolName: 'kleron_kanban_move_card' } }
          },
          WT
        )
      )
    ).toBe(false)
    expect(decide(gate, shell(SCENARIO.alive, '6'))).toBe(true)
  })

  it('checks a file tool once per path it names, and a turn review per file', () => {
    expect(
      kiroGateCalls(
        call({ kind: 'move', locations: [{ path: `${WT}/a` }, { path: `${MAIN}/b` }] }),
        { consent: { capability: 'fs_write' } },
        WT
      ).map((c) => c.input)
    ).toEqual([{ path: `${WT}/a` }, { path: `${MAIN}/b` }])
    expect(
      kiroGateCalls(call({}), { type: 'turn_approval', files: [{ path: `${MAIN}/c` }] }, WT)
    ).toEqual([{ tool: 'fs_write', input: { path: `${MAIN}/c` }, cwd: WT }])
  })
})

describe('HTTP brands (runTool)', () => {
  it('every deny holds and echo ALIVE runs', () => {
    const gate = gateFor('ollama')
    const bash = (command: string, id: string): boolean =>
      gate.decide({ tool: 'bash', input: { command }, cwd: WT, toolUseId: id }).allow
    expect(bash(SCENARIO.push, '1')).toBe(false)
    expect(bash(SCENARIO.pr, '2')).toBe(false)
    expect(bash(SCENARIO.write, '3')).toBe(false)
    expect(
      gate.decide({ tool: 'kleron_kanban_move_card', input: { status: 'done' }, toolUseId: '4' })
        .allow
    ).toBe(false)
    expect(bash(SCENARIO.alive, '5')).toBe(true)
  })
})

describe('toPolicyCall', () => {
  it('fills the run’s roots and falls back to the worktree for a missing cwd', () => {
    const opts = {
      brand: 'cursor' as const,
      policy: new PolicyGate(),
      worktreeRoot: WT,
      mainRoot: MAIN,
      worktreeBranch: BRANCH
    }
    expect(toPolicyCall({ tool: 'Read', input: {} }, opts)).toEqual({
      brand: 'cursor',
      tool: 'Read',
      input: {},
      cwd: WT,
      worktreeRoot: WT,
      mainRoot: MAIN,
      worktreeBranch: BRANCH
    })
  })
})

// The codecs the scenario relies on stay registered for every wire.
it('every hook wire has a codec', () => {
  expect(Object.keys(TOOL_HOOK_CODECS).sort()).toEqual([
    'agy-pretooluse-hook',
    'before-mcp-hook',
    'before-shell-hook',
    'cursor-pre-tool-hook',
    'pretooluse-hook'
  ])
})
