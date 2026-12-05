import { describe, expect, it } from 'vitest'
import { isValidPrUrl, prPillLabel, resolveWorkspaceRepoLabel } from '../kanbanMeta'

describe('prPillLabel', () => {
  it('extracts #number from GitHub pull request URLs', () => {
    expect(prPillLabel('https://github.com/acme/app/pull/412')).toBe('#412')
    expect(prPillLabel('https://github.com/acme/app/pull/412/files')).toBe('#412')
    expect(prPillLabel('https://github.com/acme/app/pull/412#discussion_r99')).toBe('#412')
    expect(prPillLabel('https://ghe.corp.example/org/repo/pull/7?w=1')).toBe('#7')
  })

  it('extracts !number from GitLab merge request URLs', () => {
    expect(prPillLabel('https://gitlab.com/acme/app/-/merge_requests/42')).toBe('!42')
    expect(prPillLabel('https://gitlab.com/org/sub/repo/-/merge_requests/42/diffs')).toBe('!42')
    expect(prPillLabel('https://git.corp.example/team/svc/merge_requests/108')).toBe('!108')
  })

  it('extracts #number from Bitbucket pull request URLs', () => {
    expect(prPillLabel('https://bitbucket.org/acme/app/pull-requests/9')).toBe('#9')
    expect(
      prPillLabel('https://bitbucket.corp.example/projects/ENG/repos/api/pull-requests/9/overview')
    ).toBe('#9')
  })

  it('extracts #number from Azure DevOps pull request URLs', () => {
    expect(prPillLabel('https://dev.azure.com/acme/proj/_git/repo/pullrequest/55')).toBe('#55')
  })

  it('falls back to a short hostname label for generic http(s) URLs', () => {
    expect(prPillLabel('https://reviews.internal.dev/D12345')).toBe('reviews.internal.dev')
    expect(prPillLabel('https://www.example.com/changes/abc')).toBe('example.com')
  })

  it('falls back to PR for non-http(s) or malformed strings and empty for blank', () => {
    expect(prPillLabel('not-a-url')).toBe('PR')
    expect(prPillLabel('javascript:alert(1)')).toBe('PR')
    expect(prPillLabel('ftp://example.com/pull/4')).toBe('PR')
    expect(prPillLabel('')).toBe('')
    expect(prPillLabel('   ')).toBe('')
  })
})

describe('isValidPrUrl', () => {
  it('accepts http and https URLs', () => {
    expect(isValidPrUrl('https://github.com/acme/app/pull/412')).toBe(true)
    expect(isValidPrUrl('  http://localhost:3000/pr/1  ')).toBe(true)
  })

  it('rejects empty, malformed, and non-http(s) URLs', () => {
    expect(isValidPrUrl('')).toBe(false)
    expect(isValidPrUrl('   ')).toBe(false)
    expect(isValidPrUrl('github.com/acme/app/pull/412')).toBe(false)
    expect(isValidPrUrl('javascript:alert(1)')).toBe(false)
    expect(isValidPrUrl('file:///etc/passwd')).toBe(false)
    expect(isValidPrUrl('ftp://example.com/pr/1')).toBe(false)
  })
})

describe('resolveWorkspaceRepoLabel', () => {
  const folders = [
    { id: '01FOLDER_API', name: 'api' },
    { id: '01FOLDER_WEB', name: 'web' }
  ]

  it('resolves by folder name, legacy folder id, or falls back to raw value', () => {
    expect(resolveWorkspaceRepoLabel('api', folders)).toBe('api')
    expect(resolveWorkspaceRepoLabel('01FOLDER_WEB', folders)).toBe('web')
    expect(resolveWorkspaceRepoLabel('other-repo', folders)).toBe('other-repo')
    expect(resolveWorkspaceRepoLabel('  ', folders)).toBe('')
    expect(resolveWorkspaceRepoLabel(undefined, folders)).toBe('')
  })
})
