import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'

// `--fork-session` is a one-shot beside `--resume`. Without a resume id the
// flag is not a spawn arg: there is no session to fork.

const spawned: string[][] = []
const cli = { exitsAtOnce: false }

vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  spawn: (_command: string, args: string[]) => {
    spawned.push([...args])
    const proc = new EventEmitter()
    const stdout = new EventEmitter()
    if (cli.exitsAtOnce)
      setImmediate(() => {
        proc.emit('exit', 1, null)
        // Node emits both in one tick when the pipes are already closed.
        proc.emit('close', 1, null)
      })
    const stdin = Object.assign(new EventEmitter(), {
      write(data: string) {
        // The resume handshake is the same for a fork. Answer it so start()
        // settles without waiting out the confirm timeout.
        try {
          const msg = JSON.parse(data) as { request_id?: string; request?: { subtype?: string } }
          if (msg.request?.subtype === 'initialize' && msg.request_id && !cli.exitsAtOnce) {
            const id = msg.request_id
            setImmediate(() => {
              stdout.emit(
                'data',
                Buffer.from(JSON.stringify({ type: 'control_response', request_id: id }) + '\n')
              )
            })
          }
        } catch {
          // Not the handshake.
        }
        return true
      },
      end() {
        setImmediate(() => {
          proc.emit('exit', 0, null)
          proc.emit('close', 0, null)
        })
      }
    })
    return Object.assign(proc, { stdout, stderr: new EventEmitter(), stdin, kill: () => true })
  }
}))
vi.mock('../windowBroadcast', () => ({
  broadcast: () => {},
  queueBroadcast: () => {},
  queueBroadcastText: () => {},
  onBroadcast: () => () => {}
}))
const settingOverrides: Record<string, unknown> = {}
const settingsThrow = { value: false }

vi.mock('../SettingsService', () => ({
  settingsService: {
    get: (key: string) => {
      if (settingsThrow.value) throw new Error('settings unreadable')
      return key in settingOverrides
        ? settingOverrides[key]
        : key === 'chat.claudeSessionIdleTimeoutMinutes'
          ? 30
          : false
    }
  }
}))
vi.mock('../KleronMcpService', () => ({
  kleronMcpService: { revoke: () => {}, revokeByConversation: () => {} }
}))
vi.mock('../projectState', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../projectState')>()),
  getWorkspaceSteer: () => null
}))
vi.mock('../sessionStop', () => ({ recordSessionStop: () => {} }))
vi.mock('../../kleron-tools/modeSteer', () => ({ currentExperienceModeSteer: () => null }))
vi.mock('../../preview/previewTarget', () => ({
  describePreviewTarget: () => '',
  getPreviewTargetRoot: () => null
}))

const { ClaudeStreamSessionService } = await import('../ClaudeStreamSession')
const { streamParserService } = await import('../StreamParserService')

const services: InstanceType<typeof ClaudeStreamSessionService>[] = []

afterEach(async () => {
  for (const service of services) service.stopAll()
  services.length = 0
  spawned.length = 0
  for (const key of Object.keys(settingOverrides)) delete settingOverrides[key]
  await new Promise((r) => setImmediate(r))
})

function start(
  opts: Parameters<InstanceType<typeof ClaudeStreamSessionService>['start']>[0]
): Promise<string> {
  const service = new ClaudeStreamSessionService()
  services.push(service)
  return service.start(opts)
}

