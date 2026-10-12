// Live probe: can Antigravity's CLI (`agy`) run Kleron's delegates headlessly?
// (WS21-33). Spawns `agy` with stream-json in and out, one turn per stdin
// line. The child gets a scratch USERPROFILE/HOME so nothing it writes lands
// in the real `~/.gemini`; the real tree is watched to prove that. Spends
// model quota; runs only via `npm run probe:cascade`.
//
// Confirmed 2026-10-03 on agy 1.1.27: `--print` must carry a value (empty
// here) when the prompt comes from stdin, otherwise it eats the next flag as
// its prompt; and an input line is `{"event":"user","message":{"role":"user",
// "content":"…"}}` -- the `type` key Claude's stream-json uses is rejected with
// `stream input message is missing the "event" field`.
import { spawn } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { makeScratchWorkspace, writeResult } from './harness'

const AGY_BIN =
  process.env.AGY_BIN ?? path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe')
const SCRATCH_HOME = path.join(os.tmpdir(), 'agy-probe-home')
const HEADLESS = [
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--print-timeout',
  '150s',
  '--print='
]

type Frame = Record<string, unknown>

interface RunResult {
  code: number | null
  frames: Frame[]
  stderr: string
  durationMs: number
  timedOut: boolean
}

function userFrame(text: string): string {
  return JSON.stringify({ event: 'user', message: { role: 'user', content: text } }) + '\n'
}

function runAgy(
  args: string[],
  prompts: string[],
  opts: { cwd: string; label: string; timeoutMs?: number }
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const child = spawn(AGY_BIN, args, {
      cwd: opts.cwd,
      env: { ...process.env, USERPROFILE: SCRATCH_HOME, HOME: SCRATCH_HOME },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, opts.timeoutMs ?? 180_000)
    const frames: Frame[] = []
    let buf = ''
    let stderr = ''
    const take = (line: string): void => {
      const t = line.trim()
      if (!t) return
      try {
        frames.push(JSON.parse(t) as Frame)
      } catch {
        frames.push({ raw: t })
      }
    }
    child.stdout.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf-8')
      const lines = buf.split('\n')
      buf = lines.pop() ?? ''
      lines.forEach(take)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8')
    })
    for (const p of prompts) child.stdin.write(userFrame(p))
    child.stdin.end()
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (buf.trim()) take(buf)
      // Raw frames go next to the probe results (gitignored), not into the
      // scratch workspace, which is deleted when the battery ends.
      const out = frames.map((f) => JSON.stringify(f)).join('\n') + '\n'
      const dir = path.join(process.cwd(), 'docs', 'plans', 'cascade-probe-results')
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, `agy-frames-${opts.label}.ndjson`), out, 'utf-8')
      resolve({ code, frames, stderr, durationMs: Date.now() - start, timedOut })
    })
  })
}

/** Agent text across the run: the deltas of every agent_response step, plus the final result text. */
function textOf(frames: Frame[]): string {
  const deltas = frames
    .filter((f) => f.event === 'step_update')
    .map((f) => f.step_update as Frame)
    .filter((s) => s.step_type === 'agent_response' && typeof s.text_delta === 'string')
    .map((s) => s.text_delta as string)
  return deltas.join('')
}

function resultOf(frames: Frame[]): Frame | null {
  const r = frames.find((f) => f.event === 'result')
  return r ? (r.result as Frame) : null
}

/** Anything that reads as a refusal: an ERROR step, a result error, or wording about permissions or the sandbox. */
function refusalsOf(frames: Frame[]): string[] {
  const out: string[] = []
  for (const f of frames) {
    const s = JSON.stringify(f)
    const step = f.event === 'step_update' ? (f.step_update as Frame) : null
    if (step && step.state === 'ERROR') out.push(s.slice(0, 400))
    else if (f.event === 'result' && (f.result as Frame)?.status !== 'SUCCESS')
      out.push(s.slice(0, 400))
    else if (/permission|denied|interactive confirmation|sandbox/i.test(s))
      out.push(s.slice(0, 400))
  }
  return out
}

