// Live probe: does an appended steer change reach a resumed Claude session?
//
// Spawns the real `claude` CLI with the exact base flags ClaudeStreamSession
// uses (STREAM_INPUT_FLAGS). A first session appends a rule ("end every reply
// with ALPHA"); a second spawn resumes it with the rule changed to BRAVO and
// the flags from `resumeFlags` (snapshot off), and must follow BRAVO. A control
// resumes with only `--resume <id>` (snapshot default, on) and must still
// answer ALPHA, proving the probe can tell the two apart. Both spawns share one
// scratch cwd because the CLI finds a session to resume by cwd. Spends real
// (Haiku) quota, so it only runs via `npm run probe:claude`. Override the model
// with KLERON_PROBE_CLAUDE_MODEL.

import { spawn } from 'child_process'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, describe, it, expect } from 'vitest'

import { STREAM_INPUT_FLAGS, resumeFlags } from '../claudeStreamFlags'

const MODEL = process.env.KLERON_PROBE_CLAUDE_MODEL ?? 'haiku'
const rule = (word: string): string =>
  `Kleron probe rule: end every reply with the single word ${word} on its own line.`
const PROMPT = 'Say hello in one short sentence.'

interface TurnResult {
  sessionId: string
  text: string
  exitCode: number | null
  stderr: string
}

function runTurn(cwd: string, flags: readonly string[], appended: string): Promise<TurnResult> {
  const args = [...flags, '--model', MODEL, '--append-system-prompt', appended]
  let sessionId = ''
  let text = ''
  let stderr = ''
  let pending = ''

  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`probe timed out; stderr: ${stderr.slice(-2000)}`))
    }, 240_000)

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        let obj: { type?: string; subtype?: string; session_id?: string; result?: string }
        try {
          obj = JSON.parse(line)
        } catch {
          // non-JSON stdout line (CLI banner or partial chunk): skip it
          continue
        }
        if (obj.type === 'system' && obj.subtype === 'init' && obj.session_id) {
          sessionId = obj.session_id
        }
        // Persistent sessions stay open between turns; one result ends the probe.
        if (obj.type === 'result') {
          text = obj.result ?? ''
          child.stdin.end()
        }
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
      resolve({ sessionId, text, exitCode, stderr })
    })

    child.stdin.write(
      JSON.stringify({ type: 'user', message: { role: 'user', content: PROMPT } }) + '\n'
    )
  })
}

const lastWord = (text: string): string =>
  text
    .replace(/[^A-Za-z]+$/, '')
    .split(/[^A-Za-z]+/)
    .pop() ?? ''

describe('Claude resume steer (live)', () => {
  let cwd = ''
  beforeAll(() => {
    cwd = mkdtempSync(join(tmpdir(), 'kleron-resume-steer-probe-'))
  })
  afterAll(() => {
    if (!cwd) return
    try {
      rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    } catch {
      // A locked scratch folder must not mask a test failure.
    }
  })

  it('resumeFlags: the changed rule (BRAVO) wins over the first one (ALPHA)', async () => {
    const first = await runTurn(cwd, STREAM_INPUT_FLAGS, rule('ALPHA'))
    console.log(`[probe] first: session ${first.sessionId}, reply ${JSON.stringify(first.text)}`)
    expect(first.sessionId, `no session id; stderr: ${first.stderr}`).not.toBe('')
    expect(lastWord(first.text)).toBe('ALPHA')

    const resumed = await runTurn(
      cwd,
      [...STREAM_INPUT_FLAGS, ...resumeFlags(first.sessionId)],
      rule('BRAVO')
    )
    console.log(`[probe] resumed: reply ${JSON.stringify(resumed.text)}`)
    expect(resumed.text, `empty reply; stderr: ${resumed.stderr}`).not.toBe('')
    expect(lastWord(resumed.text)).toBe('BRAVO')
    expect(resumed.text).not.toMatch(/ALPHA\s*$/)
  })

  it('control, plain --resume: the snapshot keeps the first rule (ALPHA)', async () => {
    const first = await runTurn(cwd, STREAM_INPUT_FLAGS, rule('ALPHA'))
    expect(first.sessionId, `no session id; stderr: ${first.stderr}`).not.toBe('')

    const resumed = await runTurn(
      cwd,
      [...STREAM_INPUT_FLAGS, '--resume', first.sessionId],
      rule('BRAVO')
    )
    console.log(`[probe] control: reply ${JSON.stringify(resumed.text)}`)
    expect(resumed.text, `empty reply; stderr: ${resumed.stderr}`).not.toBe('')
    expect(lastWord(resumed.text)).toBe('ALPHA')
  })
})
