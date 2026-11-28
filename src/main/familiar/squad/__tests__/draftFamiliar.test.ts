import { describe, expect, it } from 'vitest'
import { checkDraft, draftPrompt, fileFromReply, type DraftContext } from '../draftFamiliar'

// ---------------------------------------------------------------------------
// R11, U19: New Familiar from a sentence. The app drafts the file; you check it.
// ---------------------------------------------------------------------------

const ctx: DraftContext = {
  familiars: [{ id: 'vivi', name: 'Vivi', outcome: 'Keeps main green.' }],
  reserved: ['vivi', 'cid', 'eiko', 'cecil', 'rydia']
}

const DRAFT = [
  '---',
  'id: sentry',
  'name: Sentry',
  'avatar: { species: bear, color: indigo }',
  'outcome: Keeps dependencies current and advisories answered.',
  'on: false',
  'triggers:',
  '  - agent-todo',
  "  - schedule: 'mon 08:00'",
  '    section: Weekly audit',
  'agent: null',
  '---',
  '# Playbook',
  '',
  '## Weekly audit',
  '',
  'Run the audit.',
  ''
].join('\n')

describe('draftPrompt', () => {
  it('carries the sentence, the squad to stay clear of, and the ids it may not take', () => {
    const prompt = draftPrompt('Keeps our deps current.\nAnd safe.', ctx)
    expect(prompt).toContain('> Keeps our deps current. And safe.')
    expect(prompt).toContain('- Vivi (vivi): Keeps main green.')
    expect(prompt).toContain('id must not be any of: vivi, cid, eiko, cecil, rydia.')
  })
})

describe('fileFromReply', () => {
  it('takes the file out of a fence or the talk around it', () => {
    expect(fileFromReply(`Here you go:\n\n\`\`\`markdown\n${DRAFT.trim()}\n\`\`\`\nEnjoy.`)).toBe(
      DRAFT
    )
    expect(fileFromReply(`Sure!\n${DRAFT}`)).toBe(DRAFT)
  })
})

describe('checkDraft', () => {
  it('loads a good draft as the roster would', () => {
    const check = checkDraft(DRAFT, ctx)
    expect(check.ok && check.familiar).toMatchObject({ id: 'sentry', name: 'Sentry', on: false })
  })

  it('says why a draft will not load', () => {
    expect(checkDraft(DRAFT.replace('id: sentry\n', ''), ctx)).toMatchObject({
      ok: false,
      error: 'id is required'
    })
    expect(checkDraft(DRAFT.replace('color: indigo', 'color: plaid'), ctx)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/avatar.color/)
    })
  })

  it("refuses a built-in's id, and one already in the squad", () => {
    const as = (id: string): string => DRAFT.replace('id: sentry', `id: ${id}`)
    expect(checkDraft(as('rydia'), ctx)).toMatchObject({ ok: false, error: /built-in/ })
    expect(
      checkDraft(as('pip'), { ...ctx, familiars: [{ id: 'pip', name: 'Pip', outcome: 'x' }] })
    ).toMatchObject({ ok: false, error: /already in the squad/ })
  })
})
