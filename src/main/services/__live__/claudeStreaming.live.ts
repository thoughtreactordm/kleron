// Live probe: does Claude's reply text reach the chat as it is generated?
//
// Spawns the real `claude` CLI with the exact base flags ClaudeStreamSession
// uses (STREAM_INPUT_FLAGS), sends one no-tools turn asking for about 250 words,
// and feeds stdout through the real ClaudeStreamParser. With `--include-partial-messages`
// the first `agent:reasoning` must arrive before the whole-block `assistant` text
// line, and the streamed text must add up to exactly that line's text. A control
// run drops the flag to prove the probe can tell the two apart: one
// `agent:reasoning` per text block, emitted only once the whole block is done.
// Spends real (Haiku) quota, so it only runs via `npm run probe:claude`.
// Override the model with KLERON_PROBE_CLAUDE_MODEL.

import { spawn } from 'child_process'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, it, expect, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: vi.fn() }))

import { STREAM_INPUT_FLAGS } from '../claudeStreamFlags'
import { ClaudeStreamParser as AgentParser } from '../ClaudeStreamParser'

const MODEL = process.env.KLERON_PROBE_CLAUDE_MODEL ?? 'haiku'
const PROMPT =
  'Without using any tools, write about 250 words explaining how a hash map handles ' +
  'collisions. Plain prose, no headings.'

interface ProbeRun {
  events: StreamEvent[]
  /** Trimmed text of every whole-block `assistant` text block seen on stdout. */
  wholeTexts: string[]
  /** ms since spawn of the first `agent:reasoning` event, or null. */
  msToFirstReasoning: number | null
  /** ms since spawn of the first whole `assistant` text line on stdout, or null. */
  msToWholeText: number | null
  exitCode: number | null
  stderr: string
}

function withoutPartialMessages(flags: readonly string[]): string[] {
  return flags.filter((f) => f !== '--include-partial-messages')
}

function runTurn(flags: readonly string[]): Promise<ProbeRun> {
  const cwd = mkdtempSync(join(tmpdir(), 'kleron-streaming-probe-'))
  const args = [...flags, '--model', MODEL, '--effort', 'low']
  const events: StreamEvent[] = []
  const wholeTexts: string[] = []
  const startedAt = Date.now()
  let msToFirstReasoning: number | null = null
  let msToWholeText: number | null = null
  const parser = new AgentParser(
    'stream:probe',
    'Claude',
    (e) => {
      if (e.type === 'agent:reasoning' && msToFirstReasoning === null) {
        msToFirstReasoning = Date.now() - startedAt
      }
      events.push(e)
    },
    () => {},
    () => {},
    'stream-session',
    MODEL
  )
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
      const seenAt = Date.now() - startedAt
      // Scan the raw lines first, so "whole line seen" is never later than the parser's output.
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        let obj: {
          type?: string
          parent_tool_use_id?: string | null
          message?: { content?: { type?: string; text?: string }[] }
        }
        try {
          obj = JSON.parse(line)
        } catch {
          // non-JSON stdout line (CLI banner or partial chunk): skip it
          continue
        }
        if (obj.type === 'assistant' && !obj.parent_tool_use_id) {
          for (const b of obj.message?.content ?? []) {
            if (b.type !== 'text' || !b.text?.trim()) continue
            wholeTexts.push(b.text.trim())
            msToWholeText ??= seenAt
          }
        }
        // Persistent sessions stay open between turns; one result ends the probe.
        if (obj.type === 'result') child.stdin.end()
      }
      parser.feed(chunk)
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
      resolve({ events, wholeTexts, msToFirstReasoning, msToWholeText, exitCode, stderr })
    })

    child.stdin.write(
      JSON.stringify({ type: 'user', message: { role: 'user', content: PROMPT } }) + '\n'
    )
  })
}

describe('Claude reply streaming (live)', () => {
  it('with Kleron flags: reasoning streams before the whole line and adds up to it', async () => {
    const run = await runTurn(STREAM_INPUT_FLAGS)
    const reasoning = run.events.filter((e) => e.type === 'agent:reasoning')
    console.log(
      `[probe] streaming: ${reasoning.length} agent:reasoning events for ${run.wholeTexts.length} ` +
        `text block(s), ms to first agent:reasoning ${run.msToFirstReasoning}, ` +
        `ms to whole assistant text line ${run.msToWholeText}, exit ${run.exitCode}`
    )

    expect(run.wholeTexts.length, `no reply text; stderr: ${run.stderr}`).toBeGreaterThan(0)
    expect(reasoning.length).toBeGreaterThan(1)
    expect(run.msToFirstReasoning).not.toBeNull()
    expect(run.msToFirstReasoning!).toBeLessThan(run.msToWholeText!)
    expect(reasoning.map((e) => e.content ?? '').join('')).toBe(run.wholeTexts.join(''))
  })

  it('control, without --include-partial-messages: one reasoning event per text block', async () => {
    const run = await runTurn(withoutPartialMessages(STREAM_INPUT_FLAGS))
    const reasoning = run.events.filter((e) => e.type === 'agent:reasoning')
    console.log(
      `[probe] control: ${reasoning.length} agent:reasoning events for ${run.wholeTexts.length} ` +
        `text block(s), ms to first agent:reasoning ${run.msToFirstReasoning}, ` +
        `ms to whole assistant text line ${run.msToWholeText}, exit ${run.exitCode}`
    )

    expect(run.wholeTexts.length, `no reply text; stderr: ${run.stderr}`).toBeGreaterThan(0)
    expect(reasoning).toHaveLength(run.wholeTexts.length)
    expect(reasoning.map((e) => e.content)).toEqual(run.wholeTexts)
  })
})
