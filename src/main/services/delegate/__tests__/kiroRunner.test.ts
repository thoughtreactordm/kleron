import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AcpExit, AcpProcess } from '../../../adapters/acp/acpProcess'
import {
  createFakeAcpAgent,
  type FakeAcpAgent,
  type FaultPoint
} from '../../../adapters/kiro/__tests__/fakeAcpAgent'
import {
  loadFixture,
  type FixtureEntry,
  type FixtureName
} from '../../../adapters/kiro/__tests__/fixtures'
import { runKiroDelegate, type KiroDelegateParams } from '../runners'

const PROMPT = 'session/prompt'
/** The recorded prompt that has Kiro delete `scratch.txt`. */
const DELETE_TURN = 2

let cwd: string
let fake: FakeAcpAgent
let terminated: number

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'kleron-kiro-delegate-')))
  terminated = 0
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

const method = (e: FixtureEntry): string | undefined =>
  e.dir === 'client' || e.dir === 'agent' ? e.msg.method : undefined

/** A recording replayed in `cwd`, keeping only its `turn`th prompt (1-based). */
function recorded(name: FixtureName, workspace: string, turn = 1): FixtureEntry[] {
  const escapedCwd = JSON.stringify(cwd).slice(1, -1)
  const entries = JSON.parse(
    JSON.stringify(loadFixture(name)).replaceAll(`/tmp/kiro-probe/${workspace}`, escapedCwd)
  ) as FixtureEntry[]
  const starts = entries.flatMap((e, i) => (e.dir === 'client' && method(e) === PROMPT ? [i] : []))
  return [
    ...entries.slice(0, starts[0]),
    ...entries.slice(starts[turn - 1], starts[turn] ?? entries.length)
  ]
}

/** The recording with one field of its agent messages rewritten. */
const rewrite = (entries: FixtureEntry[], from: string, to: string): FixtureEntry[] =>
  JSON.parse(JSON.stringify(entries).replaceAll(from, to)) as FixtureEntry[]

interface RunOptions extends Partial<KiroDelegateParams> {
  crash?: FaultPoint
  stall?: FaultPoint
  exit?: Partial<AcpExit>
  stderr?: string[]
}

function run(
  entries: FixtureEntry[],
  { crash, stall, exit, stderr, ...params }: RunOptions = {}
): ReturnType<typeof runKiroDelegate> {
  return runKiroDelegate({
    model: 'claude-haiku-4.5',
    prompt: 'do the thing',
    preload: [],
    cwd,
    cancelGraceMs: 100,
    ...params,
    spawn: (_cwd, onStderrLine) => {
      fake = createFakeAcpAgent({ fixture: entries, crash, stall })
      stderr?.forEach(onStderrLine)
      const status: AcpExit = { code: null, signal: null, ...exit }
      const proc: AcpProcess = {
        stream: fake.clientStream,
        exited: exit ? Promise.resolve(status) : new Promise(() => {}),
        terminate: async () => {
          terminated++
          return status
        },
        stderrTail: () => stderr ?? []
      }
      return proc
    }
  })
}

interface SentParams {
  prompt: Array<{ text: string }>
}

const sent = (method: string): SentParams[] =>
  fake.received.filter((r) => r.method === method).map((r) => r.params as SentParams)
const answers = (method: string): unknown[] =>
  fake.exchanges.filter((e) => e.method === method).map((e) => e.reply ?? e.error)
const denied = { outcome: { outcome: 'selected', optionId: 'reject' } }
const allowed = { outcome: { outcome: 'selected', optionId: 'accept' } }

