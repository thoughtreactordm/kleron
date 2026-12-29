import { afterEach, expect, it, vi } from 'vitest'

const HELPER = '/Users/sam/app/spawn-helper'
const pty = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }))
vi.mock('../../platform/ptyHelper', () => ({
  spawnPty: pty.spawn,
  ptySpawnHelperStatus: () => `node-pty helper: ${HELPER} mode=644`
}))
vi.mock('../../services/KleronMcpService', () => ({
  kleronMcpService: { revokeByTerminal: vi.fn() }
}))
vi.mock('../../services/StreamParserService', () => ({ streamParserService: {} }))
vi.mock('../../services/windowBroadcast', () => ({
  broadcast: vi.fn(),
  queueBroadcastText: vi.fn()
}))

import { setDiagnosticsSink } from '../../diagnostics/record'
import { spawnTerminal } from '../TerminalManager'

afterEach(() => setDiagnosticsSink(null))

it('records why a terminal failed without the paths in the message', () => {
  const sink = vi.fn()
  setDiagnosticsSink(sink)
  pty.spawn.mockImplementation(() => {
    throw Object.assign(new Error(`spawn failed at ${HELPER}`), { code: 'EACCES' })
  })
  spawnTerminal({
    id: 't1',
    cwd: '/Users/sam/secret-project',
    command: 'npm start',
    shell: '/bin/bash'
  })

  const record = sink.mock.calls.map(([r]) => r).find((r) => r.tag === 'terminal:spawn')
  expect(record.data).toMatchObject({
    tabId: 't1',
    code: 'EACCES',
    cwdMissing: true,
    helper: 'mode=644'
  })
  expect(JSON.stringify(record)).not.toMatch(/sam|secret-project/)
})