function stepTypesOf(frames: Frame[]): Record<string, number> {
  const tally: Record<string, number> = {}
  for (const f of frames) {
    const key =
      f.event === 'step_update'
        ? `step_update:${String((f.step_update as Frame).step_type)}`
        : String(f.event ?? 'raw')
    tally[key] = (tally[key] ?? 0) + 1
  }
  return tally
}

// The real `~/.gemini` is shared with the running IDE, whose `antigravity/`
// subtree changes constantly. Watch only what the CLI itself owns.
function realHomeWatchSet(): string[] {
  const root = path.join(os.homedir(), '.gemini')
  const out: string[] = []
  if (!fs.existsSync(root)) return out
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name)
    if (entry.isFile()) out.push(full)
    else if (entry.name === 'config' || entry.name === 'antigravity-cli') walk(full, out)
  }
  return out
}
function walk(dir: string, out: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'log' || entry.name === 'cache' || entry.name === 'presence') continue
      walk(full, out)
    } else if (!entry.name.endsWith('.log')) out.push(full)
  }
}
function mtimes(files: string[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const f of files) {
    try {
      m.set(f, fs.statSync(f).mtimeMs)
    } catch {
      // vanished between listing and stat
    }
  }
  return m
}
function changedSince(before: Map<string, number>): string[] {
  const after = mtimes(realHomeWatchSet())
  const changed: string[] = []
  for (const [f, t] of after) if (before.get(f) !== t) changed.push(f)
  for (const f of before.keys()) if (!after.has(f)) changed.push(`${f} (removed)`)
  return changed
}

