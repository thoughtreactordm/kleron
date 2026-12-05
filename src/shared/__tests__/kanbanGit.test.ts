import { describe, expect, it } from 'vitest'
import {
  MAX_CARD_BRANCH_SLUG,
  effectiveTicketKey,
  formatCardPrClipboardText,
  formatCardPrMeta,
  isValidPrUrl,
  parsePrUrl,
  prPillLabel,
  resolveWorkspaceFolder,
  sanitizeGitBranchName,
  slugifyCardTitle,
  suggestCardBranchName
} from '../kanbanGit'

describe('effectiveTicketKey', () => {
  it('prefers card.ticketKey over workstream.ticketKey', () => {
    expect(effectiveTicketKey({ ticketKey: 'PROJ-124' }, { ticketKey: 'PROJ-123' })).toBe(
      'PROJ-124'
    )
  })

  it('falls back to workstream.ticketKey when card has none or whitespace', () => {
    expect(effectiveTicketKey({}, { ticketKey: 'PROJ-123' })).toBe('PROJ-123')
    expect(effectiveTicketKey({ ticketKey: '   ' }, { ticketKey: '  ENG-88  ' })).toBe('ENG-88')
  })

  it('returns undefined when neither card nor workstream has a ticketKey', () => {
    expect(effectiveTicketKey({})).toBeUndefined()
    expect(effectiveTicketKey({ ticketKey: '' }, { ticketKey: '  ' })).toBeUndefined()
    expect(effectiveTicketKey({}, null)).toBeUndefined()
  })
})

describe('suggestCardBranchName', () => {
  it('uses <type>/<KEY>-<slug> when card has ticketKey', () => {
    expect(
      suggestCardBranchName(
        { title: 'Add pagination', ticketKey: 'PROJ-123', workstream: 'WS50' },
        { tag: 'WS50', ticketKey: 'PROJ-100' }
      )
    ).toBe('feat/PROJ-123-add-pagination')
  })

  it('uses workstream ticketKey when card has no ticketKey', () => {
    expect(
      suggestCardBranchName(
        { title: 'Add pagination', workstream: 'WS50' },
        { tag: 'WS50', ticketKey: 'ENG-42' }
      )
    ).toBe('feat/ENG-42-add-pagination')
  })

  it('supports a custom branch type prefix', () => {
    expect(
      suggestCardBranchName({ title: 'Fix null crash', ticketKey: 'PROJ-9' }, undefined, 'fix')
    ).toBe('fix/PROJ-9-fix-null-crash')
  })

  it('falls back to <workstream-tag-lower>/<slug> when assigned to a workstream without ticketKey', () => {
    expect(
      suggestCardBranchName({ title: 'Wire kickoff helpers', workstream: 'WS50' }, { tag: 'WS50' })
    ).toBe('ws50/wire-kickoff-helpers')

    // Works even if workstream object is omitted (falls back to card.workstream)
    expect(suggestCardBranchName({ title: 'Wire kickoff helpers', workstream: 'W2.4' })).toBe(
      'w2.4/wire-kickoff-helpers'
    )
  })

  it('falls back to <type>/<slug> when neither ticketKey nor workstream is set', () => {
    expect(suggestCardBranchName({ title: 'Cleanup dead CSS' })).toBe('feat/cleanup-dead-css')
    expect(suggestCardBranchName({ title: 'Cleanup dead CSS' }, null, 'chore')).toBe(
      'chore/cleanup-dead-css'
    )
  })

  it('sanitizes invalid git ref characters and diacritics cleanly', () => {
    expect(
      suggestCardBranchName(
        { title: 'Café: fix ~weird^ref?*[x]\\ @{1}..lock!', ticketKey: 'org/repo#42' },
        null,
        'Feat!!'
      )
    ).toBe('feat/org-repo-42-cafe-fix-weird-ref-x-1-lock')

    expect(suggestCardBranchName({ title: '   !!!   ' })).toBe('feat/task')
  })

  it('bounds long title slugs cleanly at word boundaries', () => {
    const longTitle =
      'Implement multi repository worktree targeting and automatic branch capture on kickoff'
    const slug = slugifyCardTitle(longTitle)
    expect(slug.length).toBeLessThanOrEqual(MAX_CARD_BRANCH_SLUG)
    expect(slug.endsWith('-')).toBe(false)
    expect(slug).toBe('implement-multi-repository-worktree-targeting')

    const branch = suggestCardBranchName({ title: longTitle, ticketKey: 'PROJ-7' })
    expect(branch).toBe('feat/PROJ-7-implement-multi-repository-worktree-targeting')
  })
})

