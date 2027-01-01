// @vitest-environment node
import { describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  delegationPlaybookExists,
  delegationPlaybookGuidance,
  delegatorGuidance,
  normalizePlaybookWikiDoc
} from '../delegatorGuidance'

const WRITE_OPT_IN =
  "Pass needs: ['write'] when the delegate should author files; without it the delegate is read-only. " +
  'Its result then carries a diff: read it against what you asked, because passing checks does ' +
  'not mean the job did that.'

// Steering sentence appended after the write opt-in on every assertiveness level.
const STEERING =
  'Pass `jobKind` (digest | patch | sweep | greenfield | rework | review) on kleron_delegate ' +
  'when you know the shape — or omit it and Kleron infers the kind. ' +
  'Kleron enforces the rest (toolless digests, shell off unless needs includes ' +
  "'shell', runtime defaults, prompt clauses, post-write gates)."

// Verbatim copy of the guidance strings, so a later edit to delegatorGuidance.ts cannot silently
// change what ships to Claude.
const CLAUDE_ENCOURAGE =
  'This session has Kleron delegate tools (kleron_delegate, kleron_delegate_await). ' +
  'For read-and-digest work — reading, summarizing, extracting from, or searching large files, ' +
  'docs, logs, or directories — prefer calling kleron_delegate to run it on a cheaper model and ' +
  'await the result, INSTEAD OF reading that content yourself or spawning a subagent. It keeps ' +
  'the raw content out of your context and costs a fraction of doing it yourself. Preload the ' +
  'relevant files/wikiDocs on the call. Reserve your own reading and subagents for work that ' +
  'genuinely needs your full capability (reasoning, writing code, multi-step judgment).'

const CLAUDE_INSIST =
  'This session has Kleron delegate tools (kleron_delegate, kleron_delegate_await). You MUST ' +
  'route read-and-digest work — reading, summarizing, extracting from, or searching large files, ' +
  'docs, logs, or directories — through kleron_delegate: preload the relevant files/wikiDocs, ' +
  'call it to run on a cheaper model, then await the result. Do NOT read that content yourself ' +
  'and do NOT spawn a subagent for it — that wastes your context and costs far more. Reserve ' +
  'your own reading and subagents ONLY for work that genuinely needs your full capability ' +
  '(reasoning, writing code, multi-step judgment).'

const CLAUDE_FORCE =
  'This session has Kleron delegate tools (kleron_delegate, kleron_delegate_await), and your ' +
  'native subagent (Task) tool is DISABLED — kleron_delegate is your only way to offload work. ' +
  'You MUST route all read-and-digest work — reading, summarizing, extracting from, or searching ' +
  'large files, docs, logs, or directories — through kleron_delegate: preload the relevant ' +
  'files/wikiDocs, call it to run on a cheaper model, then await the result. Do NOT read that ' +
  'content yourself — it wastes your context and costs far more. Reserve your own reading ONLY ' +
  'for work that genuinely needs your full capability (reasoning, writing code, multi-step judgment).'

describe('delegatorGuidance — Claude output keeps the pre-move text and names the write grant', () => {
  it('encourage', () => {
    expect(delegatorGuidance('encourage')).toBe(`${CLAUDE_ENCOURAGE} ${WRITE_OPT_IN} ${STEERING}`)
  })

  it('insist', () => {
    expect(delegatorGuidance('insist')).toBe(`${CLAUDE_INSIST} ${WRITE_OPT_IN} ${STEERING}`)
  })

  it('force, with Task passed as the disabled native subagent tool', () => {
    expect(delegatorGuidance('force', { disabledNativeSubagentTool: 'Task' })).toBe(
      `${CLAUDE_FORCE} ${WRITE_OPT_IN} ${STEERING}`
    )
  })
})

describe('delegatorGuidance — brand-neutral levels ignore the native-tool option', () => {
  it('encourage is identical with or without the option', () => {
    expect(delegatorGuidance('encourage', { disabledNativeSubagentTool: 'Task' })).toBe(
      delegatorGuidance('encourage')
    )
  })

  it('insist is identical with or without the option', () => {
    expect(delegatorGuidance('insist', { disabledNativeSubagentTool: 'Task' })).toBe(
      delegatorGuidance('insist')
    )
  })
})

describe('delegatorGuidance — force without a disabled native tool (Antigravity)', () => {
  it('never claims a tool is DISABLED', () => {
    const text = delegatorGuidance('force')
    expect(text).not.toMatch(/DISABLED/)
    expect(text).not.toBe(CLAUDE_FORCE)
  })

  it('still cites the delegate tools and requires routing through them', () => {
    const text = delegatorGuidance('force')
    expect(text).toContain('kleron_delegate')
    expect(text).toContain('kleron_delegate_await')
    expect(text).toMatch(/MUST route/)
  })

  it('an explicit empty disabledNativeSubagentTool behaves the same as omitting it', () => {
    expect(delegatorGuidance('force', { disabledNativeSubagentTool: undefined })).toBe(
      delegatorGuidance('force')
    )
  })
})

