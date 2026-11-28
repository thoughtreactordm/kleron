import { describe, expect, it } from 'vitest'
import type {
  Approval,
  FamiliarBrief,
  FamiliarCard,
  FamiliarNotice,
  Run
} from '../../../shared/familiar/types'
import { render as discordRender } from '../connectors/discord'
import {
  ACTION_ID_LIMIT,
  MESSAGE_LIMIT,
  PROSE_LIMIT,
  PROSE_TOTAL_LIMIT,
  approvalActionId,
  escapeText,
  formatText,
  joinRendered,
  parseApprovalAction,
  renderNotice,
  splitProse,
  type RenderStore
} from '../connectors/render'
import type { ConnectorConfig } from '../connectors/types'

const APPROVAL: Approval = {
  id: '01JCZ6Y8Q2V0K4M7N9P1R3S5T7',
  runId: 'run1',
  action: 'push',
  brand: 'claude',
  tool: 'Bash',
  summary: 'git push origin familiar/ws31-70',
  why: 'Tests and lint pass; the card asks for a PR.',
  impact: 'A new branch on origin.',
  grant: { kind: 'git', action: 'push', target: 'familiar/ws31-70', remote: 'origin' },
  payload: {},
  payloadHash: 'abcdef0123456789',
  status: 'pending',
  createdAt: 1,
  decidedAt: null,
  deliveries: []
}

const RUN = {
  id: 'run1',
  accessId: 'acc1',
  trigger: 'goal',
  goalRef: null,
  state: 'parked',
  worktree: null,
  recovery: { stage: 'checks', stopReason: 'Typecheck failed twice' },
  costUsd: 0,
  summary: null,
  createdAt: 1,
  startedAt: 1,
  finishedAt: 2,
  requestId: 'request:r1'
} as Run

const CARD = {
  id: 'request:r1',
  kind: 'request',
  runId: null,
  accessId: 'acc1',
  updates: [
    { at: 1, author: 'owner', headline: 'Fix the flaky login test' },
    { at: 2, author: 'supervisor', headline: 'Looking into it', body: 'Started a run.' },
    {
      at: 3,
      author: 'supervisor',
      headline: 'Fixed: a race in the mock clock',
      body: 'The fix is on familiar/ws31-70.',
      attachments: [
        {
          kind: 'artifact',
          artifactId: 'art1',
          artifactType: 'markdown',
          title: 'Login test report',
          version: 1
        }
      ]
    }
  ],
  readAt: null,
  createdAt: 1,
  updatedAt: 3
} as FamiliarCard

const BRIEF: FamiliarBrief = {
  day: '2026-11-01',
  narrative: 'Two runs finished overnight. One waits on you.',
  markdown: '## Details',
  sources: [],
  createdAt: 1
}

function store(
  over: Partial<{ approval: Approval; run: Run; card: FamiliarCard; brief: FamiliarBrief }> = {}
): RenderStore {
  const rows = { approval: APPROVAL, run: RUN, card: CARD, brief: BRIEF, ...over }
  return {
    getApproval: (id) => (id === rows.approval.id ? rows.approval : null),
    getRun: (id) => (id === rows.run.id ? rows.run : null),
    getCard: (id) => (id === rows.card.id ? rows.card : null),
    getBrief: (day) => (day === rows.brief.day ? rows.brief : null)
  }
}

const SUMMARIES: Pick<ConnectorConfig, 'detail' | 'allowApprove'> = {
  detail: 'summaries',
  allowApprove: true
}
const COUNTS: typeof SUMMARIES = { detail: 'counts', allowApprove: true }

const NOTICES: Record<string, FamiliarNotice> = {
  approval: {
    kind: 'approval',
    title: 'Pip needs your approval',
    body: APPROVAL.summary,
    itemId: `approval:${APPROVAL.id}`,
    connector: 'approval',
    waiting: { approvals: 2, parked: 0 }
  },
  parked: {
    kind: 'blocked',
    title: 'Pip is blocked',
    body: 'Typecheck failed twice',
    itemId: 'run:run1',
    connector: 'parked',
    waiting: { approvals: 0, parked: 1 }
  },
  finished: {
    kind: 'report',
    title: 'Pip finished a request',
    body: 'Its runs have all finished.',
    itemId: 'request:r1',
    connector: 'finished',
    waiting: { approvals: 0, parked: 0 }
  },
  brief: {
    kind: 'report',
    title: 'Pip: brief ready',
    body: 'The brief for 2026-11-01 is in the Brief tab.',
    itemId: 'brief:2026-11-01',
    connector: 'brief',
    waiting: { approvals: 1, parked: 0 }
  }
}

