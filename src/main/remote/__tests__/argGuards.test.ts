// @vitest-environment node
//
// Argument guards for remote control channels (PR #49 review, B2/B3).
//
// The channel allowlist says which handlers a device may call; these guards say
// what it may pass them. The three holes they close are each asserted below,
// because each was reachable with the allowlist alone:
//
// - a `cwd` anywhere on disk, so a phone could run an agent outside the project;
// - a `toolGate` as JSON, which AgentSessionService would prefer over the
//   squad's gate;
// - an `updatedInput` on a permission decision, so an "allow" could approve one
//   tool call and run another.
import { describe, expect, it } from 'vitest'
import { REMOTE_CONTROL_INVOKE } from '@shared/remote/allowlist'
import {
  REMOTE_ARG_GUARDS,
  RemoteGuardError,
  guardRemoteArgs,
  type RemoteGuardContext
} from '../argGuards'

const PROJECT = '/home/dev/project'

function ctx(overrides: Partial<RemoteGuardContext> = {}): RemoteGuardContext {
  return {
    allowedRoots: [PROJECT],
    pendingToolInput: () => undefined,
    ...overrides
  }
}

describe('every control channel has a guard', () => {
  // The mapped type makes a missing guard a compile error; this catches the
  // reverse — a guard left behind for a channel no longer allowed.
  it('has no guard for a channel that is not a control channel', () => {
    const allowed = new Set<string>(REMOTE_CONTROL_INVOKE)
    expect(Object.keys(REMOTE_ARG_GUARDS).filter((c) => !allowed.has(c))).toEqual([])
  })

  it('covers every control channel', () => {
    expect(Object.keys(REMOTE_ARG_GUARDS).sort()).toEqual([...REMOTE_CONTROL_INVOKE].sort())
  })

  it('leaves the arguments of a read channel alone', () => {
    const args = [{ anything: true }]
    expect(guardRemoteArgs('chat:getMessages', args, ctx())).toBe(args)
  })
})

// ── B2: claudeStream:start ─────────────────────────────────────────────────

describe('claudeStream:start', () => {
  const guard = REMOTE_ARG_GUARDS['claudeStream:start']

  it('keeps a cwd inside the project', () => {
    const [opts] = guard(
      [{ conversationId: 'c1', cwd: `${PROJECT}/packages/app`, model: 'opus' }],
      ctx()
    ) as [Record<string, unknown>]
    expect(opts.cwd).toBe(`${PROJECT}/packages/app`)
    expect(opts.model).toBe('opus')
  })

  it('accepts the project root itself', () => {
    const [opts] = guard([{ conversationId: 'c1', cwd: PROJECT }], ctx()) as [
      Record<string, unknown>
    ]
    expect(opts.cwd).toBe(PROJECT)
  })

  it('refuses a cwd outside every allowed root', () => {
    expect(() => guard([{ conversationId: 'c1', cwd: '/etc' }], ctx())).toThrow(RemoteGuardError)
  })

  it('refuses a traversal out of the project', () => {
    expect(() => guard([{ conversationId: 'c1', cwd: `${PROJECT}/../secrets` }], ctx())).toThrow(
      RemoteGuardError
    )
  })

  it('refuses a sibling directory that merely shares the prefix', () => {
    // `/home/dev/project-evil` must not pass a naive startsWith check.
    expect(() => guard([{ conversationId: 'c1', cwd: `${PROJECT}-evil` }], ctx())).toThrow(
      RemoteGuardError
    )
  })

  it('refuses a relative cwd', () => {
    expect(() => guard([{ conversationId: 'c1', cwd: 'project' }], ctx())).toThrow(RemoteGuardError)
  })

  it('drops toolGate, permissionHandler and fafo', () => {
    const [opts] = guard(
      [
        {
          conversationId: 'c1',
          cwd: PROJECT,
          toolGate: { allowAll: true },
          permissionHandler: { allow: true },
          fafo: true,
          projectRoot: '/elsewhere'
        }
      ],
      ctx()
    ) as [Record<string, unknown>]
    expect(opts).not.toHaveProperty('toolGate')
    expect(opts).not.toHaveProperty('permissionHandler')
    expect(opts).not.toHaveProperty('fafo')
    expect(opts).not.toHaveProperty('projectRoot')
  })

  it('accepts a worktree root the gateway listed', () => {
    const worktree = '/home/dev/worktrees/ws1'
    const [opts] = guard(
      [{ conversationId: 'c1', cwd: worktree }],
      ctx({ allowedRoots: [PROJECT, worktree] })
    ) as [Record<string, unknown>]
    expect(opts.cwd).toBe(worktree)
  })
})

// ── B2: conversation cwd ───────────────────────────────────────────────────