describe('delegatorGuidance — router-aware variant (WS23-8)', () => {
  it('router off (or unset) adds the write grant and no router steer', () => {
    expect(delegatorGuidance('encourage', { routerEnabled: false })).toBe(
      `${CLAUDE_ENCOURAGE} ${WRITE_OPT_IN} ${STEERING}`
    )
    expect(delegatorGuidance('insist', { routerEnabled: false })).toBe(
      `${CLAUDE_INSIST} ${WRITE_OPT_IN} ${STEERING}`
    )
    expect(
      delegatorGuidance('force', { disabledNativeSubagentTool: 'Task', routerEnabled: false })
    ).toBe(`${CLAUDE_FORCE} ${WRITE_OPT_IN} ${STEERING}`)
    expect(delegatorGuidance('insist', { routerEnabled: false })).not.toContain('Smart routing')
  })

  it('router on appends the omit-model steer to the level text', () => {
    const text = delegatorGuidance('insist', { routerEnabled: true })
    expect(text.startsWith(CLAUDE_INSIST + ' ')).toBe(true)
    expect(text).toMatchSnapshot()
  })

  it('router on keeps the force rung wording per brand', () => {
    expect(
      delegatorGuidance('force', { disabledNativeSubagentTool: 'Task', routerEnabled: true })
    ).toMatch(new RegExp('^' + CLAUDE_FORCE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    expect(delegatorGuidance('force', { routerEnabled: true })).not.toMatch(/DISABLED/)
  })
})

describe('delegatorGuidance — routing profiles', () => {
  const routed = delegatorGuidance('insist', { routerEnabled: true })

  it('one profile (or none) adds nothing to the router steer', () => {
    expect(
      delegatorGuidance('insist', {
        routerEnabled: true,
        routingProfiles: [{ name: 'Default', description: 'x', isDefault: true }]
      })
    ).toBe(routed)
  })

  it('lists every profile, marking the default, when there are several', () => {
    const text = delegatorGuidance('insist', {
      routerEnabled: true,
      routingProfiles: [
        { name: 'Default', description: '', isDefault: true },
        { name: 'Offline', description: 'Local models only. ', isDefault: false }
      ]
    })
    expect(text.startsWith(`${CLAUDE_INSIST} `)).toBe(true)
    expect(text).toContain('Smart routing is ON')
    expect(text.indexOf('Routing profiles')).toBeGreaterThan(text.indexOf('Smart routing is ON'))
    expect(text.endsWith(STEERING)).toBe(true)
    expect(text).toContain('"Default" (the default)')
    expect(text).toContain('"Offline": Local models only.')
  })

  it('router off never mentions profiles', () => {
    expect(
      delegatorGuidance('insist', {
        routerEnabled: false,
        routingProfiles: [
          { name: 'A', description: '', isDefault: true },
          { name: 'B', description: '', isDefault: false }
        ]
      })
    ).toBe(`${CLAUDE_INSIST} ${WRITE_OPT_IN} ${STEERING}`)
  })
})

describe('delegatorGuidance with the job kind defaults off', () => {
  it('never claims Kleron applies them', () => {
    const text = delegatorGuidance('insist', { steeringApplied: false })
    expect(text).toContain('Pass `jobKind`')
    expect(text).toContain('set `noTools` and `runtime` yourself')
    expect(text).not.toContain('Kleron enforces')
  })
})

describe('delegatorGuidance — configurable wiki playbook', () => {
  it('omitting or passing blank/unsafe playbookWikiDoc leaves output unchanged', () => {
    expect(delegatorGuidance('insist', { playbookWikiDoc: '' })).toBe(
      `${CLAUDE_INSIST} ${WRITE_OPT_IN} ${STEERING}`
    )
    expect(delegatorGuidance('insist', { playbookWikiDoc: '../secret' })).toBe(
      `${CLAUDE_INSIST} ${WRITE_OPT_IN} ${STEERING}`
    )
    expect(normalizePlaybookWikiDoc('  delegation-playbook.md  ')).toBe('delegation-playbook')
    expect(normalizePlaybookWikiDoc('notes\\delegation-playbook.md')).toBe(
      'notes/delegation-playbook'
    )
    expect(normalizePlaybookWikiDoc('v1..v2')).toBe('v1..v2')
    expect(normalizePlaybookWikiDoc('../escape')).toBeNull()
    expect(normalizePlaybookWikiDoc('notes/../escape')).toBeNull()
    expect(normalizePlaybookWikiDoc('/abs/path')).toBeNull()
    expect(normalizePlaybookWikiDoc('C:\\evil\\doc')).toBeNull()
    expect(normalizePlaybookWikiDoc('D:relative')).toBeNull()
  })

  it('appends playbook guidance when playbookWikiDoc is set', () => {
    const text = delegatorGuidance('insist', { playbookWikiDoc: 'delegation-playbook.md' })
    expect(text).toBe(
      `${CLAUDE_INSIST} ${WRITE_OPT_IN} ${STEERING} ${delegationPlaybookGuidance('delegation-playbook')}`
    )
  })

  it('delegationPlaybookExists finds root, nested, and trailing-slash worktree docs', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-playbook-test-'))
    try {
      const wikiDir = path.join(tmp, '.kleron', 'wiki')
      const nestedDir = path.join(wikiDir, 'notes')
      fs.mkdirSync(nestedDir, { recursive: true })
      fs.writeFileSync(path.join(wikiDir, 'delegation-playbook.md'), '# Playbook\n')
      fs.writeFileSync(path.join(nestedDir, 'delegation-playbook.md'), '# Nested\n')
      const worktreeCwd = path.join(tmp, '.claude', 'worktrees', 'feat-test')

      expect(delegationPlaybookExists('delegation-playbook', [tmp])).toBe(true)
      expect(delegationPlaybookExists('delegation-playbook.md', [worktreeCwd])).toBe(true)
      expect(delegationPlaybookExists('delegation-playbook', [`${worktreeCwd}${path.sep}`])).toBe(
        true
      )
      expect(delegationPlaybookExists('notes/delegation-playbook', [tmp])).toBe(true)
      expect(delegationPlaybookExists('notes\\delegation-playbook.md', [tmp])).toBe(true)
      expect(delegationPlaybookExists('missing-doc', [tmp])).toBe(false)
      expect(delegationPlaybookExists('../escape', [tmp])).toBe(false)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
