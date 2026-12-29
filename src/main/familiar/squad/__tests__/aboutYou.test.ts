// Covers the shared `~/.kleron/familiars/you.md`, including its one-time, non-destructive
// migration from `memory/you/*.md`.

import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ABOUT_YOU_FILENAME,
  ABOUT_YOU_MAX_CHARS,
  ABOUT_YOU_STARTER,
  DocEditError,
  SquadAboutYou,
  applyMarkdownEdit,
  formatAboutYouForPrompt
} from '../aboutYou'
import { SquadRoster } from '../SquadRoster'
import { atomicWriteFile } from '../../../util/atomicWrite'

vi.mock('../../../util/atomicWrite', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../util/atomicWrite')>()
  return { ...original, atomicWriteFile: vi.fn(original.atomicWriteFile) }
})

const PIP_RAW = [
  '---',
  '# keep this comment intact',
  'id: pip',
  'name: Pip',
  'avatar: { species: frog, color: orange }',
  'outcome: Pip keeps main green.',
  'on: true',
  'triggers:',
  '  - agent-todo',
  'agent: null',
  'code: true',
  '---',
  '',
  '## Rules',
  '',
  '- Run tests before pushing.',
  '- Keep diffs small.',
  '',
  '## Tone',
  '',
  '- Be brief.',
  ''
].join('\n')

describe('SquadAboutYou (you.md)', () => {
  let dir: string

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kleron-about-you-'))
  })
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('returns empty on read without creating you.md until ensureFile or applyEdit', async () => {
    const about = new SquadAboutYou(dir)
    expect(await about.read()).toBe('')
    await expect(fs.access(path.join(dir, ABOUT_YOU_FILENAME))).rejects.toThrow()

    const filePath = await about.ensureFile()
    expect(filePath).toBe(path.join(dir, ABOUT_YOU_FILENAME))
    expect(await fs.readFile(filePath, 'utf8')).toBe(ABOUT_YOU_STARTER)
    expect(about.readCached()).toBe(ABOUT_YOU_STARTER)
  })

  it('migrates legacy memory/you/*.md once as bullets and leaves memory/ untouched', async () => {
    const legacyDir = path.join(dir, 'memory', 'you')
    await fs.mkdir(legacyDir, { recursive: true })
    await fs.writeFile(
      path.join(legacyDir, '01-concise.md'),
      [
        '---',
        'type: preference',
        'scope: you',
        'summary: Keep replies concise',
        'createdAt: 2026-10-01T10:00:00.000Z',
        '---',
        '',
        'Lead with the answer.',
        'Skip boilerplate intros.',
        ''
      ].join('\n')
    )
    await fs.writeFile(
      path.join(legacyDir, '02-pnpm.md'),
      [
        '---',
        'type: convention',
        'scope: you',
        'summary: Prefer pnpm over npm',
        'createdAt: 2026-10-02T10:00:00.000Z',
        '---',
        ''
      ].join('\n')
    )

    const about = new SquadAboutYou(dir)
    const content = await about.read()
    expect(content).toBe(
      [
        '# About you',
        '',
        '- Keep replies concise',
        '  Lead with the answer.',
        '  Skip boilerplate intros.',
        '- Prefer pnpm over npm',
        ''
      ].join('\n')
    )

    // Legacy memory/ files must stay intact on disk as backup.
    const legacyFiles = (await fs.readdir(legacyDir)).sort()
    expect(legacyFiles).toEqual(['01-concise.md', '02-pnpm.md'])

    // Idempotent: a fresh instance will NOT overwrite an already-existing you.md.
    await fs.writeFile(path.join(dir, ABOUT_YOU_FILENAME), '# About you\n\n- Custom edit\n')
    const second = new SquadAboutYou(dir)
    expect(await second.read()).toBe('# About you\n\n- Custom edit\n')
  })

  it('tries the migration again after its write failed, before an edit creates you.md', async () => {
    const legacyDir = path.join(dir, 'memory', 'you')
    await fs.mkdir(legacyDir, { recursive: true })
    await fs.writeFile(path.join(legacyDir, '01-concise.md'), 'Keep replies concise\n')
    const about = new SquadAboutYou(dir)
    vi.mocked(atomicWriteFile).mockRejectedValueOnce(new Error('ENOSPC'))
    await expect(about.read()).rejects.toThrow('ENOSPC')

    const text = await about.applyEdit({ op: 'append', content: '- Use tabs' })
    expect(text).toContain('- Keep replies concise')
    expect(text).toContain('- Use tabs')
  })

  it('formats prompt injection: omits starter-only and truncates cleanly at ABOUT_YOU_MAX_CHARS', () => {
    expect(formatAboutYouForPrompt('')).toBeNull()
    expect(formatAboutYouForPrompt('# About you\n\n')).toBeNull()
    expect(formatAboutYouForPrompt('# About you\n\n- Likes short PRs\n')).toBe('- Likes short PRs')

    const lines = Array.from({ length: 150 }, (_, i) => `- Rule ${i}: ${'a'.repeat(40)}`).join('\n')
    const formatted = formatAboutYouForPrompt(`# About you\n\n${lines}`)!
    expect(formatted.length).toBeLessThanOrEqual(ABOUT_YOU_MAX_CHARS)
    expect(formatted).toContain(`truncated at ${ABOUT_YOU_MAX_CHARS} chars`)
    expect(formatted).toContain('~/.kleron/familiars/you.md')
  })

  it('applies append, replace, and delete atomically, updating cache and calling onWrite', async () => {
    const onWrite = vi.fn()
    const about = new SquadAboutYou(dir, onWrite)

    await about.applyEdit({ op: 'append', content: '- Prefer concise replies' })
    await about.applyEdit({ op: 'append', content: '- Use TypeScript strict mode' })
    expect(about.readCached()).toBe(
      '# About you\n\n- Prefer concise replies\n- Use TypeScript strict mode\n'
    )
    expect(onWrite).toHaveBeenCalledTimes(2)

    await about.applyEdit({
      op: 'replace',
      find: '- Prefer concise replies',
      content: '- Prefer concise, direct replies'
    })
    expect(about.readCached()).toContain('- Prefer concise, direct replies')

    await about.applyEdit({
      op: 'replace',
      find: '- Use TypeScript strict mode',
      content: ''
    })
    expect(about.readCached()).toBe('# About you\n\n- Prefer concise, direct replies\n')
  })

  it('throws clear errors on missing or ambiguous find', () => {
    const doc = '- Alpha\n- Alpha\n- Beta\n'
    expect(() =>
      applyMarkdownEdit(
        doc,
        { op: 'replace', find: '- Gamma', content: '- Delta' },
        { targetLabel: 'you.md' }
      )
    ).toThrow(DocEditError)

    try {
      applyMarkdownEdit(
        doc,
        { op: 'replace', find: '- Alpha', content: '- One' },
        { targetLabel: 'you.md' }
      )
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(DocEditError)
      expect((err as DocEditError).code).toBe('ambiguous')
      expect((err as Error).message).toMatch(/Found 2 matches/)
    }
  })
})