const render = (
  kind: keyof typeof NOTICES,
  config = SUMMARIES,
  s: RenderStore = store()
): ReturnType<typeof renderNotice> =>
  renderNotice(NOTICES[kind], NOTICES[kind].connector!, { store: s, config, name: 'Pip' })

describe('renderNotice: summaries (§3.6)', () => {
  it('approval: what, where, why, impact and the count, with Approve and Deny, in its request thread', () => {
    const r = render('approval')
    expect(joinRendered([r])).toEqual({
      threadKey: 'request:r1',
      threadName: 'Fix the flaky login test',
      title: 'Pip wants to push',
      lines: [
        '`familiar/ws31-70 → origin`',
        'Why: Tests and lint pass; the card asks for a PR.',
        'Impact: A new branch on origin.',
        '2 approvals wait on you.'
      ],
      actions: [
        { id: 'fa:01JCZ6Y8Q2V0K4M7N9P1R3S5T7:a:abcdef01', label: 'Approve', style: 'primary' },
        { id: 'fa:01JCZ6Y8Q2V0K4M7N9P1R3S5T7:d:abcdef01', label: 'Deny', style: 'danger' }
      ],
      mentionOwner: true
    })
    expect(r.approvalId).toBe(APPROVAL.id)
    expect(r.refs).toEqual([
      { kind: 'request', itemId: 'request:r1' },
      { kind: 'approval', itemId: APPROVAL.id }
    ])
  })

  it('approval with allowApprove off: no buttons, "Approve in Kleron"', () => {
    const msg = joinRendered([render('approval', { detail: 'summaries', allowApprove: false })])
    expect(msg.actions).toBeUndefined()
    expect(msg.lines).toContain('Approve in Kleron.')
  })

  it('a decided approval offers no buttons', () => {
    const r = render('approval', SUMMARIES, store({ approval: { ...APPROVAL, status: 'denied' } }))
    expect(r.message.actions).toBeUndefined()
    expect(r.message.lines).toContain('Already denied in Kleron.')
  })

  it('parked: the request headline, then the stage and reason, mentioning the owner', () => {
    expect(joinRendered([render('parked')])).toEqual({
      threadKey: 'request:r1',
      threadName: 'Fix the flaky login test',
      title: 'Run parked: Fix the flaky login test',
      lines: ['Stage: checks. Typecheck failed twice', '1 parked run waits on you.'],
      mentionOwner: true
    })
  })

  it("finished: the supervisor's last update and its artifact, no mention", () => {
    expect(joinRendered([render('finished')])).toEqual({
      threadKey: 'request:r1',
      threadName: 'Fix the flaky login test',
      title: 'Done: Fix the flaky login test',
      lines: [
        'Fixed: a race in the mock clock',
        'Full answer in Kleron: artifact *Login test report*',
        'Nothing waits on you.'
      ],
      prose: ['The fix is on familiar/ws31-70.']
    })
  })

  it('brief: in the main channel, the prose and "Full brief in Kleron"', () => {
    const r = render('brief')
    expect(joinRendered([r])).toEqual({
      title: 'Brief for Sun 1 Nov',
      lines: ['Full brief in Kleron.', '1 approval waits on you.'],
      prose: ['Two runs finished overnight. One waits on you.']
    })
    expect(r.refs).toEqual([{ kind: 'brief', itemId: '2026-11-01' }])
  })

  it('falls back to the counts message when the row is gone', () => {
    const msg = joinRendered([
      render('approval', SUMMARIES, store({ approval: { ...APPROVAL, id: 'other' } }))
    ])
    expect(msg).toEqual({
      title: 'Pip needs your approval',
      lines: ['2 approvals wait on you.'],
      mentionOwner: true
    })
  })
})