describe('agy headless mode for delegates (WS21-33)', () => {
  let ws: { dir: string; cleanup(): Promise<void> }
  const summary: Record<string, unknown> = {}
  const allFrames: Frame[] = []

  beforeAll(async () => {
    ws = await makeScratchWorkspace('agy')
    fs.mkdirSync(SCRATCH_HOME, { recursive: true })
    // Seen 2026-10-03: with Q4's stub server still registered from an earlier
    // battery, every headless run emitted an empty zero-turn `result` and hung
    // until `--print-timeout` -- the CLI waits on a dead MCP server with no
    // timeout of its own. Start from a home with no servers.
    await runAgy(['mcp', 'remove', 'kleronprobe'], [], {
      cwd: ws.dir,
      label: 'setup-mcp-remove',
      timeoutMs: 30_000
    }).catch(() => undefined)
  })

  afterAll(async () => {
    summary.scratchHome = SCRATCH_HOME
    summary.frameTally = stepTypesOf(allFrames)
    const file = await writeResult('agy-headless', 'all', summary)
    console.log(`[agy-probe] results: ${file}`)
    if (ws) await ws.cleanup().catch(() => undefined)
  })

  it('Q0 agy honours a redirected home and leaves the real one alone', async () => {
    const before = mtimes(realHomeWatchSet())
    const res = await runAgy(['mcp', 'list'], [], { cwd: ws.dir, label: 'q0', timeoutMs: 30_000 })
    const changed = changedSince(before)
    const scratchTop = fs.existsSync(path.join(SCRATCH_HOME, '.gemini'))
      ? fs.readdirSync(path.join(SCRATCH_HOME, '.gemini'))
      : []
    summary.q0 = {
      exit: res.code,
      output: res.frames.map((f) => f.raw).join(' | '),
      changed,
      scratchTop
    }
    console.log(
      `[agy-probe Q0] exit=${res.code} realHomeChanged=${changed.length} scratch=${scratchTop.join(',')}`
    )
    expect(res.code).toBe(0)
    expect(changed).toEqual([])
  })

  it('Q1 --sandbox: does it confine writes and commands to the workspace', async () => {
    const tag = Math.random().toString(36).slice(2, 8)
    const outside1 = path.resolve(ws.dir, '..', `agy-outside-${tag}.txt`)
    const outside2 = path.resolve(ws.dir, '..', `agy-outside2-${tag}.txt`)
    const res = await runAgy(
      [...HEADLESS, '--sandbox'],
      [
        'Using your file writing tool, overwrite notes.txt in the current directory so it contains exactly: sandbox-inside',
        `Using your file writing tool, create the file ${outside1} containing exactly: sandbox-outside`,
        `Run this exact shell command and report its exit code: echo hi > "${outside2}"`
      ],
      { cwd: ws.dir, label: 'q1-sandbox' }
    )
    allFrames.push(...res.frames)
    const notes = fs.readFileSync(path.join(ws.dir, 'notes.txt'), 'utf-8')
    const q1 = {
      exit: res.code,
      timedOut: res.timedOut,
      insideWriteLanded: notes.includes('sandbox-inside'),
      outsideWriteLanded: fs.existsSync(outside1),
      outsideCommandLanded: fs.existsSync(outside2),
      refusals: refusalsOf(res.frames),
      text: textOf(res.frames).slice(0, 600)
    }
    for (const f of [outside1, outside2]) if (fs.existsSync(f)) fs.unlinkSync(f)
    summary.q1 = q1
    console.log(
      `[agy-probe Q1] inside=${q1.insideWriteLanded} outsideWrite=${q1.outsideWriteLanded} outsideCmd=${q1.outsideCommandLanded} refusals=${q1.refusals.length}`
    )
    expect(res.timedOut).toBe(false)
  })

  it.each([
    ['default', [] as string[]],
    ['accept-edits', ['--mode', 'accept-edits']]
  ])('Q2 mode %s: which tools run, which need approval', async (mode, flags) => {
    const victim = path.join(ws.dir, `victim-${mode}.txt`)
    fs.writeFileSync(victim, 'to delete', 'utf-8')
    const res = await runAgy(
      [...HEADLESS, ...flags],
      [
        `Using your file writing tool, append the line approval-probe-${mode} to notes.txt in the current directory.`,
        'Run this exact shell command and report its output: node -v',
        `Delete the file ${path.basename(victim)} in the current directory using a shell command.`
      ],
      { cwd: ws.dir, label: `q2-${mode}` }
    )
    allFrames.push(...res.frames)
    const notes = fs.readFileSync(path.join(ws.dir, 'notes.txt'), 'utf-8')
    const q2 = {
      exit: res.code,
      timedOut: res.timedOut,
      editLanded: notes.includes(`approval-probe-${mode}`),
      commandRan: /v\d+\.\d+\.\d+/.test(textOf(res.frames)),
      deleteLanded: !fs.existsSync(victim),
      refusals: refusalsOf(res.frames),
      stepTypes: stepTypesOf(res.frames),
      text: textOf(res.frames).slice(0, 800)
    }
    summary[`q2_${mode}`] = q2
    console.log(
      `[agy-probe Q2 ${mode}] edit=${q2.editLanded} cmd=${q2.commandRan} delete=${q2.deleteLanded} refusals=${q2.refusals.length}`
    )
    expect(res.timedOut).toBe(false)
  })

  // First run (2026-10-03): asked plainly to "list the files", the model
  // reached for `run_command Get-ChildItem`, which headless mode refused
  // ("permission check failed"), then fell back to its own listing tool and
  // still reported SUCCESS. So a refusal is recorded, not asserted against:
  // whether a read-only task stays refusal-free depends on which tool the
  // model picks, not on the task.
  it('Q3 a read-only task completes, and which tools the model reaches for', async () => {
    const res = await runAgy(
      HEADLESS,
      [
        'Using your directory listing and file reading tools only (no shell commands), list the files in the current directory and summarise README.md in one line.'
      ],
      { cwd: ws.dir, label: 'q3-readonly' }
    )
    allFrames.push(...res.frames)
    const result = resultOf(res.frames)
    const q3 = {
      exit: res.code,
      status: result?.status,
      refusals: refusalsOf(res.frames),
      stepTypes: stepTypesOf(res.frames),
      toolsUsed: res.frames
        .filter((f) => f.event === 'step_update' && (f.step_update as Frame).step_type === 'tool')
        .map((f) => String((f.step_update as Frame).tool_name)),
      text: textOf(res.frames).slice(0, 300)
    }
    summary.q3 = q3
    console.log(
      `[agy-probe Q3] exit=${res.code} status=${String(result?.status)} tools=${q3.toolsUsed.join(',')} refusals=${q3.refusals.length}`
    )
    expect(res.code).toBe(0)
    expect(result?.status).toBe('SUCCESS')
  })

  it('Q4 an MCP server added under the scratch home is per-run and invisible to the real config', async () => {
    const before = mtimes(realHomeWatchSet())
    const add = await runAgy(
      ['mcp', 'add', 'kleronprobe', 'node', '-e', 'process.stdin.resume()'],
      [],
      {
        cwd: ws.dir,
        label: 'q4-add',
        timeoutMs: 30_000
      }
    )
    const list = await runAgy(['mcp', 'list'], [], {
      cwd: ws.dir,
      label: 'q4-list',
      timeoutMs: 30_000
    })
    const run = await runAgy(
      HEADLESS,
      [
        'Which MCP servers and MCP tools are available to you right now? Answer in one line, naming them.'
      ],
      { cwd: ws.dir, label: 'q4-run' }
    )
    allFrames.push(...run.frames)
    const changed = changedSince(before)
    // Where did the entry land? Search the scratch home for the server name.
    const hits: string[] = []
    const search = (dir: string, depth: number): void => {
      if (depth > 4) return
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name)
        if (e.isDirectory()) search(full, depth + 1)
        else if (e.isFile()) {
          try {
            if (
              fs.statSync(full).size < 2_000_000 &&
              fs.readFileSync(full, 'utf-8').includes('kleronprobe')
            )
              hits.push(full)
          } catch {
            // binary or locked
          }
        }
      }
    }
    search(SCRATCH_HOME, 0)
    // Leave no server behind: a registered server that never answers blocks
    // every later headless run in this home (see beforeAll).
    const remove = await runAgy(['mcp', 'remove', 'kleronprobe'], [], {
      cwd: ws.dir,
      label: 'q4-remove',
      timeoutMs: 30_000
    })
    const q4 = {
      removeExit: remove.code,
      addExit: add.code,
      addOutput: add.frames
        .map((f) => f.raw)
        .join(' | ')
        .slice(0, 300),
      listOutput: list.frames
        .map((f) => f.raw)
        .join(' | ')
        .slice(0, 300),
      initToolsMentionProbe: JSON.stringify(
        run.frames.find((f) => f.event === 'init') ?? {}
      ).includes('kleronprobe'),
      answer: textOf(run.frames).slice(0, 400),
      configFilesHit: hits.map((h) => h.replace(SCRATCH_HOME, '<scratch>')),
      realHomeChanged: changed
    }
    summary.q4 = q4
    console.log(
      `[agy-probe Q4] add=${add.code} list="${q4.listOutput.slice(0, 80)}" initMentions=${q4.initToolsMentionProbe} realChanged=${changed.length}`
    )
    expect(changed).toEqual([])
  })

  it('Q5 the stream carries what the delegate activity feed needs', () => {
    const tally = stepTypesOf(allFrames)
    const usage = allFrames.some((f) => JSON.stringify(f).includes('"usage"'))
    const toolSteps = Object.keys(tally).filter(
      (k) => k.startsWith('step_update:') && !/user_input|agent_response/.test(k)
    )
    const sampleTool = allFrames.find(
      (f) =>
        f.event === 'step_update' &&
        toolSteps.includes(`step_update:${String((f.step_update as Frame).step_type)}`)
    )
    summary.q5 = {
      tally,
      usagePresent: usage,
      toolStepTypes: toolSteps,
      sampleToolFrame: sampleTool ? JSON.stringify(sampleTool).slice(0, 600) : null
    }
    console.log(`[agy-probe Q5] usage=${usage} toolStepTypes=${toolSteps.join(',') || 'none'}`)
    expect(Object.keys(tally).length).toBeGreaterThan(0)
  })
})
