import { afterEach, describe, expect, it } from 'vitest'
import type { AgentBrand } from '../../../../shared/adapters/types'
import { HUB_JOB_SPACE, type Familiar, type Job } from '../../../../shared/familiar/squad'
import {
  askNote,
  hubJobVerdict,
  hubSquadSteer,
  jobLineNote,
  setSquadThreadsBackend,
  squadHubJobOf,
  squadSessionSteer,
  squadThreadGateFor,
  squadThreadOf,
  threadSteer,
  threadVerdict
} from '../squadThreads'

const PIP: Familiar = {
  id: 'pip',
  name: 'Pip',
  avatar: { species: 'frog', color: 'orange' },
  outcome: 'Keeps main green and your open PRs moving.',
  on: true,
  triggers: ['agent-todo'],
  agent: null,
  playbook: '# Playbook\n\nFix the build first.'
}

const call = (tool: string, input: unknown): { tool: string; input: unknown } => ({ tool, input })
const bash = (command: string): { tool: string; input: unknown } => call('Bash', { command })

afterEach(() => setSquadThreadsBackend(null))

describe("a thread's gate: talk and reads, never changes (R25)", () => {
  it('lets reads and Kleron tools through', () => {
    for (const c of [
      call('Read', { file_path: '/repo/a.ts' }),
      call('Grep', { pattern: 'x' }),
      call('mcp__kleron__kleron_kanban_get_board', {}),
      call('mcp__kleron__kleron_delegate', { prompt: 'summarize', needs: ['long-context'] }),
      bash('git log --oneline -5 && git status'),
      bash('cd /repo && ls src | head'),
      bash('gh pr view 412 --json state')
    ]) {
      expect(threadVerdict(c, 'Pip').allow, c.tool).toBe(true)
    }
  })

  it('refuses file writes, writing shell commands, settings, dispatches and writing delegates, pointing at a job', () => {
    for (const c of [
      call('Edit', { file_path: '/repo/a.ts' }),
      call('Write', { file_path: '/repo/b.ts' }),
      call('apply_patch', { input: '*** Begin Patch' }),
      bash('echo hi > notes.txt'),
      bash('npm install left-pad'),
      bash('git commit -am wip'),
      bash("sed -i 's/a/b/' x.ts"),
      bash('gh pr merge 412'),
      call('mcp__kleron__kleron_change_settings', {}),
      call('mcp__kleron__kleron_space_dispatch', { space: 'demo', prompt: 'fix it' }),
      call('mcp__kleron__kleron_delegate', { prompt: 'write it', needs: ['write'] })
    ]) {
      const v = threadVerdict(c, 'Pip')
      expect(v.allow, JSON.stringify(c.input)).toBe(false)
      expect(v.reason).toContain('kleron_squad_start_job')
    }
  })

  it('gates only a thread, and only on a brand it can hold', () => {
    setSquadThreadsBackend({
      familiarOf: (id) => (id === 'thread-1' ? PIP : null),
      steer: () => null
    })
    expect(squadThreadOf('thread-1')?.id).toBe('pip')
    expect(squadThreadGateFor('chat-2', 'claude')).toBeUndefined()
    expect(squadThreadGateFor('thread-1', 'claude')).toBeDefined()
    // Every brand holds a gate now (Antigravity since WS40-10); the refusal stays as a guard.
    expect(squadThreadGateFor('thread-1', 'antigravity')).toBeDefined()
    expect(() => squadThreadGateFor('thread-1', 'nope' as AgentBrand)).toThrow(
      /can't run Pip's thread/
    )
  })

  it("gates a Hub job (the brief, U34) as read-only, refusing writes with the job's own reason", () => {
    setSquadThreadsBackend({
      familiarOf: () => null,
      hubJobOf: (id) => (id === 'brief-1' ? { ...PIP, id: 'orin', name: 'Orin' } : null),
      steer: () => null
    })
    expect(squadHubJobOf('brief-1')?.id).toBe('orin')
    expect(squadThreadGateFor('chat-2', 'claude')).toBeUndefined()
    expect(squadThreadGateFor('brief-1', 'claude')).toBeDefined()
    expect(() => squadThreadGateFor('brief-1', 'nope' as AgentBrand)).toThrow(
      /can't run Orin's Hub job/
    )
    expect(hubJobVerdict(call('Read', { file_path: '/repo/a.ts' }), 'Orin').allow).toBe(true)
    const v = hubJobVerdict(call('Edit', { file_path: '/repo/a.ts' }), 'Orin')
    expect(v).toMatchObject({ allow: false })
    expect(v.reason).toContain("Orin's Hub job")
    // Once the owner asks in the chat, the way to the change is a job in the space.
    expect(v.reason).toContain('kleron_squad_start_job')
  })

  it('reads nothing while the squad is off, and survives a failing lookup', () => {
    expect(squadThreadOf('thread-1')).toBeNull()
    setSquadThreadsBackend({
      familiarOf: () => {
        throw new Error('db gone')
      },
      steer: () => {
        throw new Error('db gone')
      }
    })
    expect(squadThreadOf('thread-1')).toBeNull()
    expect(squadSessionSteer('thread-1')).toBeNull()
  })
})

