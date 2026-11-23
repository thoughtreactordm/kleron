import { describe, expect, it } from 'vitest'
import type { ToolGateVerdict } from '../../../../shared/permissions'
import { builtInFile } from '../builtIns'
import { parseFamiliarFile } from '../familiarFile'
import { jobBrief } from '../jobBrief'
import { readOnlyVerdict } from '../squadThreads'

// ---------------------------------------------------------------------------
// R35: a Familiar whose file says `code: false` (Rydia, the Professor) reads,
// writes wiki docs, and never changes code.
// ---------------------------------------------------------------------------

const rydia = (() => {
  const parsed = parseFamiliarFile('rydia', builtInFile('rydia')!)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.familiar
})()

const call = (tool: string, input: unknown): { tool: string; input: unknown } => ({ tool, input })
const refuse = (what: string): ToolGateVerdict => ({ allow: false, reason: what })

describe('code: false', () => {
  it('ships on Rydia, an emerald fox, off, on schedules only (R35, R36)', () => {
    expect(rydia).toMatchObject({
      name: 'Rydia',
      avatar: { species: 'fox', color: 'emerald' },
      on: false,
      code: false
    })
    expect(rydia.triggers.every((t) => typeof t === 'object')).toBe(true)
  })

  it('reads only `code: false`, and refuses anything but a boolean', () => {
    const file = (code: string): string =>
      `---\nname: Pip\noutcome: Reads.\navatar: { species: cat, color: teal }\n${code}\n---\n# Playbook\n`
    const on = parseFamiliarFile('pip', file('code: true'))
    expect(on.ok && 'code' in on.familiar).toBe(false)
    const off = parseFamiliarFile('pip', file('code: false'))
    expect(off.ok && off.familiar.code).toBe(false)
    const bad = parseFamiliarFile('pip', file('code: sometimes'))
    expect(!bad.ok && bad.error).toMatch(/code must be/)
  })

  it('lets its jobs read and write the wiki, and refuses every other write', () => {
    for (const c of [
      call('Read', { file_path: '/repo/a.ts' }),
      call('Bash', { command: 'git log --since=1.week --merges' }),
      call('mcp__kleron__kleron_wiki_create', { title: 'rydia-digest-2026-11-27' }),
      call('mcp__kleron__kleron_wiki_update', { name: 'personal/rydia-quiz-log' })
    ]) {
      expect(readOnlyVerdict(c, refuse).allow, c.tool).toBe(true)
    }
    for (const c of [
      call('Write', { file_path: '/repo/a.ts', content: 'x' }),
      call('Edit', { file_path: '/repo/a.ts' }),
      call('Bash', { command: 'git commit -am wip' }),
      call('Bash', { command: 'echo hi > notes.md' }),
      call('mcp__kleron__kleron_space_dispatch', { prompt: 'fix it' })
    ]) {
      expect(readOnlyVerdict(c, refuse).allow, c.tool).toBe(false)
    }
  })

  it('tells its jobs they only read, and that the last message is the result', () => {
    const brief = jobBrief(rydia, {
      kind: 'schedule',
      schedule: 'weekdays 12:30',
      section: 'Daily questions',
      space: 'Kleron'
    })
    expect(brief).toContain('You never change code or files')
    expect(brief).toContain('Your last message is what the owner sees')
    expect(brief).not.toContain('open a pull request')
    expect(brief).not.toContain('your own git worktree on your own branch')
  })
})
