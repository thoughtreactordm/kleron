// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import {
  GitHubAdapter,
  extractGitHubSubtasks,
  mapGitHubStatusCategory,
  type GitHubFetchFn
} from '../githubAdapter'
import { TrackerError } from '../types'
import type { RunGhFn } from '../../../util/ghCli'

const FIXED_NOW = new Date('2026-12-05T15:30:00.000Z')

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

function makeAdapter(opts: {
  token?: string
  runGhImpl?: RunGhFn
  fetchImpl?: GitHubFetchFn
  cwd?: string
}): GitHubAdapter {
  return new GitHubAdapter({
    getToken: () => opts.token ?? '',
    getCwd: opts.cwd ? () => opts.cwd : undefined,
    runGhImpl: opts.runGhImpl,
    fetchImpl: opts.fetchImpl,
    now: () => FIXED_NOW
  })
}

describe('GitHubAdapter helpers', () => {
  it('maps GitHub issue state + labels/assignee into status categories', () => {
    expect(mapGitHubStatusCategory('open', [], false)).toBe('todo')
    expect(mapGitHubStatusCategory('OPEN', ['bug'], false)).toBe('todo')
    expect(mapGitHubStatusCategory('open', ['in progress'], false)).toBe('in-progress')
    expect(mapGitHubStatusCategory('open', ['WIP'], false)).toBe('in-progress')
    expect(mapGitHubStatusCategory('open', [], true)).toBe('in-progress')
    expect(mapGitHubStatusCategory('closed', [], false)).toBe('done')
    expect(mapGitHubStatusCategory('CLOSED', ['wip'], true)).toBe('done')
    expect(mapGitHubStatusCategory(undefined, [], false)).toBe('unknown')
  })

  it('extracts markdown checklist subtasks and ignores fenced code blocks', () => {
    const body = [
      '## Plan',
      '- [x] Add shared helper',
      '- [ ] Wire #43 into settings',
      '* [X] Follow up on other-org/shared-lib#7',
      '+ [ ] Check https://github.com/acme/kleron/issues/99#issuecomment-123',
      '- [ ] Duplicate ref #43 should get unique fallback key',
      '```md',
      '- [ ] Not a real subtask inside code fence',
      '```',
      '~~~',
      '- [x] Also ignored inside tilde fence',
      '~~~',
      '- [ ] Final verification'
    ].join('\n')

    expect(extractGitHubSubtasks(body, 'acme', 'kleron', 42)).toEqual([
      {
        key: '#42-1',
        title: 'Add shared helper',
        statusCategory: 'done'
      },
      {
        key: '#43',
        title: 'Wire #43 into settings',
        statusCategory: 'todo',
        url: 'https://github.com/acme/kleron/issues/43'
      },
      {
        key: 'other-org/shared-lib#7',
        title: 'Follow up on other-org/shared-lib#7',
        statusCategory: 'done',
        url: 'https://github.com/other-org/shared-lib/issues/7'
      },
      {
        key: '#99',
        title: 'Check https://github.com/acme/kleron/issues/99#issuecomment-123',
        statusCategory: 'todo',
        url: 'https://github.com/acme/kleron/issues/99'
      },
      {
        key: '#42-5',
        title: 'Duplicate ref #43 should get unique fallback key',
        statusCategory: 'todo'
      },
      {
        key: '#42-6',
        title: 'Final verification',
        statusCategory: 'todo'
      }
    ])
  })
})