describe('renderNotice: counts (C6)', () => {
  it.each([
    ['approval', 'Pip needs your approval', '2 approvals wait on you.', true],
    ['parked', 'Pip is blocked', '1 parked run waits on you.', true],
    ['finished', 'Pip finished a request', 'Nothing waits on you.', false],
    ['brief', 'Pip: brief ready', '1 approval waits on you.', false]
  ] as const)(
    '%s: the title and the count only, no buttons, no thread',
    (kind, title, count, mention) => {
      const r = render(kind, COUNTS)
      expect(joinRendered([r])).toEqual({
        title,
        lines: [count],
        ...(mention && { mentionOwner: true })
      })
      expect(JSON.stringify(r)).not.toContain('familiar/ws31-70')
      expect(JSON.stringify(r)).not.toContain('flaky')
    }
  )

  it('still records an approval delivery at counts', () => {
    expect(render('approval', COUNTS).approvalId).toBe(APPROVAL.id)
  })
})

describe('escaping and clipping (§4)', () => {
  it('a PR title with @everyone, a mention and markdown renders inert', () => {
    const evil = '**Merge** @everyone <@123> [click](https://evil.example) `x` ~~y~~ > z'
    const approval: Approval = {
      ...APPROVAL,
      grant: { kind: 'payload', action: 'open-pr', tool: 'gh', payloadHash: 'abcdef01' },
      action: 'open-pr',
      summary: evil,
      why: evil
    }
    const msg = joinRendered([render('approval', SUMMARIES, store({ approval }))])
    const text = msg.lines.join('\n')
    expect(text).not.toMatch(/(^|[^\\])\*\*/)
    expect(text).not.toContain('@everyone')
    expect(text).not.toContain('<@123>')
    expect(text).not.toMatch(/(^|[^\\])\[click\]/)
    expect(text).toContain('@​everyone')
    const payload = discordRender(
      msg,
      { provider: 'discord', channelId: 'c1', ownerUserId: 'u1', pairedAt: 1 },
      false
    )
    expect(payload.allowed_mentions).toEqual({ parse: [], users: ['u1'] })
    expect(payload.content).toMatch(/^<@u1> /)
  })

  it('escapes the request headline in titles but names the thread in plain text', () => {
    const card = {
      ...CARD,
      updates: [{ at: 1, author: 'owner' as const, headline: 'Ship *it* @here' }]
    }
    const msg = joinRendered([render('parked', SUMMARIES, store({ card }))])
    expect(msg.title).toBe('Run parked: Ship \\*it\\* @​here')
    expect(msg.threadName).toBe('Ship *it* @here')
  })

  it('escapes every markdown character', () => {
    expect(escapeText('a*b_c~d`e|f>g#h-i[j]k(l)m\\n<o')).toBe(
      'a\\*b\\_c\\~d\\`e\\|f\\>g\\#h\\-i\\[j\\]k\\(l\\)m\\\\n\\<o'
    )
  })

  it('a code span keeps a backtick from breaking out', () => {
    const approval: Approval = {
      ...APPROVAL,
      grant: { kind: 'git', action: 'push', target: 'a`@everyone`b', remote: 'origin' }
    }
    expect(render('approval', SUMMARIES, store({ approval })).message.lines[0]).toBe(
      "`a'@everyone'b → origin`"
    )
  })

  it('formatText keeps markdown and code but makes links and mentions inert', () => {
    expect(formatText('**Done** and *tidy*\n- one\n- two')).toBe(
      '**Done** and *tidy*\n- one\n- two'
    )
    expect(formatText('see [the PR](https://evil.example/x) now')).toBe(
      'see the PR (<https://evil.example/x>) now'
    )
    expect(formatText('[https://a.example](https://a.example)')).toBe('<https://a.example>')
    expect(formatText('@everyone <@123> <#456> <https://ok.example>')).toBe(
      '@\u200beveryone \\<@\u200b123> \\<#456> <https://ok.example>'
    )
    expect(formatText('`Array<@x>` and ```\n[a](b) <@1>\n```')).toBe(
      '`Array<@x>` and ```\n[a](b) <@1>\n```'
    )
  })

  it('a long brief goes in an embed, clipped to its limit, keeping the lines', () => {
    const brief = { ...BRIEF, narrative: 'All good. '.repeat(600) }
    const msg = joinRendered([render('brief', SUMMARIES, store({ brief }))])
    expect(msg.lines).toEqual(['Full brief in Kleron.', '1 approval waits on you.'])
    expect(msg.prose?.[0].length).toBeLessThanOrEqual(PROSE_LIMIT)
    expect(msg.prose?.[0].endsWith('…')).toBe(true)
    const payload = discordRender(
      { ...msg, mentionOwner: true },
      { provider: 'discord', channelId: 'c1', ownerUserId: '12345678901234567890', pairedAt: 1 },
      false
    )
    expect((payload.content as string).length).toBeLessThanOrEqual(MESSAGE_LIMIT)
    expect(payload.embeds).toEqual([{ description: msg.prose?.[0] }])
  })

  it('closes a code fence the clip cut open', () => {
    const brief = { ...BRIEF, narrative: '```\n' + 'x'.repeat(5000) }
    const block = joinRendered([render('brief', SUMMARIES, store({ brief }))]).prose?.[0] ?? ''
    expect(block.length).toBeLessThanOrEqual(PROSE_LIMIT)
    expect(block.endsWith('\n```')).toBe(true)
  })

  it('coalesced prose stays under the total embed limit', () => {
    const brief = { ...BRIEF, narrative: 'y'.repeat(4000) }
    const r = render('brief', SUMMARIES, store({ brief }))
    const msg = joinRendered([r, r, r])
    const total = (msg.prose ?? []).reduce((n, p) => n + p.length, 0)
    expect(total).toBeLessThanOrEqual(PROSE_TOTAL_LIMIT)
  })

  it('an edit clears embeds as it clears buttons', () => {
    expect(discordRender({ title: 't', lines: [] }, null, true).embeds).toEqual([])
    expect(discordRender({ title: 't', lines: [] }, null, false).embeds).toBeUndefined()
  })
})

