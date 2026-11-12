// Live probe: does Claude's reasoning reach the chat before a tool call?
//
// Spawns the real `claude` CLI with the exact base flags ClaudeStreamSession
// uses (STREAM_INPUT_FLAGS), sends one turn that must think and then run a
// tool, and feeds stdout through the real AgentParser. A control run drops
// `--thinking-display` to prove the probe can tell the two apart: without it
// the CLI omits thinking text in non-interactive mode and no `agent:thinking`
// event is emitted. Spends real (Haiku) quota, so it only runs via
// `npm run probe:claude`. Override the model with KLERON_PROBE_CLAUDE_MODEL.

import { spawn } from 'child_process'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, it, expect, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: vi.fn() }))

import { PARTIAL_MESSAGES_FLAG, STREAM_INPUT_FLAGS } from '../claudeStreamFlags'
import { AgentParser } from '../StreamParserService'

// Kleron's default: reply streaming on (chat.claudeStreamReplies).
const KLERON_FLAGS = [...STREAM_INPUT_FLAGS, PARTIAL_MESSAGES_FLAG]

const MODEL = process.env.KLERON_PROBE_CLAUDE_MODEL ?? 'haiku'
const PROMPT =
  'Think step by step about what 17 * 23 * 3 is before answering. Then run this exact ' +
  'shell command with the Bash tool: echo kleron-thinking-probe. Finally reply with the number.'

interface ProbeRun {
  events: StreamEvent[]
  rawThinkingBlocks: number
  emptyThinkingBlocks: number
  exitCode: number | null
  stderr: string
}

function withoutThinkingDisplay(flags: readonly string[]): string[] {
  const out = [...flags]
  const i = out.indexOf('--thinking-display')
  if (i >= 0) out.splice(i, 2)
  return out
}

function runTurn(flags: readonly string[]): Promise<ProbeRun> {
  const cwd = mkdtempSync(join(tmpdir(), 'kleron-thinking-probe-'))
  const args = [...flags, '--model', MODEL, '--effort', 'high', '--allowedTools', 'Bash(echo:*)']
  const events: StreamEvent[] = []
  const parser = new AgentParser(
    'stream:probe',
    'Claude',
    (e) => events.push(e),
    () => {},
    () => {},
    'stream-session',
    MODEL
  )
  let rawThinkingBlocks = 0
  let emptyThinkingBlocks = 0
  let stderr = ''
  let pending = ''

  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd, shell: process.platform === 'win32' })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`probe timed out; stderr: ${stderr.slice(-2000)}`))
    }, 240_000)

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      parser.feed(chunk)
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        let obj: { type?: string; message?: { content?: { type?: string; thinking?: string }[] } }
        try {
          obj = JSON.parse(line)
        } catch {
          continue
        }
        for (const b of obj.message?.content ?? []) {
          if (b.type !== 'thinking') continue
          rawThinkingBlocks++
          if (!b.thinking) emptyThinkingBlocks++
        }
        // Persistent sessions stay open between turns; one result ends the probe.
        if (obj.type === 'result') child.stdin.end()
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (d: string) => (stderr += d))
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on('close', (exitCode) => {
      clearTimeout(timer)
      rmSync(cwd, { recursive: true, force: true })
      resolve({ events, rawThinkingBlocks, emptyThinkingBlocks, exitCode, stderr })
    })

    child.stdin.write(
      JSON.stringify({ type: 'user', message: { role: 'user', content: PROMPT } }) + '\n'
    )
  })
}

function firstIndex(events: StreamEvent[], types: string[]): number {
  return events.findIndex((e) => types.includes(e.type))
}

describe('Claude thinking display (live)', () => {
  it('with Kleron flags: thinking text reaches the parser before the tool call', async () => {
    const run = await runTurn(KLERON_FLAGS)
    const thinking = run.events.filter((e) => e.type === 'agent:thinking')
    const toolAt = firstIndex(run.events, ['agent:shell-cmd', 'agent:tool-use'])
    console.log(
      `[probe] flagged: ${run.rawThinkingBlocks} thinking blocks (${run.emptyThinkingBlocks} empty), ` +
        `${thinking.length} agent:thinking events, first tool at ${toolAt}, exit ${run.exitCode}`
    )
    console.log(
      `[probe] thinking: ${thinking
        .map((t) => t.content)
        .join('')
        .slice(0, 160)}`
    )

    expect(run.rawThinkingBlocks, `no thinking at all; stderr: ${run.stderr}`).toBeGreaterThan(0)
    expect(thinking.length).toBeGreaterThan(0)
    // Streamed thinking arrives as many deltas, any of which may be only whitespace.
    expect(
      thinking
        .map((t) => t.content ?? '')
        .join('')
        .trim().length
    ).toBeGreaterThan(0)
    expect(toolAt).toBeGreaterThanOrEqual(0)
    expect(firstIndex(run.events, ['agent:thinking'])).toBeLessThan(toolAt)
  })

  it('control, without --thinking-display: thinking arrives empty and nothing renders', async () => {
    const run = await runTurn(withoutThinkingDisplay(KLERON_FLAGS))
    const thinking = run.events.filter((e) => e.type === 'agent:thinking')
    console.log(
      `[probe] control: ${run.rawThinkingBlocks} thinking blocks (${run.emptyThinkingBlocks} empty), ` +
        `${thinking.length} agent:thinking events, exit ${run.exitCode}`
    )

    expect(run.rawThinkingBlocks, `no thinking at all; stderr: ${run.stderr}`).toBeGreaterThan(0)
    expect(run.emptyThinkingBlocks).toBe(run.rawThinkingBlocks)
    expect(thinking).toHaveLength(0)
  })
})