describe('GitHubAdapter.parseLink', () => {
  const adapter = makeAdapter({})

  it('recognizes full GitHub issue URLs (stripping fragments/query) and owner/repo#N shorthand', () => {
    expect(adapter.parseLink('https://github.com/acme/kleron/issues/42')).toEqual({
      key: 'acme/kleron#42',
      url: 'https://github.com/acme/kleron/issues/42'
    })

    expect(
      adapter.parseLink('https://github.com/acme/kleron/issues/42#issuecomment-987654')
    ).toEqual({
      key: 'acme/kleron#42',
      url: 'https://github.com/acme/kleron/issues/42'
    })

    expect(adapter.parseLink('https://www.github.com/acme/kleron/issues/42/?q=1')).toEqual({
      key: 'acme/kleron#42',
      url: 'https://github.com/acme/kleron/issues/42'
    })

    expect(adapter.parseLink('acme/kleron#42')).toEqual({
      key: 'acme/kleron#42',
      url: 'https://github.com/acme/kleron/issues/42'
    })
  })

  it('rejects pull requests, non-GitHub hosts, and invalid references', () => {
    expect(adapter.parseLink('https://github.com/acme/kleron/pull/42')).toBeNull()
    expect(adapter.parseLink('https://github.com/acme/kleron/issues/0')).toBeNull()
    expect(adapter.parseLink('https://gitlab.com/acme/kleron/issues/42')).toBeNull()
    expect(adapter.parseLink('https://linear.app/acme/issue/ENG-88')).toBeNull()
    expect(adapter.parseLink('javascript:alert(1)')).toBeNull()
    expect(adapter.parseLink('not-an-issue')).toBeNull()
  })
})

describe('GitHubAdapter.fetch & search via gh CLI (primary)', () => {
  it('fetches and normalizes an issue via `gh issue view` without calling REST fetch', async () => {
    const runGhImpl = vi.fn<RunGhFn>(async () =>
      JSON.stringify({
        number: 42,
        title: 'Add GitHub tracker adapter',
        body: 'Implements pull-only sync.\n\n- [x] Extract ghCli\n- [ ] Add tests (#43)',
        state: 'OPEN',
        labels: [{ name: 'phase-2' }, { name: 'trackers' }],
        assignees: [{ login: 'octocat' }],
        updatedAt: '2026-12-05T14:00:00Z',
        url: 'https://github.com/acme/kleron/issues/42'
      })
    )
    const fetchImpl = vi.fn<GitHubFetchFn>()

    const adapter = makeAdapter({ runGhImpl, fetchImpl, cwd: '/workspace/kleron' })
    const ticket = await adapter.fetch({
      key: 'acme/kleron#42',
      url: 'https://github.com/acme/kleron/issues/42'
    })

    expect(fetchImpl).not.toHaveBeenCalled()
    expect(runGhImpl).toHaveBeenCalledWith(
      [
        'issue',
        'view',
        '42',
        '--repo',
        'acme/kleron',
        '--json',
        'number,title,body,state,labels,assignees,updatedAt,url'
      ],
      '/workspace/kleron'
    )
    expect(ticket).toEqual({
      provider: 'github',
      key: 'acme/kleron#42',
      url: 'https://github.com/acme/kleron/issues/42',
      title: 'Add GitHub tracker adapter',
      description: 'Implements pull-only sync.\n\n- [x] Extract ghCli\n- [ ] Add tests (#43)',
      statusName: 'Open',
      statusCategory: 'in-progress',
      labels: ['phase-2', 'trackers'],
      assignee: 'octocat',
      subtasks: [
        { key: '#42-1', title: 'Extract ghCli', statusCategory: 'done' },
        {
          key: '#43',
          title: 'Add tests (#43)',
          statusCategory: 'todo',
          url: 'https://github.com/acme/kleron/issues/43'
        }
      ],
      updatedAt: '2026-12-05T14:00:00Z',
      fetchedAt: FIXED_NOW.toISOString()
    })
  })

  it('searches assigned-to-me issues via `gh search issues` for empty and filtered queries', async () => {
    const runGhImpl = vi.fn<RunGhFn>(async () =>
      JSON.stringify([
        {
          number: 18,
          title: 'Fix sidebar focus ring',
          body: '',
          state: 'open',
          labels: [{ name: 'a11y' }],
          assignees: [{ login: 'octocat' }],
          updatedAt: '2026-12-05T12:00:00Z',
          url: 'https://github.com/acme/kleron/issues/18',
          repository: { nameWithOwner: 'acme/kleron' }
        }
      ])
    )
    const adapter = makeAdapter({ runGhImpl })

    const assigned = await adapter.search('')
    expect(assigned).toHaveLength(1)
    expect(assigned[0].key).toBe('acme/kleron#18')
    expect(runGhImpl).toHaveBeenLastCalledWith(
      [
        'search',
        'issues',
        '--assignee',
        '@me',
        '--state',
        'open',
        '--limit',
        '25',
        '--json',
        'number,title,body,state,labels,assignees,updatedAt,url,repository'
      ],
      undefined
    )

    await adapter.search('focus ring')
    expect(runGhImpl).toHaveBeenLastCalledWith(
      [
        'search',
        'issues',
        '--assignee',
        '@me',
        '--state',
        'open',
        '--limit',
        '25',
        '--json',
        'number,title,body,state,labels,assignees,updatedAt,url,repository',
        '--',
        'focus ring'
      ],
      undefined
    )
  })
})

