import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'

// `--fork-session` is a one-shot beside `--resume`. Without a resume id the
// flag is not a spawn arg: there is no session to fork.

const spawned: string[][] = []

vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  spawn: (_command: string, args: string[]) => {
    spawned.push([...args])
    const proc = new EventEmitter()
    const stdout = new EventEmitter()
    const stdin = Object.assign(new EventEmitter(), {
      write(data: string) {
        // The resume handshake is the same for a fork. Answer it so start()
        // settles without waiting out the confirm timeout.
        try {
          const msg = JSON.parse(data) as { request_id?: string; request?: { subtype?: string } }
          if (msg.request?.subtype === 'initialize' && msg.request_id) {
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
  onBroadcast: () => () => {}
}))
const settingOverrides: Record<string, unknown> = {}

vi.mock('../SettingsService', () => ({
  settingsService: {
    get: (key: string) =>
      key in settingOverrides
        ? settingOverrides[key]
        : key === 'chat.claudeSessionIdleTimeoutMinutes'
          ? 30
          : false
  }
}))
vi.mock('../KleronMcpService', () => ({
  kleronMcpService: { revoke: () => {}, revokeByConversation: () => {} }
}))
vi.mock('../projectState', () => ({ getWorkspaceSteer: () => null }))
vi.mock('../../kleron-tools/modeSteer', () => ({ currentExperienceModeSteer: () => null }))
vi.mock('../../preview/previewTarget', () => ({
  describePreviewTarget: () => '',
  getPreviewTargetRoot: () => null
}))

const { ClaudeStreamSessionService } = await import('../ClaudeStreamSession')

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

describe('ClaudeStreamSession reply streaming flag', () => {
  it('passes --include-partial-messages when chat.claudeStreamReplies is on', async () => {
    settingOverrides['chat.claudeStreamReplies'] = true
    await start({ conversationId: 'stream-on', cwd: '/tmp' })
    expect(spawned[0]).toContain('--include-partial-messages')
  })

  it('omits it when chat.claudeStreamReplies is off, leaving the rest of argv unchanged', async () => {
    settingOverrides['chat.claudeStreamReplies'] = true
    await start({ conversationId: 'stream-on', cwd: '/tmp' })
    settingOverrides['chat.claudeStreamReplies'] = false
    await start({ conversationId: 'stream-off', cwd: '/tmp' })
    const [on, off] = spawned
    expect(off).not.toContain('--include-partial-messages')
    expect(on.filter((a) => a !== '--include-partial-messages')).toEqual(off)
  })
})