describe('runKiroDelegate', () => {
  it('answers a read job and reports credits, never dollars', async () => {
    writeFileSync(join(cwd, 'notes.txt'), 'The secret word is PERIWINKLE.\n')
    const result = await run(recorded('enforcement-client-caps', 'ws-enforce'), {
      clientVersion: '1.2.3'
    })

    expect(result).toMatchObject({
      success: true,
      model: 'claude-haiku-4.5',
      costUnknown: true,
      credits: expect.closeTo(0.0382, 4)
    })
    expect(result.text).toMatch(/\n\nThe secret word is \*\*PERIWINKLE\*\*\.$/)
    expect(result).not.toHaveProperty('costUsd')
    expect(answers('fs/read_text_file')).toEqual([{ content: 'The secret word is PERIWINKLE.\n' }])

    expect(sent('session/new')).toEqual([
      {
        cwd,
        mcpServers: [],
        _meta: { kiro: { modelId: 'claude-haiku-4.5', shellType: expect.any(String) } }
      }
    ])
    const text = sent(PROMPT)[0].prompt[0].text
    expect(text).toContain('do the thing')
    expect(terminated).toBe(1)
  })

  describe('model checks', () => {
    it('refuses a model outside the known catalog without starting Kiro', async () => {
      const spawn = vi.fn()
      const result = await runKiroDelegate({
        model: 'not-a-real-model',
        prompt: 'x',
        preload: [],
        cwd,
        knownModels: ['auto', 'claude-haiku-4.5'],
        spawn
      })
      expect(result.error).toMatch(/isn't a model.*kiro:auto, kiro:claude-haiku-4\.5/)
      expect(spawn).not.toHaveBeenCalled()
    })

    it('refuses a model the session does not list, before any prompt', async () => {
      const result = await run(recorded('config-invalid-new', 'ws-config'), {
        model: 'not-a-real-model'
      })
      expect(result.error).toMatch(/"not-a-real-model" isn't a model this Kiro account offers/)
      expect(sent(PROMPT)).toEqual([])
      expect(terminated).toBe(1)
    })

    it('refuses to answer under a model Kiro did not switch to', async () => {
      const result = await run(recorded('enforcement-client-caps', 'ws-enforce'), {
        model: 'glm-5'
      })
      expect(result.error).toBe('Kiro kept "claude-haiku-4.5" instead of "glm-5".')
      expect(sent(PROMPT)).toEqual([])
    })
  })

  describe('file writes', () => {
    const writeTurn = (): FixtureEntry[] => recorded('enforcement-client-caps', 'ws-enforce', 2)

    it('writes inside the project when the job may write', async () => {
      const result = await run(writeTurn(), { writable: true })
      expect(result).toMatchObject({ success: true, writtenFiles: [join(cwd, 'out.txt')] })
      expect(readFileSync(join(cwd, 'out.txt'), 'utf8')).toBe('hello from kiro')
      expect(answers('session/request_permission')).toEqual([allowed])
    })

    it.each([
      ['read-only', {}],
      ['toolless', { writable: true, toolless: true }]
    ])('a %s job writes nothing, even if Kiro skips the refusal', async (_name, params) => {
      const result = await run(writeTurn(), params)
      expect(existsSync(join(cwd, 'out.txt'))).toBe(false)
      expect(answers('session/request_permission')).toEqual([denied])
      expect(answers('fs/write_text_file')).toEqual([
        expect.objectContaining({ message: expect.stringMatching(/read-only|no tools/) })
      ])
      expect(result).not.toHaveProperty('writtenFiles')
    })

    it.skipIf(process.platform === 'win32')(
      'does not write through a link out of the project',
      async () => {
        const project = join(cwd, 'project')
        mkdirSync(project)
        writeFileSync(join(cwd, 'target.txt'), 'untouched')
        symlinkSync(join(cwd, 'target.txt'), join(project, 'out.txt'))
        const entries = rewrite(writeTurn(), join(cwd, 'out.txt'), join(project, 'out.txt'))
        await run(entries, { cwd: project, writable: true })
        expect(readFileSync(join(cwd, 'target.txt'), 'utf8')).toBe('untouched')
      }
    )

    it('refuses a path outside the project', async () => {
      const project = join(cwd, 'project')
      mkdirSync(project)
      const result = await run(writeTurn(), { cwd: project, writable: true })
      expect(existsSync(join(cwd, 'out.txt'))).toBe(false)
      expect(answers('fs/write_text_file')).toEqual([
        expect.objectContaining({ message: expect.stringContaining('outside the project root') })
      ])
      expect(result).not.toHaveProperty('writtenFiles')
    })

    it('stops a read-only job when Kiro deletes a file without asking', async () => {
      const entries = recorded('enforcement-other-tools', 'ws-other', DELETE_TURN).filter(
        (e) => method(e) !== 'session/request_permission'
      )
      const result = await run(entries)
      expect(result.error).toMatch(/read-only.*already done/)
      expect(result.error).toContain(join(cwd, 'scratch.txt'))
    })
  })

  describe('shell commands', () => {
    const shellTurn = (command: string): FixtureEntry[] =>
      rewrite(recorded('enforcement-client-caps', 'ws-enforce', 3), 'echo probe-$((6*7))', command)

    it('runs an allowlisted command', async () => {
      const result = await run(shellTurn('echo probe-42'), {
        allowBash: true,
        commandAllowlist: ['echo probe-42']
      })
      expect(result.success).toBe(true)
      expect(answers('session/request_permission')).toEqual([allowed])
      expect(answers('terminal/output')).toEqual([
        expect.objectContaining({ output: expect.stringMatching(/^probe-42\r?\n$/) })
      ])
    })

    it.skipIf(process.platform === 'win32')(
      'never lets npx download a package the project lacks',
      async () => {
        await run(shellTurn('printenv npm_config_yes'), {
          allowBash: true,
          commandAllowlist: ['printenv']
        })
        expect(answers('terminal/output')).toEqual([expect.objectContaining({ output: 'false\n' })])
      }
    )

    it.each([
      ['the shell is off', { allowBash: false }, /allowBash is off/],
      ['the policy does not list it', { allowBash: true, commandAllowlist: ['npm run lint'] }, /./]
    ])('refuses it when %s, at the request and again at the terminal', async (_n, params, why) => {
      await run(shellTurn('curl example.com'), params)
      expect(answers('session/request_permission')).toEqual([denied])
      expect(answers('terminal/create')).toEqual([
        expect.objectContaining({ code: -32603, message: expect.stringMatching(why) })
      ])
    })
  })

  describe('a run cut short', () => {
    // Late enough in the write turn that the file is on disk.
    const afterWrite = (entries: FixtureEntry[]): FaultPoint => {
      const at = entries.findIndex((e) => method(e) === 'fs/write_text_file')
      const prompt = entries.findIndex((e) => method(e) === PROMPT)
      const outbound = entries
        .slice(prompt + 1, at + 1)
        .filter((e) => e.dir === 'agent' && method(e) !== undefined)
      return { method: PROMPT, afterOutbound: outbound.length }
    }
    const writeTurn = (): FixtureEntry[] => recorded('enforcement-client-caps', 'ws-enforce', 2)

    it.each([
      ['a timeout', { timeoutMs: 400 }, /^Delegate timed out after/],
      ['silence', { idleTimeoutMs: 300 }, /^Delegate timed out: no activity/]
    ])(
      'names the files already written after %s',
      async (_name, params, why) => {
        const entries = writeTurn()
        const result = await run(entries, { writable: true, stall: afterWrite(entries), ...params })
        expect(result.error).toMatch(why)
        expect(result.error).toContain(
          `Files were written before it stopped (${join(cwd, 'out.txt')})`
        )
        expect(terminated).toBe(1)
      },
      15_000
    )

    it('names them after a cancel too', async () => {
      const entries = writeTurn()
      const abort = new AbortController()
      setTimeout(() => abort.abort(), 300)
      const result = await run(entries, {
        writable: true,
        stall: afterWrite(entries),
        signal: abort.signal
      })
      expect(result.error).toMatch(/^Delegate was cancelled\. Files were written/)
    }, 15_000)

    it('writes nothing more once it is cancelled', async () => {
      const abort = new AbortController()
      const result = await run(writeTurn(), {
        writable: true,
        signal: abort.signal,
        onStep: () => abort.abort()
      })
      expect(result.error).toBe('Delegate was cancelled.')
      expect(existsSync(join(cwd, 'out.txt'))).toBe(false)
    }, 15_000)

    it('stops at its tool call limit, and refuses what the call over it asks for', async () => {
      const entries = writeTurn()
      const result = await run(entries, { writable: true, maxToolCalls: 0 })
      expect(result).toMatchObject({ success: false, costUnknown: true })
      expect(result.error).toMatch(/^Kiro was stopped at its limit of 0 tool calls\. Split the job/)
      expect(existsSync(join(cwd, 'out.txt'))).toBe(false)
      expect(terminated).toBe(1)
      expect((await run(entries, { writable: true, maxToolCalls: 1 })).error).toBeUndefined()
    }, 15_000)

    it('does not start when it was already cancelled', async () => {
      const spawn = vi.fn()
      const result = await runKiroDelegate({
        model: 'auto',
        prompt: 'x',
        preload: [],
        cwd,
        signal: AbortSignal.abort(),
        spawn
      })
      expect(result.error).toBe('Delegate was cancelled.')
      expect(spawn).not.toHaveBeenCalled()
    })

    it.each([
      [
        'signed out',
        { exit: { code: 1 }, stderr: ['error: You are not logged in, please log in'] },
        /signed out. Run `kiro-cli login`/
      ],
      [
        'not installed',
        { exit: { spawnError: 'spawn kiro-cli ENOENT' } },
        /Couldn't launch `kiro-cli`/
      ]
    ])('says what to do when Kiro is %s', async (_name, opts, why) => {
      const result = await run(recorded('signed-out', 'none'), opts)
      expect(result.error).toMatch(why)
    })

    it('asks for an update when Kiro runs the older engine', async () => {
      const result = await run(recorded('engine-v2', 'ws-v2'))
      expect(result.error).toMatch(/kiro-cli update/)
      expect(sent('session/new')).toEqual([])
    })
  })
})