describe('GitHubAdapter automatic fallback to REST API with PAT', () => {
  it('falls back to GitHub REST API when `gh` is not installed (ENOENT)', async () => {
    const enoent = Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' })
    const runGhImpl = vi.fn<RunGhFn>(async () => {
      throw new Error('gh issue view failed: the GitHub CLI (gh) is not installed', {
        cause: enoent
      })
    })
    const fetchImpl = vi.fn<GitHubFetchFn>(async (input, init) => {
      expect(String(input)).toBe('https://api.github.com/repos/acme/kleron/issues/42')
      expect(init?.method).toBe('GET')
      const headers = init?.headers as Record<string, string>
      expect(headers.Authorization).toBe('Bearer ghp_test_token')
      return jsonResponse({
        number: 42,
        title: 'Fallback REST issue',
        body: '- [ ] Ship PAT fallback',
        state: 'open',
        labels: [{ name: 'trackers' }],
        assignee: null,
        assignees: [],
        updated_at: '2026-12-05T13:00:00Z',
        html_url: 'https://github.com/acme/kleron/issues/42'
      })
    })

    const adapter = makeAdapter({ token: 'ghp_test_token', runGhImpl, fetchImpl })
    const ticket = await adapter.fetch({
      key: 'acme/kleron#42',
      url: 'https://github.com/acme/kleron/issues/42'
    })

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(ticket.title).toBe('Fallback REST issue')
    expect(ticket.statusCategory).toBe('todo')
    expect(ticket.subtasks).toEqual([
      { key: '#42-1', title: 'Ship PAT fallback', statusCategory: 'todo' }
    ])
  })

  it('falls back to REST search API when `gh` is unauthenticated and skips PRs', async () => {
    const runGhImpl = vi.fn<RunGhFn>(async () => {
      throw new Error(
        'gh search issues failed: To get started with GitHub CLI, please run: gh auth login'
      )
    })
    const fetchImpl = vi.fn<GitHubFetchFn>(async (input, init) => {
      const url = new URL(String(input))
      expect(url.pathname).toBe('/search/issues')
      expect(url.searchParams.get('q')).toBe('is:issue is:open assignee:@me kanban')
      expect(init?.method).toBe('GET')
      return jsonResponse({
        items: [
          {
            number: 50,
            title: 'Kanban v2 intake',
            body: '',
            state: 'open',
            labels: [{ name: 'in-progress' }],
            assignee: { login: 'dev' },
            updated_at: '2026-12-05T11:00:00Z',
            html_url: 'https://github.com/acme/kleron/issues/50',
            repository_url: 'https://api.github.com/repos/acme/kleron'
          },
          {
            number: 51,
            title: 'Ignore this PR',
            state: 'open',
            pull_request: { url: 'https://api.github.com/repos/acme/kleron/pulls/51' },
            html_url: 'https://github.com/acme/kleron/pull/51'
          }
        ]
      })
    })

    const adapter = makeAdapter({ token: 'ghp_pat', runGhImpl, fetchImpl })
    const items = await adapter.search('kanban')

    expect(items).toHaveLength(1)
    expect(items[0].key).toBe('acme/kleron#50')
    expect(items[0].statusCategory).toBe('in-progress')
  })

  it('throws not-configured when `gh` is unavailable and no PAT is configured', async () => {
    const runGhImpl = vi.fn<RunGhFn>(async () => {
      throw new Error('gh issue view failed: the GitHub CLI (gh) is not installed')
    })
    const adapter = makeAdapter({ token: '', runGhImpl })

    await expect(
      adapter.fetch({ key: 'acme/kleron#42', url: 'https://github.com/acme/kleron/issues/42' })
    ).rejects.toMatchObject({
      name: 'TrackerError',
      provider: 'github',
      code: 'not-configured'
    })
  })

  it('does not take the word "authentication" in the command line for a sign-in failure', async () => {
    const runGhImpl = vi.fn<RunGhFn>(async () => {
      throw new Error('gh issue view failed: API rate limit exceeded', {
        cause: Object.assign(
          new Error('Command failed: gh issue view 42 --repo acme/authentication'),
          { stderr: 'API rate limit exceeded' }
        )
      })
    })

    await expect(
      makeAdapter({ runGhImpl }).fetch({
        key: 'acme/authentication#42',
        url: 'https://github.com/acme/authentication/issues/42'
      })
    ).rejects.toMatchObject({ code: 'rate-limit' })
  })

  it('propagates 404 from authenticated `gh` as not-found without masking', async () => {
    const runGhImpl = vi.fn<RunGhFn>(async () => {
      throw new Error('gh issue view failed: Could not resolve to an Issue with the number of 999.')
    })
    const fetchImpl = vi.fn<GitHubFetchFn>()
    const adapter = makeAdapter({ token: 'ghp_unused', runGhImpl, fetchImpl })

    await expect(
      adapter.fetch({ key: 'acme/kleron#999', url: 'https://github.com/acme/kleron/issues/999' })
    ).rejects.toMatchObject({
      name: 'TrackerError',
      provider: 'github',
      code: 'not-found'
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rejects invalid issue refs before making any calls', async () => {
    const runGhImpl = vi.fn<RunGhFn>()
    const adapter = makeAdapter({ runGhImpl })

    await expect(adapter.fetch({ key: 'bad-ref', url: '' })).rejects.toBeInstanceOf(TrackerError)
    expect(runGhImpl).not.toHaveBeenCalled()
  })
})

describe('GitHubAdapter.testConnection', () => {
  it('reports gh-cli mode when `gh auth status` succeeds', async () => {
    const runGhImpl = vi.fn<RunGhFn>(
      async () => 'github.com\n  ✓ Logged in to github.com account octocat (keyring)\n'
    )
    const adapter = makeAdapter({ runGhImpl })
    const result = await adapter.testConnection()

    expect(result).toEqual({
      ok: true,
      provider: 'github',
      authMode: 'gh-cli',
      account: 'octocat',
      message: 'Connected to GitHub via gh CLI as octocat.'
    })
  })

  it('reports pat mode when `gh` fails and PAT /user check succeeds', async () => {
    const runGhImpl = vi.fn<RunGhFn>(async () => {
      throw new Error('gh auth status failed: the GitHub CLI (gh) is not installed')
    })
    const fetchImpl = vi.fn<GitHubFetchFn>(async (input) => {
      expect(String(input)).toBe('https://api.github.com/user')
      return jsonResponse({ login: 'pat-user' })
    })
    const adapter = makeAdapter({ token: 'ghp_valid', runGhImpl, fetchImpl })
    const result = await adapter.testConnection()

    expect(result).toEqual({
      ok: true,
      provider: 'github',
      authMode: 'pat',
      account: 'pat-user',
      message: 'Connected to GitHub via PAT as pat-user.'
    })
  })

  it('reports actionable failure without leaking PAT on 401', async () => {
    const secret = 'ghp_super_secret_token_value'
    const runGhImpl = vi.fn<RunGhFn>(async () => {
      throw new Error('gh auth status failed: not logged into any GitHub hosts')
    })
    const fetchImpl = vi.fn<GitHubFetchFn>(async () =>
      jsonResponse({ message: 'Bad credentials' }, 401)
    )
    const adapter = makeAdapter({ token: secret, runGhImpl, fetchImpl })
    const result = await adapter.testConnection()

    expect(result.ok).toBe(false)
    expect(result.authMode).toBe('pat')
    expect(result.message).toContain('401')
    expect(result.message).not.toContain(secret)
  })
})