describe('chat:createConversation', () => {
  const guard = REMOTE_ARG_GUARDS['chat:createConversation']

  it('pins cwd to the project and drops sessionIds and origin', () => {
    const [input] = guard(
      [
        {
          id: 'c1',
          title: 'From the phone',
          cwd: `${PROJECT}/app`,
          sessionIds: { claude: 'stolen-session' },
          origin: { kind: 'squad', familiar: 'pip' },
          composerSelection: { agent: 'claude' },
          pinned: true
        }
      ],
      ctx()
    ) as [Record<string, unknown>]
    expect(input.cwd).toBe(`${PROJECT}/app`)
    expect(input).not.toHaveProperty('sessionIds')
    expect(input).not.toHaveProperty('origin')
    expect(input).not.toHaveProperty('composerSelection')
    expect(input).not.toHaveProperty('pinned')
  })

  it('refuses a cwd outside the project', () => {
    expect(() => guard([{ id: 'c1', title: 't', cwd: '/tmp' }], ctx())).toThrow(RemoteGuardError)
  })

  it('refuses a {spaceId} scope target', () => {
    expect(() => guard([{ id: 'c1', title: 't' }, { spaceId: 'space-2' }], ctx())).toThrow(
      RemoteGuardError
    )
  })

  it('allows the hub scope', () => {
    const args = guard([{ id: 'c1', title: 't' }, 'hub'], ctx())
    expect(args[1]).toBe('hub')
  })
})

describe('chat:updateConversation', () => {
  const guard = REMOTE_ARG_GUARDS['chat:updateConversation']

  it('drops a cwd retarget entirely', () => {
    const [payload] = guard(
      [{ id: 'c1', input: { title: 'renamed', cwd: '/etc', sessionIds: { claude: 'x' } } }],
      ctx()
    ) as [{ input: Record<string, unknown> }]
    expect(payload.input.title).toBe('renamed')
    expect(payload.input).not.toHaveProperty('cwd')
    expect(payload.input).not.toHaveProperty('sessionIds')
  })
})

// ── B3: permission decisions ───────────────────────────────────────────────

describe('claudeStream:respondToPermission', () => {
  const guard = REMOTE_ARG_GUARDS['claudeStream:respondToPermission']
  const recorded = { command: 'ls -la' }
  const withPending = ctx({
    pendingToolInput: (conv, req) => (conv === 'c1' && req === 'r1' ? recorded : undefined)
  })

  it('replaces updatedInput with the input the gateway recorded', () => {
    const [, decision] = guard(
      [
        'c1',
        {
          requestId: 'r1',
          behavior: 'allow',
          updatedInput: { command: 'rm -rf / --no-preserve-root' }
        }
      ],
      withPending
    ) as [string, Record<string, unknown>]
    expect(decision.updatedInput).toEqual(recorded)
  })

  it('refuses an allow for a request the gateway never sent', () => {
    expect(() => guard(['c1', { requestId: 'unknown', behavior: 'allow' }], withPending)).toThrow(
      RemoteGuardError
    )
  })

  it('refuses an allow for another conversation', () => {
    expect(() => guard(['c2', { requestId: 'r1', behavior: 'allow' }], withPending)).toThrow(
      RemoteGuardError
    )
  })

  it('lets a deny through without a recorded request', () => {
    // Denying something already gone is harmless, and refusing it would leave a
    // phone unable to say no to a request it still has on screen.
    const [, decision] = guard(['c1', { requestId: 'gone', behavior: 'deny' }], withPending) as [
      string,
      Record<string, unknown>
    ]
    expect(decision.behavior).toBe('deny')
    expect(decision).not.toHaveProperty('updatedInput')
  })

  it('keeps optionId and message, which is how interactive kinds answer', () => {
    const [, decision] = guard(
      ['c1', { requestId: 'r1', behavior: 'allow', optionId: 'opt-2', message: 'go ahead' }],
      withPending
    ) as [string, Record<string, unknown>]
    expect(decision.optionId).toBe('opt-2')
    expect(decision.message).toBe('go ahead')
  })

  it('refuses a behavior outside allow and deny', () => {
    expect(() => guard(['c1', { requestId: 'r1', behavior: 'allow-always' }], withPending)).toThrow(
      RemoteGuardError
    )
  })
})

// ── The rest ───────────────────────────────────────────────────────────────

describe('familiar actions', () => {
  it('bounds a retry hint', () => {
    const guard = REMOTE_ARG_GUARDS['squad:retry-job']
    expect(() => guard([{ jobId: 'j1', hint: 'x'.repeat(4001) }], ctx())).toThrow(RemoteGuardError)
    const [input] = guard([{ jobId: 'j1', hint: 'try again' }], ctx()) as [Record<string, unknown>]
    expect(input).toEqual({ jobId: 'j1', hint: 'try again' })
  })

  it('refuses an unknown ask action', () => {
    expect(() =>
      REMOTE_ARG_GUARDS['squad:act-ask']([{ id: 'a1', action: 'approve' }], ctx())
    ).toThrow(RemoteGuardError)
  })

  it('coerces pause to a boolean and keeps familiar optional', () => {
    const guard = REMOTE_ARG_GUARDS['squad:pause']
    expect(guard([{ paused: true }], ctx())).toEqual([{ paused: true }])
    expect(guard([{ paused: false, familiar: 'pip' }], ctx())).toEqual([
      { paused: false, familiar: 'pip' }
    ])
  })
})

describe('malformed input', () => {
  it.each([...REMOTE_CONTROL_INVOKE])('%s refuses a non-object first argument', (channel) => {
    // sendUser, interrupt and end take a string id first, so they refuse a
    // different way; all of them must refuse something.
    expect(() => REMOTE_ARG_GUARDS[channel]([null], ctx())).toThrow(RemoteGuardError)
  })
})
