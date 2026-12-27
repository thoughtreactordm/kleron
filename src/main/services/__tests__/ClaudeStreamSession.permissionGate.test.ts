import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PermissionHandler, PermissionHandlerRequest } from '../../../shared/permissions'

// A gated Claude session (WS31-8): `can_use_tool` goes to the start-time
// handler, never to the renderer, and its decision is written to stdin.

interface FakeProc extends EventEmitter {
  stdout: EventEmitter
  stderr: EventEmitter
  stdin: EventEmitter & { written: string[]; write: (data: string) => boolean; end: () => void }
  kill: () => boolean
}

const procs: FakeProc[] = []
const broadcasts: Array<{ channel: string; args: unknown[] }> = []

vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  spawn: () => {
    const stdin = Object.assign(new EventEmitter(), {
      written: [] as string[],
      write(data: string) {
        stdin.written.push(data)
        return true
      },
      end: () => {}
    })
    const proc = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      stdin,
      kill: () => true
    })
    procs.push(proc)
    return proc
  }
}))
vi.mock('../windowBroadcast', () => ({
  broadcast: (channel: string, ...args: unknown[]) => void broadcasts.push({ channel, args }),
  queueBroadcast: (channel: string, item: unknown) =>
    void broadcasts.push({ channel, args: [[item]] }),
  queueBroadcastText: (channel: string, id: string, data: string) =>
    void broadcasts.push({ channel, args: [{ id, data }] }),
  onBroadcast: () => () => {}
}))
vi.mock('../SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'chat.claudeSessionIdleTimeoutMinutes' ? 30 : false)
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

function canUseTool(requestId: string, command: string): string {
  return (
    JSON.stringify({
      type: 'control_request',
      request_id: requestId,
      request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command } }
    }) + '\n'
  )
}

function responses(proc: FakeProc): Array<Record<string, unknown>> {
  return proc.stdin.written
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((msg) => msg.type === 'control_response')
}

function permissionCards(): unknown[] {
  return broadcasts
    .filter((b) => b.channel === 'parser:event')
    .flatMap((b) => b.args[0] as Array<{ type: string }>)
    .filter((e) => e.type === 'agent:permission-request')
}

const tick = (): Promise<void> => new Promise((r) => setImmediate(r))

async function startGated(handler: PermissionHandler): Promise<{
  service: InstanceType<typeof ClaudeStreamSessionService>
  proc: FakeProc
}> {
  const service = new ClaudeStreamSessionService()
  await service.start({ conversationId: 'gated', cwd: '/tmp', permissionHandler: handler })
  return { service, proc: procs[procs.length - 1] }
}

afterEach(() => {
  procs.length = 0
  broadcasts.length = 0
})

describe('ClaudeStreamSession permission handler', () => {
  it('answers can_use_tool with the handler’s deny and reason, and shows no card', async () => {
    const seen: PermissionHandlerRequest[] = []
    const { service, proc } = await startGated(async (req) => {
      seen.push(req)
      return { requestId: 'ignored', behavior: 'deny', message: 'git push needs approval' }
    })
    proc.stdout.emit('data', Buffer.from(canUseTool('req-1', 'git push')))
    await tick()

    expect(seen).toHaveLength(1)
    expect(seen[0].conversationId).toBe('gated')
    expect(seen[0].request).toMatchObject({
      requestId: 'req-1',
      toolName: 'Bash',
      toolInput: { command: 'git push' }
    })
    expect(responses(proc)).toEqual([
      {
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: 'req-1',
          response: { behavior: 'deny', message: 'git push needs approval' }
        }
      }
    ])
    expect(permissionCards()).toEqual([])
    // The turn goes on: the session is alive and takes the next message.
    expect(service.isAlive('gated')).toBe(true)
    service.stop('gated', 'model-switch')
  })

  it('denies with the failure when the handler throws', async () => {
    const { service, proc } = await startGated(async () => {
      throw new Error('gate offline')
    })
    proc.stdout.emit('data', Buffer.from(canUseTool('req-2', 'ls')))
    await tick()
    expect(responses(proc)[0]).toMatchObject({
      response: {
        request_id: 'req-2',
        response: { behavior: 'deny', message: expect.stringContaining('gate offline') }
      }
    })
    service.stop('gated', 'model-switch')
  })

  it('refuses renderer replies and modes that skip the host', async () => {
    const { service, proc } = await startGated(async (req) => ({
      requestId: req.request.requestId,
      behavior: 'allow'
    }))
    expect(service.respondToPermission('gated', { requestId: 'x', behavior: 'allow' })).toBe(false)
    expect(service.setPermissionMode('gated', 'bypassPermissions')).toBe(false)
    expect(service.setPermissionMode('gated', 'acceptEdits')).toBe(false)
    expect(service.setPermissionMode('gated', 'default')).toBe(true)
    expect(responses(proc)).toEqual([])
    service.stop('gated', 'model-switch')
  })

  it('leaves an ungated session’s requests to the renderer', async () => {
    const service = new ClaudeStreamSessionService()
    await service.start({ conversationId: 'open', cwd: '/tmp' })
    const proc = procs[procs.length - 1]
    proc.stdout.emit('data', Buffer.from(canUseTool('req-3', 'ls')))
    await tick()
    expect(permissionCards()).toHaveLength(1)
    expect(responses(proc)).toEqual([])
    expect(service.respondToPermission('open', { requestId: 'req-3', behavior: 'allow' })).toBe(
      true
    )
    service.stop('open', 'model-switch')
  })
})
