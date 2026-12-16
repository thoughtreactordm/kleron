// @vitest-environment node
//
// The gateway's dispatch path (PR #49 review, S4).
//
// The allowlist test pins *what* a device may reach. This pins *how* the
// gateway reaches it: through the registered IPC handler, never around it.
// That matters for one reason in particular — `settings:getAll` blanks secrets
// in its handler (`src/main/ipc/settingsHandlers.ts:17`), so a gateway that
// read `settingsService.getAll()` directly would hand a paired phone every API
// token on the machine.
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'

const REMOTE_DIR = join(__dirname, '..')

function remoteSources(): { file: string; text: string }[] {
  return readdirSync(REMOTE_DIR, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.ts'))
    .map((e) => ({ file: e.name, text: readFileSync(join(REMOTE_DIR, e.name), 'utf-8') }))
}

describe('the gateway goes through the IPC handlers', () => {
  it('dispatches RPC through callInvokeHandler / callMessageHandler', () => {
    const gateway = readFileSync(join(REMOTE_DIR, 'RemoteGateway.ts'), 'utf-8')
    expect(gateway).toContain('callInvokeHandler(')
    expect(gateway).toContain('callMessageHandler(')
  })

  it('never imports a service that would bypass a handler', () => {
    // SettingsService is the one that matters (secrets), but the rule is
    // general: reaching a service directly skips whatever its handler does on
    // the way out. Listed by name so the failure says which import to remove.
    const banned = [
      'SettingsService',
      'ChatDatabase',
      'AgentSessionService',
      'KanbanService',
      'WikiService'
    ]
    const offences: string[] = []
    for (const { file, text } of remoteSources()) {
      // index.ts is the lifecycle module: it reads settings on purpose, to
      // decide whether the gateway runs at all, and serves no device request.
      if (file === 'index.ts') continue
      for (const service of banned) {
        if (new RegExp(`import[^;]*${service}`).test(text)) offences.push(`${file} → ${service}`)
      }
    }
    expect(offences).toEqual([])
  })

  it('applies the settings overlay to the settings:getAll result', () => {
    // The complement of the import ban: going through the handler gets secrets
    // blanked, and this adds the permission-mode overlay on top (review B1).
    const gateway = readFileSync(join(REMOTE_DIR, 'RemoteGateway.ts'), 'utf-8')
    expect(gateway).toContain('applyRemoteResultPolicy(channel, result)')
    expect(gateway).toContain('applyRemoteEventPolicy(channel, args)')
  })

  it('guards arguments before dispatching, not after', () => {
    const gateway = readFileSync(join(REMOTE_DIR, 'RemoteGateway.ts'), 'utf-8')
    const guardAt = gateway.indexOf('guardRemoteArgs(')
    const dispatchAt = gateway.indexOf('callInvokeHandler(')
    expect(guardAt).toBeGreaterThan(-1)
    expect(dispatchAt).toBeGreaterThan(guardAt)
    // And the guarded arguments are what gets dispatched, not the raw ones.
    expect(gateway).toContain('callInvokeHandler(channel as IpcInvokeChannel, safeArgs)')
    expect(gateway).toContain('callMessageHandler(channel as IpcSendChannel, safeArgs)')
  })
})

describe('the gateway binds loopback only (D1)', () => {
  it('listens on 127.0.0.1 and nothing else', () => {
    const gateway = readFileSync(join(REMOTE_DIR, 'RemoteGateway.ts'), 'utf-8')
    const listens = [...gateway.matchAll(/\.listen\(([^)]*)\)/g)].map((m) => m[1])
    expect(listens.length).toBeGreaterThan(0)
    for (const call of listens) expect(call).toContain("'127.0.0.1'")
    // No way to widen it: nothing reads a bind host from settings or env.
    expect(gateway).not.toMatch(/0\.0\.0\.0|::|bindHost|HOST/)
  })
})