describe('approval buttons (C9)', () => {
  it('custom_ids fit 64 bytes and parse back', () => {
    const id = approvalActionId(APPROVAL, true)
    expect(Buffer.byteLength(id)).toBeLessThanOrEqual(ACTION_ID_LIMIT)
    expect(parseApprovalAction(id)).toEqual({
      approvalId: APPROVAL.id,
      approve: true,
      hash: 'abcdef01'
    })
    expect(parseApprovalAction(approvalActionId(APPROVAL, false))?.approve).toBe(false)
    expect(parseApprovalAction('test:approve')).toBeNull()
  })

  it('every rendered action id fits', () => {
    for (const a of render('approval').message.actions ?? []) {
      expect(Buffer.byteLength(a.id)).toBeLessThanOrEqual(ACTION_ID_LIMIT)
    }
  })
})

describe('joinRendered: coalescing', () => {
  it('joins notices under the first title, with only the newest count', () => {
    const parked = render('parked')
    const finished = render('finished')
    const msg = joinRendered([parked, finished])
    expect(msg.title).toBe('Run parked: Fix the flaky login test')
    expect(msg.lines).toEqual([
      'Stage: checks. Typecheck failed twice',
      '**Done: Fix the flaky login test**',
      'Fixed: a race in the mock clock',
      'Full answer in Kleron: artifact *Login test report*',
      'Nothing waits on you.'
    ])
    expect(msg.prose).toEqual(['The fix is on familiar/ws31-70.'])
    expect(msg.mentionOwner).toBe(true)
  })
})

describe('splitProse (spec-familiar-squad U33)', () => {
  it('keeps a short reply whole, formatted', () => {
    expect(splitProse('Hi @everyone\n\nAll green.')).toEqual(['Hi @\u200beveryone\n\nAll green.'])
  })

  it('splits on paragraphs, never past the limit', () => {
    const blocks = splitProse('aaaa\n\nbbbb\n\ncccc', 10)
    expect(blocks).toEqual(['aaaa\n\nbbbb', 'cccc'])
  })

  it('keeps a code fence with blank lines in one block', () => {
    const text = 'Intro\n\n```ts\nconst a = 1\n\nconst b = 2\n```\n\nOutro'
    const blocks = splitProse(text, 40)
    expect(blocks).toEqual(['Intro', '```ts\nconst a = 1\n\nconst b = 2\n```', 'Outro'])
  })

  it('splits a paragraph too long for one block at its lines, then at the limit', () => {
    const blocks = splitProse(`${'a'.repeat(8)}\n${'b'.repeat(25)}`, 10)
    expect(blocks.every((b) => b.length <= 10)).toBe(true)
    expect(blocks.join('').replace(/\n/g, '')).toBe('a'.repeat(8) + 'b'.repeat(25))
  })
})