describe('sanitizeGitBranchName', () => {
  it('sanitizes slash-delimited refs and rejects unsafe ref patterns', () => {
    expect(sanitizeGitBranchName('feat/PROJ-123-add-pagination')).toBe(
      'feat/PROJ-123-add-pagination'
    )
    expect(sanitizeGitBranchName(' /feat//..bad@{name}.lock/ ')).toBe('feat/bad-name')
    expect(sanitizeGitBranchName('   ---   ')).toBe('')
  })
})

describe('formatCardPrMeta & formatCardPrClipboardText', () => {
  it('includes card ticketKey in PR title and Refs footer', () => {
    const meta = formatCardPrMeta(
      { title: 'Add pagination', ticketKey: 'PROJ-124' },
      { ticketKey: 'PROJ-123' }
    )
    expect(meta).toEqual({
      title: 'PROJ-124: Add pagination',
      footer: 'Refs: PROJ-124'
    })
    expect(
      formatCardPrClipboardText(
        { title: 'Add pagination', ticketKey: 'PROJ-124' },
        { ticketKey: 'PROJ-123' }
      )
    ).toBe('PROJ-124: Add pagination\n\nRefs: PROJ-124')
  })

  it('falls back to workstream ticketKey', () => {
    expect(formatCardPrMeta({ title: 'Add pagination' }, { ticketKey: 'PROJ-123' })).toEqual({
      title: 'PROJ-123: Add pagination',
      footer: 'Refs: PROJ-123'
    })
  })

  it('does not duplicate the ticket key when the title is already prefixed with it', () => {
    expect(formatCardPrMeta({ title: 'PROJ-123: Add pagination', ticketKey: 'PROJ-123' })).toEqual({
      title: 'PROJ-123: Add pagination',
      footer: 'Refs: PROJ-123'
    })
    expect(formatCardPrMeta({ title: '[PROJ-123] Add pagination', ticketKey: 'PROJ-123' })).toEqual(
      {
        title: '[PROJ-123] Add pagination',
        footer: 'Refs: PROJ-123'
      }
    )
  })

  it('omits footer when neither card nor workstream has a ticketKey', () => {
    expect(formatCardPrMeta({ title: 'Refactor store' })).toEqual({
      title: 'Refactor store',
      footer: ''
    })
    expect(formatCardPrClipboardText({ title: 'Refactor store' })).toBe('Refactor store')
  })
})

describe('PR URL & workspace folder helpers', () => {
  it('parses GitHub, GitLab, Bitbucket, and Azure DevOps PR URLs', () => {
    expect(parsePrUrl('https://github.com/acme/app/pull/412')).toEqual({
      number: '412',
      prefix: '#',
      label: '#412'
    })
    expect(parsePrUrl('https://gitlab.com/acme/app/-/merge_requests/42')).toEqual({
      number: '42',
      prefix: '!',
      label: '!42'
    })
    expect(parsePrUrl('https://bitbucket.org/acme/app/pull-requests/9')).toEqual({
      number: '9',
      prefix: '#',
      label: '#9'
    })
    expect(parsePrUrl('https://dev.azure.com/acme/proj/_git/repo/pullrequest/55')).toEqual({
      number: '55',
      prefix: '#',
      label: '#55'
    })
    expect(parsePrUrl('https://reviews.internal.dev/D12345')).toBeNull()
    expect(isValidPrUrl('https://github.com/acme/app/pull/412')).toBe(true)
    expect(prPillLabel('https://github.com/acme/app/pull/412')).toBe('#412')
  })

  it('resolves workspace folder by name or id', () => {
    const folders = [
      { id: 'f-api', name: 'api', path: '/ws/api' },
      { id: 'f-web', name: 'web', path: '/ws/web' }
    ]
    expect(resolveWorkspaceFolder('api', folders)).toEqual(folders[0])
    expect(resolveWorkspaceFolder('f-web', folders)).toEqual(folders[1])
    expect(resolveWorkspaceFolder('missing', folders)).toBeUndefined()
    expect(resolveWorkspaceFolder(undefined, folders)).toBeUndefined()
  })
})