describe('SquadRoster.editPlaybook & you.md coexistence', () => {
  let dir: string
  let roster: SquadRoster

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kleron-roster-playbook-'))
    await fs.writeFile(path.join(dir, 'pip.md'), PIP_RAW)
    await fs.writeFile(path.join(dir, ABOUT_YOU_FILENAME), '# About you\n\n- Shared pref\n')
    roster = new SquadRoster(dir)
    await roster.reload()
  })
  afterEach(async () => {
    roster.stop()
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('skips you.md when loading the roster and rejects id "you"', () => {
    expect(roster.squad.familiars.map((f) => f.id)).toEqual(['pip'])
    expect(roster.squad.broken).toEqual([])
    expect(() => roster.fileFor('you')).toThrow(/reserved/)
  })

  it('edits only the markdown body, preserving YAML frontmatter and comments verbatim', async () => {
    const onChanged = vi.fn()
    roster.onChanged(onChanged)

    await roster.editPlaybook('pip', {
      op: 'append',
      section: 'Rules',
      content: '- Check lint before commit.'
    })
    await roster.editPlaybook('pip', {
      op: 'append',
      section: 'Deploy',
      content: '- Never push to main directly.'
    })
    await roster.editPlaybook('pip', {
      op: 'replace',
      find: '- Be brief.',
      content: '- Be crisp and conversational.'
    })

    const raw = await fs.readFile(path.join(dir, 'pip.md'), 'utf8')
    expect(raw).toContain('# keep this comment intact')
    expect(raw).toContain('on: true')
    expect(raw).toContain('code: true')
    expect(raw).toContain('- Check lint before commit.\n\n## Tone')
    expect(raw).toContain('- Be crisp and conversational.')
    expect(raw).toContain('## Deploy\n\n- Never push to main directly.')
    expect(onChanged).toHaveBeenCalledTimes(3)

    const pip = roster.squad.familiars.find((f) => f.id === 'pip')!
    expect(pip.on).toBe(true)
    expect(pip.triggers).toEqual(['agent-todo'])
    expect(pip.playbook).toContain('- Check lint before commit.')
  })

  it('refuses edits that target frontmatter fields (on, triggers, agent, code)', async () => {
    for (const frontmatterSnippet of ['on: true', 'code: true', 'agent: null', 'agent-todo']) {
      await expect(
        roster.editPlaybook('pip', {
          op: 'replace',
          find: frontmatterSnippet,
          content: 'on: false'
        })
      ).rejects.toThrow(DocEditError)
    }
    const raw = await fs.readFile(path.join(dir, 'pip.md'), 'utf8')
    expect(raw).toBe(PIP_RAW)
  })
})
