// ---------------------------------------------------------------------------
// WS9-27: Agents-panel tool counts. `tallyToolEvent` must match a hand count
// of recorded Claude, Codex, and Kiro lines — one call per distinct callId
// across tool-use / file-edit / shell-cmd / tool-result, one error per
// distinct callId whose tool-result has isError. Events with no callId count
// only as a tool-result (Codex). The numbers below are read off the raw
// lines, not derived from the parser output.
// ---------------------------------------------------------------------------

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'
import { createToolTally, tallyToolEvent, type ToolTally } from '../../../shared/agents/runActivity'
import { CodexParser } from '../CodexParserService'
import {
  createKiroEventState,
  normalizeKiroUpdate,
  settleKiroTurn,
  type KiroEvent,
  type KiroUpdate
} from '../../adapters/kiro/__tests__/kiroAcp'
import { kiroMeta, type KiroUpdateMeta } from '../../adapters/kiro/types'
import { loadFixture, wireMessages } from '../../adapters/kiro/__tests__/fixtures'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser: AgentParser } = await import('../ClaudeStreamParser')

function fold(events: Array<Pick<StreamEvent, 'type' | 'callId' | 'isError'>>): ToolTally {
  const tally = createToolTally()
  for (const event of events) tallyToolEvent(tally, event)
  return tally
}

/**
 * Replay a Kiro fixture the way `events.test.ts` feeds `events.ts`: replayed
 * updates dropped, transcript only inside a `session/prompt`, and the prompt
 * response settling the turn.
 */
const KIRO_TRANSCRIPT = new Set([
  'user_message_chunk',
  'agent_message_chunk',
  'agent_thought_chunk',
  'tool_call',
  'tool_call_update',
  'plan'
])

function replayKiro(name: string): KiroEvent[] {
  const state = createKiroEventState()
  const events: KiroEvent[] = []
  const prompts = new Set<unknown>()
  let turn: KiroEvent[] | null = null
  let cwd = '/'
  for (const { dir, msg } of wireMessages(loadFixture(name))) {
    if (dir === 'client') {
      if (msg.method === 'session/new' || msg.method === 'session/load') {
        cwd = String((msg.params as { cwd: string }).cwd)
      }
      if (msg.method === 'session/prompt') {
        prompts.add(msg.id)
        turn = []
      }
      continue
    }
    if (msg.method === 'session/update') {
      const update = (msg.params as { update: KiroUpdate }).update
      if (kiroMeta<KiroUpdateMeta>(update)?.replay === true) continue
      if (!turn && KIRO_TRANSCRIPT.has(update.sessionUpdate)) continue
      const out = normalizeKiroUpdate(update, state, { cwd })
      events.push(...out)
      turn?.push(...out)
    } else if (!msg.method && msg.id != null && prompts.has(msg.id) && turn) {
      const out = settleKiroTurn(state)
      events.push(...out)
      turn.push(...out)
      turn = null
    }
  }
  return events
}

describe('tallyToolEvent on recorded fixtures (WS9-27)', () => {
  /** Replay a recorded stream through a parser and collect what it emits. */
  function parse(
    Parser: typeof AgentParser | typeof CodexParser,
    label: string,
    fixture: string
  ): StreamEvent[] {
    const events: StreamEvent[] = []
    const parser = new Parser(
      'stream:conv1',
      label,
      (e: StreamEvent) => events.push(e),
      () => {},
      () => {},
      'stream-session'
    )
    parser.feed(readFileSync(join(__dirname, 'fixtures', fixture), 'utf-8'))
    return events
  }

  it('counts Claude tool calls in claude-tool-calls.ndjson', () => {
    const tally = fold(parse(AgentParser, 'Claude', 'claude-tool-calls.ndjson'))
    // Three tool_use blocks: toolu_01F3Uydyrhe5WjiXxr27vGAn (Read),
    // toolu_019K7BEPMMWAu1zW5SWe7yTa (Bash `ls does-not-exist`, is_error true)
    // and toolu_01RVxXsy6dfvEobnvzLaQ9CB (Bash `echo ok`), each with a result.
    // → 3 calls, 1 error.
    expect(tally.calls).toBe(3)
    expect(tally.errors).toBe(1)
  })

  it('counts Codex tool calls in codex-tool-calls.jsonl', () => {
    const tally = fold(parse(CodexParser, 'Codex', 'codex-tool-calls.jsonl'))
    // Codex sets no callId, so only completed results count. Three
    // command_execution items complete: item_1 `cat notes.txt` (exit 0),
    // item_2 `ls does-not-exist` (exit 2) and item_3 `echo ok` (exit 0). Their
    // item.started lines and the agent_message items add nothing.
    // → 3 calls, 1 error.
    expect(tally.calls).toBe(3)
    expect(tally.errors).toBe(1)
  })

  it('counts Kiro tool calls in permission-reject.ndjson', () => {
    const tally = fold(replayKiro('permission-reject'))
    // Two prompts, one tool call each, both status failed:
    // tooluse_0MhlCUOwlldjIWzIrLi8tZ (Write File, rejected) and
    // run_command_tooluse_P4Vj4CrZKkJzWQJo9bRldP (touch denied-shell.txt,
    // rejected). Each is announced once and closed by its failed update, so
    // turn-end settle adds no further result.
    // → 2 calls, 2 errors.
    expect(tally.calls).toBe(2)
    expect(tally.errors).toBe(2)
  })
})
