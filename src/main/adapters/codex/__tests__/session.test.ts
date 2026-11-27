import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../services/SettingsService', () => ({ settingsService: { get: () => false } }))
vi.mock('../../perTurnCliSession', () => ({ PerTurnCliSession: class {} }))

import { codexChatSandboxArgs } from '../session'

describe('codexChatSandboxArgs (chat.codexSandbox)', () => {
  it('bypasses the sandbox only while the setting is off', () => {
    expect(codexChatSandboxArgs(false)).toEqual(['--dangerously-bypass-approvals-and-sandbox'])
  })

  it('uses -c config keys when sandboxed, which `codex exec resume` accepts too', () => {
    const args = codexChatSandboxArgs(true)
    expect(args).toEqual(['-c', 'sandbox_mode="workspace-write"', '-c', 'approval_policy="never"'])
    expect(args).not.toContain('--sandbox')
    expect(args.join(' ')).not.toContain('dangerously')
  })
})