describe('the steers', () => {
  it('tells a thread who it is, its playbook, the job rule and its recent work', () => {
    const recent = [
      { title: 'Dock tabs', state: 'in-review', prUrl: 'https://x/pull/3' } as Job,
      { title: 'Lint fix', state: 'done' } as Job
    ]
    const steer = threadSteer(PIP, recent)
    expect(steer).toContain('You are Pip')
    expect(steer).toContain(PIP.outcome)
    expect(steer).toContain('kleron_squad_start_job')
    expect(steer).toContain('Fix the build first.')
    expect(steer).toContain('- Dock tabs · in-review · https://x/pull/3')
    expect(steer).toContain('- Lint fix · done')
    expect(steer).toContain('first-person prose')
    expect(steer).toContain('`# Summary`')
    expect(steer).toContain('folds into your final conversational update')
  })

  it('loads About the owner from you.md and instructs kleron_squad_propose_edit (FP5 §7.1)', () => {
    const steer = threadSteer(
      PIP,
      [],
      '# About you\n\n- Keep replies concise.\n- Always use pnpm in Kleron.\n',
      (id) => (id === 's1' ? 'kleron' : id)
    )
    expect(steer).toContain('About the owner:')
    expect(steer).toContain('- Keep replies concise.')
    expect(steer).toContain('- Always use pnpm in Kleron.')
    expect(steer).toContain('kleron_squad_propose_edit')
    expect(steer).toContain('kleron_familiar_library_save')
    expect(steer).toContain('AGENTS.md')
    expect(steer).not.toContain('kleron_squad_recall')
    expect(steer).not.toContain('kleron_squad_remember')

    // Starter-only or empty you.md omits the About the owner heading.
    const emptySteer = threadSteer(PIP, [], '# About you\n')
    expect(emptySteer).not.toContain('About the owner:')
    expect(emptySteer).toContain('kleron_squad_propose_edit')
  })

  it('names the squad to a plain Hub chat, and nothing with none on', () => {
    expect(hubSquadSteer([PIP])).toContain('- Pip: Keeps main green')
    expect(hubSquadSteer([PIP])).toContain('kleron_squad_message')
    expect(hubSquadSteer([])).toBeNull()
  })
})

describe('askNote', () => {
  it('says what a job handed back, and leaves stuck to the stuck line', () => {
    expect(askNote({ kind: 'post', jobId: 'j', target: 'pr:409', draft: 'hi' })).toBe(
      'Wants to post on pr:409'
    )
    expect(askNote({ kind: 'spend', jobId: 'j', why: 'a paid model' })).toBe(
      'Wants to spend: a paid model'
    )
    expect(askNote({ kind: 'stuck', jobId: 'j', note: 'no' })).toBeNull()
  })
})

describe('jobLineNote (WS60-1, FP1)', () => {
  const baseJob = {
    spaceId: 'kleron',
    checkpoint: { summary: 'Fixed the retry race and added a regression test.', at: 1 }
  }

  it('carries checkpoint.summary on in-review and done card jobs', () => {
    expect(jobLineNote(baseJob, 'in-review')).toBe(
      'Fixed the retry race and added a regression test.'
    )
    expect(jobLineNote({ ...baseJob, landedOn: 'ws60/integration' }, 'done')).toBe(
      'Fixed the retry race and added a regression test.'
    )
  })

  it('falls back to Landed on <branch> on done when no checkpoint summary exists', () => {
    expect(jobLineNote({ spaceId: 'kleron', landedOn: 'ws60/integration' }, 'done')).toBe(
      'Landed on ws60/integration'
    )
    expect(jobLineNote({ spaceId: 'kleron' }, 'in-review')).toBeUndefined()
  })

  it('uses the full Hub brief body on done Hub jobs, falling back to checkpoint summary', () => {
    expect(
      jobLineNote(
        { ...baseJob, spaceId: HUB_JOB_SPACE },
        'done',
        '## Needs you\n\nNothing waiting.'
      )
    ).toBe('## Needs you\n\nNothing waiting.')
    expect(jobLineNote({ ...baseJob, spaceId: HUB_JOB_SPACE }, 'done')).toBe(
      'Fixed the retry race and added a regression test.'
    )
  })

  it('passes waitReason for stuck and checks-failed, and keeps started note empty', () => {
    expect(jobLineNote({ spaceId: 'kleron', waitReason: 'Checks failed' }, 'stuck')).toBe(
      'Checks failed'
    )
    expect(
      jobLineNote({ spaceId: 'kleron', waitReason: 'Lint failed — retrying' }, 'checks-failed')
    ).toBe('Lint failed — retrying')
    expect(jobLineNote(baseJob, 'started')).toBeUndefined()
  })
})
