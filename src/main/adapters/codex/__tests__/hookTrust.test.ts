import { chmod, mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { shellHookScriptSource } from '../../../services/delegate/shellGate'
import {
  CODEX_SESSION_HOOK_KEY,
  findKleronHook,
  isCodexSessionHookKey,
  requireTrustedKleronHook,
  trustOverride,
  verifyGateScript
} from '../hookTrust'

const HASH = 'sha256:' + 'a'.repeat(64)
const expected = { command: 'HOOK', matcher: '*' }
const ours = {
  key: CODEX_SESSION_HOOK_KEY,
  eventName: 'preToolUse',
  handlerType: 'command',
  command: 'HOOK',
  matcher: '*',
  enabled: true,
  async: false,
  source: 'sessionFlags',
  currentHash: HASH,
  trustStatus: 'untrusted'
}
const user = { ...ours, key: '/home/u/.codex/config.toml:pre_tool_use:0:0', source: 'user' }
const list = (...hooks: object[]): unknown => ({
  data: [{ cwd: '/w', hooks, errors: [], warnings: [] }]
})

describe('findKleronHook', () => {
  it('finds only our session-flag hook beside the user own hooks', () => {
    expect(findKleronHook(list(user, ours), expected)).toEqual({
      key: CODEX_SESSION_HOOK_KEY,
      hash: HASH,
      trusted: false
    })
    expect(findKleronHook(list({ ...ours, trustStatus: 'trusted' }), expected)?.trusted).toBe(true)
  })

  it.each([
    ['another command', { command: 'OTHER' }],
    ['another matcher', { matcher: 'Bash' }],
    ['another key', { key: '/<session-flags>/config.toml:pre_tool_use:1:0' }],
    ['another event', { eventName: 'postToolUse' }],
    ['disabled', { enabled: false }],
    ['async', { async: true }],
    ['a malformed hash', { currentHash: 'sha256:x"} evil' }]
  ])('rejects %s', (_, change) => {
    expect(findKleronHook(list({ ...ours, ...change }), expected)).toBeNull()
  })

  it('rejects a second session-flag hook, no listing or several cwds', () => {
    expect(findKleronHook(list(ours, { ...ours, command: 'X' }), expected)).toBeNull()
    expect(findKleronHook(list(user), expected)).toBeNull()
    expect(findKleronHook({ data: [] }, expected)).toBeNull()
    expect(findKleronHook(null, expected)).toBeNull()
  })
  it('accepts Windows drive-prefixed session-flag hook keys', () => {
    const winKey = 'C:\\<session-flags>\\config.toml:pre_tool_use:0:0'
    expect(isCodexSessionHookKey(winKey)).toBe(true)
    expect(isCodexSessionHookKey('D:\\<session-flags>\\config.toml:pre_tool_use:1:0')).toBe(false)
    expect(findKleronHook(list({ ...ours, key: winKey }), expected)).toEqual({
      key: winKey,
      hash: HASH,
      trusted: false
    })
    expect(trustOverride({ key: winKey, hash: HASH })).toEqual([
      '-c',
      `hooks.state={${JSON.stringify(winKey)}={trusted_hash="${HASH}"}}`
    ])
  })
})

describe('requireTrustedKleronHook', () => {
  it('returns the hook when trusted', () => {
    expect(requireTrustedKleronHook(list({ ...ours, trustStatus: 'trusted' }), expected)).toEqual({
      key: CODEX_SESSION_HOOK_KEY,
      hash: HASH,
      trusted: true
    })
  })

  it('throws on untrusted or missing hook by default (fail-closed)', () => {
    expect(() => requireTrustedKleronHook(list(ours), expected)).toThrow('trust')
    expect(() => requireTrustedKleronHook(list(user), expected)).toThrow('trust')
  })

  it('returns null without throwing when failOpen is true', () => {
    expect(requireTrustedKleronHook(list(ours), expected, { failOpen: true })).toBeNull()
    expect(requireTrustedKleronHook(list(user), expected, { failOpen: true })).toBeNull()
  })
})

describe('trustOverride', () => {
  it('trusts exactly our key and hash as an inline table', () => {
    expect(trustOverride({ key: CODEX_SESSION_HOOK_KEY, hash: HASH })).toEqual([
      '-c',
      `hooks.state={"${CODEX_SESSION_HOOK_KEY}"={trusted_hash="${HASH}"}}`
    ])
  })

  it('refuses any other key or hash', () => {
    expect(() => trustOverride({ key: 'x', hash: HASH })).toThrow()
    expect(() => trustOverride({ key: CODEX_SESSION_HOOK_KEY, hash: 'sha256:1"}' })).toThrow()
  })
})

describe.skipIf(process.platform === 'win32')('verifyGateScript', () => {
  let root: string | undefined
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true })
    root = undefined
  })

  async function script(content = shellHookScriptSource()): Promise<string> {
    root = await mkdtemp(join(tmpdir(), 'kleron-hook-'))
    const dir = join(root, 'run')
    await mkdir(dir, { mode: 0o700 })
    const file = join(dir, 'shell-gate.cjs')
    await writeFile(file, content, { mode: 0o600 })
    return file
  }

  it('accepts the unchanged script in an owner-only directory', async () => {
    await expect(verifyGateScript(await script())).resolves.toBeUndefined()
  })

  it('refuses a modified, writable or missing script', async () => {
    await expect(verifyGateScript(await script('exit 0'))).rejects.toThrow('modified')
    const file = await script()
    await chmod(file, 0o666)
    await expect(verifyGateScript(file)).rejects.toThrow('permissions')
    await chmod(file, 0o600)
    await chmod(join(file, '..'), 0o777)
    await expect(verifyGateScript(file)).rejects.toThrow('permissions')
    await expect(verifyGateScript(join(root!, 'none', 'shell-gate.cjs'))).rejects.toThrow('missing')
  })
})