describe('ClaudeStreamSession forkSession', () => {
  it('pushes --fork-session immediately after the resume pair', async () => {
    await start({
      conversationId: 'fork',
      cwd: '/tmp',
      resumeSessionId: 'sess-1',
      forkSession: true
    })
    const args = spawned[0]
    const resumeAt = args.indexOf('--resume')
    expect(args.slice(resumeAt, resumeAt + 3)).toEqual(['--resume', 'sess-1', '--fork-session'])
    const snapAt = args.indexOf('--system-prompt-snapshot')
    expect(args[snapAt + 1]).toBe('off')
  })

  it('turns the system prompt snapshot off on a resume so current steers apply', async () => {
    await start({ conversationId: 'snap', cwd: '/tmp', resumeSessionId: 'sess-3' })
    const args = spawned[0]
    const snapAt = args.indexOf('--system-prompt-snapshot')
    expect(snapAt).toBeGreaterThanOrEqual(0)
    expect(args[snapAt + 1]).toBe('off')
  })

  it('leaves the snapshot default alone on a fresh session', async () => {
    await start({ conversationId: 'fresh', cwd: '/tmp' })
    expect(spawned[0]).not.toContain('--resume')
    expect(spawned[0]).not.toContain('--system-prompt-snapshot')
  })

  it('resumes without --fork-session when fork was not asked', async () => {
    await start({ conversationId: 'resume', cwd: '/tmp', resumeSessionId: 'sess-2' })
    expect(spawned[0]).toContain('--resume')
    expect(spawned[0]).not.toContain('--fork-session')
  })

  it('never pushes --fork-session without a resume id', async () => {
    await start({ conversationId: 'flag-only', cwd: '/tmp', forkSession: true })
    expect(spawned[0]).not.toContain('--resume')
    expect(spawned[0]).not.toContain('--fork-session')
  })
})

describe('ClaudeStreamSession reply streaming', () => {
  // The parser asks per content block, so the switch reaches live sessions.
  async function streamRepliesFn(): Promise<() => boolean> {
    const attach = vi.spyOn(streamParserService, 'attach')
    await start({ conversationId: 'stream-fn', cwd: '/tmp' })
    const fn = attach.mock.calls[0][6]
    attach.mockRestore()
    expect(fn).toBeTypeOf('function')
    return fn as () => boolean
  }

  it.each([true, false, undefined])(
    'always passes --include-partial-messages (chat.claudeStreamReplies = %s)',
    async (value) => {
      if (value !== undefined) settingOverrides['chat.claudeStreamReplies'] = value
      await start({ conversationId: 'stream-flag', cwd: '/tmp' })
      expect(spawned[0]).toContain('--include-partial-messages')
    }
  )

  it('hands the parser a function that follows the setting live', async () => {
    settingOverrides['chat.claudeStreamReplies'] = false
    const fn = await streamRepliesFn()
    expect(fn()).toBe(false)
    settingOverrides['chat.claudeStreamReplies'] = true
    expect(fn()).toBe(true)
  })

  it('streams when the setting is unreadable', async () => {
    settingOverrides['chat.claudeStreamReplies'] = true
    const fn = await streamRepliesFn()
    settingsThrow.value = true
    expect(fn()).toBe(true)
    settingsThrow.value = false
  })
})

describe('ClaudeStreamSession start that must be confirmed', () => {
  it.each([
    [false, true],
    [true, false]
  ])('waits to see whether the CLI is up (exits at once: %s)', async (exits, alive) => {
    cli.exitsAtOnce = exits
    const service = new ClaudeStreamSessionService()
    services.push(service)
    await service.start({ conversationId: 'retry', cwd: '/tmp', retryOfMessageId: 'u1' })
    cli.exitsAtOnce = false
    expect(service.isAlive('retry')).toBe(alive)
  })

  it.each([
    { resumeSessionId: 'gone' },
    { retryOfMessageId: 'u1' },
    {
      resumeSessionId: 's1',
      forkSession: true,
      rewind: { sessionId: 's1', entryId: 'refused' },
      retryOfMessageId: 'u1'
    }
  ])('does not report a CLI that quits before it is up as a crash (%o)', async (opts) => {
    const detach = vi.spyOn(streamParserService, 'detach')
    cli.exitsAtOnce = true
    await start({ conversationId: 'quits', cwd: '/tmp', ...opts })
    cli.exitsAtOnce = false
    expect(detach).not.toHaveBeenCalled()
    detach.mockRestore()
  })
})
