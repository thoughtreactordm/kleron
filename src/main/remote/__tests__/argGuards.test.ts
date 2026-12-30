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
import { AGENT_BRANDS } from '@shared/adapters/types'
import { REMOTE_CONTROL_INVOKE } from '@shared/remote/allowlist'
import {
  REMOTE_ARG_GUARDS,
  RemoteGuardError,
  guardRemoteArgs,
  type RemoteGuardContext
} from '../argGuards'

const PROJECT = '/home/dev/project'
// A worktree lives under its owning folder, so the open project's passes D13
// and another project's does not.
const WORKTREE = `${PROJECT}/.claude/worktrees/wt-1`
const FOREIGN_WORKTREE = '/home/dev/other-project/.claude/worktrees/wt-9'

function ctx(overrides: Partial<RemoteGuardContext> = {}): RemoteGuardContext {
  return {
    allowedRoots: [PROJECT],
    knownSpacePaths: [PROJECT],
    knownSessionIds: [],
    conversationWorktree: null,
    effortCeiling: 'unlimited',
    pendingRequest: () => undefined,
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

  it('passes the model through for a chat that has a worktree', () => {
    const [opts] = guard(
      [{ conversationId: 'c1', cwd: `${PROJECT}/packages/app`, model: 'opus' }],
      ctx({ conversationWorktree: WORKTREE })
    ) as [Record<string, unknown>]
    expect(opts.cwd).toBe(WORKTREE)
    expect(opts.model).toBe('opus')
  })

  it('holds an effort to the desk\u2019s ceiling, whatever the device asks for', () => {
    // The renderer bounds a pick before it sends it, but `effort` reaches the
    // CLI as `--effort <value>`: a device calling the gateway directly skips
    // that, so the bound has to exist here too.
    const [opts] = guard(
      [{ conversationId: 'c1', effort: 'max', brand: 'claude' }],
      ctx({ conversationWorktree: WORKTREE, effortCeiling: 'medium' })
    ) as [Record<string, unknown>]
    expect(opts.effort).toBe('medium')
  })

  it('leaves an effort the ceiling allows alone', () => {
    const [opts] = guard(
      [{ conversationId: 'c1', effort: 'low', brand: 'claude' }],
      ctx({ conversationWorktree: WORKTREE, effortCeiling: 'medium' })
    ) as [Record<string, unknown>]
    expect(opts.effort).toBe('low')
  })

  it('refuses a value that is not an effort level at all', () => {
    expect(() =>
      guard([{ conversationId: 'c1', effort: 'bogus' }], ctx({ conversationWorktree: WORKTREE }))
    ).toThrow(RemoteGuardError)
  })

  it('drops an effort the brand does not have', () => {
    // `ultracode` is Claude's alone; another brand would be handed a flag it does
    // not know, so the brand's own set bounds it before the ceiling does.
    const [opts] = guard(
      [{ conversationId: 'c1', effort: 'ultracode', brand: 'cursor' }],
      ctx({ conversationWorktree: WORKTREE })
    ) as [Record<string, unknown>]
    expect(opts.effort).toBe('xhigh')
  })

  it('runs at the ceiling when the device sends no effort at all', () => {
    // The desktop resolves a null pick to the richest level the ceiling allows,
    // so an omitted field must not hand the CLI its own default instead.
    const [opts] = guard(
      [{ conversationId: 'c1', brand: 'claude' }],
      ctx({ conversationWorktree: WORKTREE, effortCeiling: 'medium' })
    ) as [Record<string, unknown>]
    expect(opts.effort).toBe('medium')
  })

  it('sends no effort with no ceiling to hold it to', () => {
    const [opts] = guard(
      [{ conversationId: 'c1', brand: 'claude' }],
      ctx({ conversationWorktree: WORKTREE, effortCeiling: 'unlimited' })
    ) as [Record<string, unknown>]
    expect('effort' in opts).toBe(false)
  })

  it('refuses a Claude-only level with no brand to carry it', () => {
    // Clamping it silently would downgrade a Claude chat to `xhigh` for want of
    // a field the device could simply have sent.
    expect(() =>
      guard([{ conversationId: 'c1', effort: 'max' }], ctx({ conversationWorktree: WORKTREE }))
    ).toThrow(RemoteGuardError)
  })

  it('runs in the conversation worktree, whatever cwd the device asked for', () => {
    const [opts] = guard(
      [{ conversationId: 'c1', cwd: `${PROJECT}/packages/app` }],
      ctx({ conversationWorktree: WORKTREE })
    ) as [Record<string, unknown>]
    expect(opts.cwd).toBe(WORKTREE)
  })

  it('refuses every path for a chat with no worktree, not just the root', () => {
    // A phone can't cut one (`worktree:` is denied), and `resolveStreamCwd`
    // treats that refusal as "git couldn't" and falls back to the root — so the
    // phone would run on the live branch, quietly (review).
    //
    // Refusing only the bare root was not enough: `projectPath` has already
    // proved the path is under a root, and everything under a root that isn't a
    // worktree is the live branch. `<root>/docs` ran there exactly as `<root>`
    // did, and `<root>/.claude/worktrees/<another chat's>` was a second
    // isolation failure on top (review, round 6).
    for (const cwd of [
      PROJECT,
      `${PROJECT}/docs`,
      `${PROJECT}/.claude/worktrees/someone-elses`,
      WORKTREE
    ]) {
      expect(() => guard([{ conversationId: 'c1', cwd }], ctx())).toThrow(RemoteGuardError)
    }
  })

  it('refuses a brand this desktop does not know', () => {
    // Not cosmetic: the gateway reads `sessionIds[brand]` to decide what may be
    // resumed, and that map holds `<brand>AgentId` markers, so a free-text
    // brand aimed the lookup at a key of the device's choosing (review, round
    // 7).
    for (const brand of ['kiroAgentId', 'claudeAgentId', 'claudeFork', '']) {
      expect(() =>
        guard(
          [{ conversationId: 'c1', cwd: PROJECT, brand }],
          ctx({ conversationWorktree: WORKTREE })
        )
      ).toThrow(RemoteGuardError)
    }

    // Every registered brand still passes, so this is a check and not a
    // claude-only allowlist.
    for (const brand of AGENT_BRANDS) {
      const [opts] = guard(
        [{ conversationId: 'c1', cwd: PROJECT, brand }],
        ctx({ conversationWorktree: WORKTREE })
      ) as [Record<string, unknown>]
      expect(opts.brand).toBe(brand)
    }
  })

  it('refuses a bound worktree outside every allowed root', () => {
    // The records keep a bucket per owning folder and leave folders outside the
    // open workspace untouched, so a conversation from a project that isn't
    // open resolves to a path D13 doesn't cover (review, round 6).
    expect(() =>
      guard(
        [{ conversationId: 'c1', cwd: `${PROJECT}/docs` }],
        ctx({ conversationWorktree: FOREIGN_WORKTREE })
      )
    ).toThrow(RemoteGuardError)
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
      ctx({ conversationWorktree: WORKTREE, allowedRoots: [PROJECT, WORKTREE] })
    ) as [Record<string, unknown>]
    expect(opts).not.toHaveProperty('toolGate')
    expect(opts).not.toHaveProperty('permissionHandler')
    expect(opts).not.toHaveProperty('fafo')
    expect(opts).not.toHaveProperty('projectRoot')
  })

  it('resumes a session the conversation already owns', () => {
    const [opts] = guard(
      [{ conversationId: 'c1', cwd: PROJECT, resumeSessionId: 'sess-1', forkSession: true }],
      ctx({ knownSessionIds: ['sess-1', 'sess-2'], conversationWorktree: WORKTREE })
    ) as [Record<string, unknown>]
    expect(opts.resumeSessionId).toBe('sess-1')
    expect(opts.forkSession).toBe(true)
  })

  it('refuses a session id the conversation does not own', () => {
    // Refused, not dropped. Dropping it leaves the renderer believing it
    // resumed, so it skips the history injection and the agent gets a bare
    // prompt — the whole thread, silently gone (review).
    // Each of these carries a worktree, so the refusal is about the resume and
    // not about isolation — two rules that both throw `RemoteGuardError`.
    expect(() =>
      guard(
        [{ conversationId: 'c1', cwd: PROJECT, resumeSessionId: 'someone-elses' }],
        ctx({ knownSessionIds: ['sess-1'], conversationWorktree: WORKTREE })
      )
    ).toThrow(/does not belong to this conversation/)
  })

  it('refuses a cut session, so the renderer sends the history instead', () => {
    expect(() =>
      guard(
        [
          {
            conversationId: 'c1',
            cwd: PROJECT,
            resumeSessionId: 'sess-1',
            rewind: { sessionId: 'sess-1', entryId: 'e1' }
          }
        ],
        ctx({ knownSessionIds: ['sess-1'], conversationWorktree: WORKTREE })
      )
    ).toThrow(/earlier point/)
  })

  it('refuses any resume when the conversation has no sessions to resume', () => {
    expect(() =>
      guard(
        [{ conversationId: 'c1', cwd: PROJECT, resumeSessionId: 'sess-1' }],
        ctx({ conversationWorktree: WORKTREE })
      )
    ).toThrow(/does not belong to this conversation/)
  })

  it('ignores forkSession when there is no resume to fork', () => {
    const [opts] = guard(
      [{ conversationId: 'c1', cwd: PROJECT, forkSession: true }],
      ctx({ conversationWorktree: WORKTREE })
    ) as [Record<string, unknown>]
    expect(opts).not.toHaveProperty('forkSession')
  })

  it('reaches a listed worktree through its binding, not the device', () => {
    // The gateway may list a worktree among the allowed roots, but the device
    // asking for one proves nothing: with no binding it is indistinguishable
    // from a bare root, and refusing is the safe direction. Bound, it is used.
    expect(() =>
      guard([{ conversationId: 'c1', cwd: WORKTREE }], ctx({ allowedRoots: [PROJECT, WORKTREE] }))
    ).toThrow(RemoteGuardError)

    const [opts] = guard(
      [{ conversationId: 'c1', cwd: PROJECT }],
      ctx({ allowedRoots: [PROJECT, WORKTREE], conversationWorktree: WORKTREE })
    ) as [Record<string, unknown>]
    expect(opts.cwd).toBe(WORKTREE)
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
      ctx({ conversationWorktree: WORKTREE, allowedRoots: [PROJECT, WORKTREE] })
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

  it('drops the scope target, so the chat lands in the space the request named', () => {
    // §3.8 / R1-8. `{ spaceId }` named another space, which D13 refuses; 'hub'
    // would create a chat with no space of its own, whose board and wiki tools
    // then refuse every call. Neither reaches the handler, and the one
    // remaining answer — the request's space — is the one it resolves.
    for (const scope of ['hub', 'space', { spaceId: 'space-2' }]) {
      expect(guard([{ id: 'c1', title: 't' }, scope], ctx())).toHaveLength(1)
    }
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
  const pending = { toolName: 'Bash', toolInput: recorded }
  const withPending = ctx({
    pendingRequest: (conv, req) => (conv === 'c1' && req === 'r1' ? pending : undefined)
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

  it('keeps optionId and message, which is how ExitPlanMode answers', () => {
    const [, decision] = guard(
      ['c1', { requestId: 'r1', behavior: 'allow', optionId: 'opt-2', message: 'go ahead' }],
      withPending
    ) as [string, Record<string, unknown>]
    expect(decision.optionId).toBe('opt-2')
    expect(decision.message).toBe('go ahead')
    // ExitPlanMode needs no input exception: its answer is behavior + optionId,
    // so the recorded input still stands unchanged.
    expect(decision.updatedInput).toEqual(recorded)
  })

  it('refuses an allow for a request that is no longer open', () => {
    // Retirement itself is the gateway's, after the dispatch — see
    // `gateway.test.ts`. What the guard owns is the refusal that follows.
    const gone = ctx({ pendingRequest: () => undefined })
    expect(() => guard(['c1', { requestId: 'r1', behavior: 'allow' }], gone)).toThrow(
      RemoteGuardError
    )
  })

  describe('AskUserQuestion, the one input exception', () => {
    const asked = {
      toolName: 'AskUserQuestion',
      toolInput: { questions: [{ question: 'Ship it?', options: ['yes', 'no'] }] }
    }
    const withQuestion = ctx({
      pendingRequest: (conv, req) => (conv === 'c1' && req === 'q1' ? asked : undefined)
    })

    it("merges the device's answers onto the recorded input", () => {
      const [, decision] = guard(
        [
          'c1',
          {
            requestId: 'q1',
            behavior: 'allow',
            updatedInput: {
              answers: { 'Ship it?': 'yes' },
              annotations: { 'Ship it?': { notes: 'after the review' } }
            }
          }
        ],
        withQuestion
      ) as [string, Record<string, unknown>]
      expect(decision.updatedInput).toEqual({
        questions: asked.toolInput.questions,
        answers: { 'Ship it?': 'yes' },
        annotations: { 'Ship it?': { notes: 'after the review' } }
      })
    })

    it('drops anything else the device puts in updatedInput', () => {
      const [, decision] = guard(
        [
          'c1',
          {
            requestId: 'q1',
            behavior: 'allow',
            updatedInput: { answers: { 'Ship it?': 'yes' }, command: 'rm -rf /', questions: [] }
          }
        ],
        withQuestion
      ) as [string, Record<string, unknown>]
      const input = decision.updatedInput as Record<string, unknown>
      expect(input).not.toHaveProperty('command')
      // `questions` came back from the recording, not from the device.
      expect(input.questions).toEqual(asked.toolInput.questions)
    })

    it('refuses an answer that is not a string', () => {
      expect(() =>
        guard(
          [
            'c1',
            { requestId: 'q1', behavior: 'allow', updatedInput: { answers: { q: { evil: 1 } } } }
          ],
          withQuestion
        )
      ).toThrow(RemoteGuardError)
    })

    it('does not grant the exception to any other tool', () => {
      const [, decision] = guard(
        [
          'c1',
          { requestId: 'r1', behavior: 'allow', updatedInput: { answers: { q: 'injected' } } }
        ],
        withPending
      ) as [string, Record<string, unknown>]
      expect(decision.updatedInput).toEqual(recorded)
    })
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

describe('space:open (R1-7)', () => {
  const PARKED = '/home/dev/parked-project'
  const known = (): RemoteGuardContext => ctx({ knownSpacePaths: [PROJECT, PARKED] })

  it('opens a space the registry already holds, live or not', () => {
    // Not restricted to `allowedRoots`: the point of the channel is to open a
    // space that is *not* the one the request is addressed to.
    expect(REMOTE_ARG_GUARDS['space:open']([{ kind: 'project', path: PARKED }], known())).toEqual([
      { kind: 'project', path: PARKED }
    ])
  })

  it('refuses a folder this Kleron has never opened', () => {
    // The channel takes a path, so without this a phone could claim any folder
    // on the disk as a space and start its watchers.
    expect(() =>
      REMOTE_ARG_GUARDS['space:open']([{ kind: 'project', path: '/etc' }], known())
    ).toThrow(/not one this Kleron has opened/)
  })

  it('refuses a relative path and a traversal out of a known one', () => {
    expect(() =>
      REMOTE_ARG_GUARDS['space:open']([{ kind: 'project', path: 'project' }], known())
    ).toThrow(/absolute path/)
    expect(() =>
      REMOTE_ARG_GUARDS['space:open'](
        [{ kind: 'project', path: `${PARKED}/../elsewhere` }],
        known()
      )
    ).toThrow(RemoteGuardError)
  })

  it('drops a name, so a device cannot rename a space through the back door', () => {
    expect(
      REMOTE_ARG_GUARDS['space:open'](
        [{ kind: 'project', path: PARKED, name: 'Not its name' }],
        known()
      )
    ).toEqual([{ kind: 'project', path: PARKED }])
  })

  it('refuses a kind that is neither project nor workspace', () => {
    expect(() => REMOTE_ARG_GUARDS['space:open']([{ kind: 'ssh', path: PARKED }], known())).toThrow(
      RemoteGuardError
    )
  })
})

describe('chat:buildHandoffContext', () => {
  const req = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    conversationId: 'c1',
    targetBrand: 'claude',
    targetAgentLabel: 'Opus 5.5',
    ...over
  })
  const guard = (over: Record<string, unknown> = {}): unknown[] =>
    REMOTE_ARG_GUARDS['chat:buildHandoffContext']([req(over)], ctx())

  it('keeps the fields that describe the thread and the agent it is going to', () => {
    expect(
      guard({
        targetModel: 'opus-5.5',
        targetContextLimit: 200_000,
        sinceMessageId: 'm1',
        excludeFromMessageId: 'm9'
      })
    ).toEqual([
      {
        conversationId: 'c1',
        targetBrand: 'claude',
        targetAgentLabel: 'Opus 5.5',
        targetModel: 'opus-5.5',
        targetContextLimit: 200_000,
        sinceMessageId: 'm1',
        excludeFromMessageId: 'm9'
      }
    ])
  })

  it('drops modeOverride, so the desk keeps its own handoff mode', () => {
    expect(guard({ modeOverride: 'verbatim' })).toEqual([req()])
  })

  it('drops a key it does not know', () => {
    expect(guard({ summaryModel: 'something-expensive' })).toEqual([req()])
  })

  it('refuses a brand it does not know', () => {
    // The brand picks the summary model, so it is the one field here that
    // reaches past the conversation's own history.
    expect(() => guard({ targetBrand: 'not-a-brand' })).toThrow(RemoteGuardError)
  })

  it('refuses a conversation id or label that is not a string', () => {
    expect(() => guard({ conversationId: 42 })).toThrow(/conversationId/)
    expect(() => guard({ targetAgentLabel: undefined })).toThrow(/targetAgentLabel/)
  })

  it('refuses a context limit that is not a whole number above zero', () => {
    for (const bad of [0, -1, 1.5, '200000', Number.POSITIVE_INFINITY]) {
      expect(() => guard({ targetContextLimit: bad })).toThrow(/above zero/)
    }
  })

  it('refuses a request that is not an object', () => {
    expect(() => REMOTE_ARG_GUARDS['chat:buildHandoffContext']([null], ctx())).toThrow(
      RemoteGuardError
    )
  })
})

describe('optional null args from JSON RPC', () => {
  it('claudeStream:sendUser omits a null or undefined images arg', () => {
    expect(REMOTE_ARG_GUARDS['claudeStream:sendUser'](['c1', 'hello', null], ctx())).toEqual([
      'c1',
      'hello'
    ])
    expect(REMOTE_ARG_GUARDS['claudeStream:sendUser'](['c1', 'hello', undefined], ctx())).toEqual([
      'c1',
      'hello'
    ])
    expect(
      REMOTE_ARG_GUARDS['claudeStream:sendUser'](
        ['c1', 'hello', [{ mediaType: 'image/png' }]],
        ctx()
      )
    ).toEqual(['c1', 'hello', [{ mediaType: 'image/png' }]])
  })

  it('claudeStream:sendUser keeps the message id, which the desk retries and rewinds by', () => {
    expect(REMOTE_ARG_GUARDS['claudeStream:sendUser'](['c1', 'hello', null, 'm1'], ctx())).toEqual([
      'c1',
      'hello',
      undefined,
      'm1'
    ])
    expect(() =>
      REMOTE_ARG_GUARDS['claudeStream:sendUser'](['c1', 'hello', null, { id: 'm1' }], ctx())
    ).toThrow(/messageId/)
  })

  it('claudeStream:interrupt omits a null or undefined opts arg', () => {
    expect(REMOTE_ARG_GUARDS['claudeStream:interrupt'](['c1', null], ctx())).toEqual(['c1'])
    expect(REMOTE_ARG_GUARDS['claudeStream:interrupt'](['c1', undefined], ctx())).toEqual(['c1'])
  })
})

describe('malformed input', () => {
  it.each([...REMOTE_CONTROL_INVOKE])('%s refuses a non-object first argument', (channel) => {
    // sendUser, interrupt and end take a string id first, so they refuse a
    // different way; all of them must refuse something.
    expect(() => REMOTE_ARG_GUARDS[channel]([null], ctx())).toThrow(RemoteGuardError)
  })
})
