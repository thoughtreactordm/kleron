// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { LinearAdapter, mapLinearStatusCategory, type LinearFetchFn } from '../linearAdapter'
import { TrackerError } from '../types'

const FIXED_NOW = new Date('2026-12-05T15:30:00.000Z')

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

function makeAdapter(apiKey: string, fetchImpl?: LinearFetchFn): LinearAdapter {
  return new LinearAdapter({
    getApiKey: () => apiKey,
    fetchImpl,
    now: () => FIXED_NOW
  })
}

describe('LinearAdapter helpers', () => {
  it('maps Linear workflow state types to TicketStatusCategory', () => {
    expect(mapLinearStatusCategory('triage')).toBe('todo')
    expect(mapLinearStatusCategory('backlog')).toBe('todo')
    expect(mapLinearStatusCategory('unstarted')).toBe('todo')
    expect(mapLinearStatusCategory('started')).toBe('in-progress')
    expect(mapLinearStatusCategory('completed')).toBe('done')
    expect(mapLinearStatusCategory('canceled')).toBe('done')
    expect(mapLinearStatusCategory('other')).toBe('unknown')
    expect(mapLinearStatusCategory(undefined)).toBe('unknown')
  })
})

describe('LinearAdapter.parseLink', () => {
  const adapter = makeAdapter('lin_api_test')

  it('recognizes Linear issue URLs with and without trailing title slugs', () => {
    expect(adapter.parseLink('https://linear.app/acme/issue/ENG-88')).toEqual({
      key: 'ENG-88',
      url: 'https://linear.app/acme/issue/ENG-88'
    })

    expect(
      adapter.parseLink('https://linear.app/acme/issue/eng-88/add-linear-graphql-adapter')
    ).toEqual({
      key: 'ENG-88',
      url: 'https://linear.app/acme/issue/ENG-88'
    })

    expect(
      adapter.parseLink(
        'https://linear.app/acme/issue/TEAM2-104/slug-name?view=details#comment-abc'
      )
    ).toEqual({
      key: 'TEAM2-104',
      url: 'https://linear.app/acme/issue/TEAM2-104'
    })
  })

  it('rejects non-Linear hosts, non-issue paths, and invalid schemes', () => {
    expect(adapter.parseLink('https://github.com/acme/kleron/issues/42')).toBeNull()
    expect(adapter.parseLink('https://linear.app/acme/project/roadmap')).toBeNull()
    expect(adapter.parseLink('https://linear.app/acme/issue/not-a-key')).toBeNull()
    expect(adapter.parseLink('javascript:alert(1)')).toBeNull()
    expect(adapter.parseLink('')).toBeNull()
  })
})

describe('LinearAdapter.fetch & search', () => {
  it('fetches an issue via read-only GraphQL and normalizes children + state categories', async () => {
    const fetchImpl = vi.fn<LinearFetchFn>(async (input, init) => {
      expect(String(input)).toBe('https://api.linear.app/graphql')
      expect(init?.method).toBe('POST')
      const headers = init?.headers as Record<string, string>
      expect(headers.Authorization).toBe('lin_api_secret')

      const body = JSON.parse(String(init?.body)) as {
        query: string
        variables: Record<string, unknown>
      }
      expect(body.query).toContain('query IssueByIdentifier')
      expect(body.query).not.toMatch(/\bmutation\b/i)
      expect(body.variables).toEqual({ id: 'ENG-88' })

      return jsonResponse({
        data: {
          issue: {
            identifier: 'ENG-88',
            title: 'Linear GraphQL tracker adapter',
            description: '## Overview\n\nPull-only GraphQL integration.',
            url: 'https://linear.app/acme/issue/ENG-88/linear-graphql-tracker-adapter',
            updatedAt: '2026-12-05T14:20:00.000Z',
            state: { name: 'In Progress', type: 'started' },
            labels: { nodes: [{ name: 'phase-2' }, { name: 'linear' }] },
            assignee: { name: 'Ada Lovelace', displayName: 'Ada' },
            children: {
              nodes: [
                {
                  identifier: 'ENG-89',
                  title: 'Implement parseLink',
                  url: 'https://linear.app/acme/issue/ENG-89',
                  state: { name: 'Done', type: 'completed' }
                },
                {
                  identifier: 'ENG-90',
                  title: 'Add unit tests',
                  url: 'https://linear.app/acme/issue/ENG-90',
                  state: { name: 'Backlog', type: 'backlog' }
                }
              ]
            }
          }
        }
      })
    })

    const adapter = makeAdapter('lin_api_secret', fetchImpl)
    const ticket = await adapter.fetch({
      key: 'eng-88',
      url: 'https://linear.app/acme/issue/ENG-88'
    })

    expect(ticket).toEqual({
      provider: 'linear',
      key: 'ENG-88',
      url: 'https://linear.app/acme/issue/ENG-88/linear-graphql-tracker-adapter',
      title: 'Linear GraphQL tracker adapter',
      description: '## Overview\n\nPull-only GraphQL integration.',
      statusName: 'In Progress',
      statusCategory: 'in-progress',
      labels: ['phase-2', 'linear'],
      assignee: 'Ada',
      subtasks: [
        {
          key: 'ENG-89',
          title: 'Implement parseLink',
          statusCategory: 'done',
          url: 'https://linear.app/acme/issue/ENG-89'
        },
        {
          key: 'ENG-90',
          title: 'Add unit tests',
          statusCategory: 'todo',
          url: 'https://linear.app/acme/issue/ENG-90'
        }
      ],
      updatedAt: '2026-12-05T14:20:00.000Z',
      fetchedAt: FIXED_NOW.toISOString()
    })
  })

  it('queries viewer.assignedIssues on empty search and issueSearch on non-empty query', async () => {
    const queries: Array<{ query: string; variables: Record<string, unknown> }> = []
    const fetchImpl = vi.fn<LinearFetchFn>(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        query: string
        variables: Record<string, unknown>
      }
      queries.push(body)

      if (body.query.includes('assignedIssues')) {
        return jsonResponse({
          data: {
            viewer: {
              assignedIssues: {
                nodes: [
                  {
                    identifier: 'ENG-10',
                    title: 'Assigned open issue',
                    description: null,
                    url: 'https://linear.app/acme/issue/ENG-10',
                    updatedAt: '2026-12-05T10:00:00.000Z',
                    state: { name: 'Todo', type: 'unstarted' },
                    labels: { nodes: [] },
                    assignee: { name: 'Ada' },
                    children: { nodes: [] }
                  }
                ]
              }
            }
          }
        })
      }

      return jsonResponse({
        data: {
          issueSearch: {
            nodes: [
              {
                identifier: 'ENG-42',
                title: 'Search hit',
                description: 'Details',
                url: 'https://linear.app/acme/issue/ENG-42',
                updatedAt: '2026-12-05T11:00:00.000Z',
                state: { name: 'Canceled', type: 'canceled' },
                labels: { nodes: [{ name: 'wontfix' }] },
                assignee: null,
                children: { nodes: [] }
              }
            ]
          }
        }
      })
    })

    const adapter = makeAdapter('lin_api_key', fetchImpl)

    const assigned = await adapter.search('   ')
    expect(assigned).toHaveLength(1)
    expect(assigned[0].key).toBe('ENG-10')
    expect(assigned[0].statusCategory).toBe('todo')
    expect(queries[0].query).toContain('assignedIssues')
    expect(queries[0].query).toContain('nin: ["completed", "canceled"]')

    const searched = await adapter.search('kanban')
    expect(searched).toHaveLength(1)
    expect(searched[0].key).toBe('ENG-42')
    expect(searched[0].statusCategory).toBe('done')
    expect(queries[1].query).toContain('issueSearch')
    expect(queries[1].variables).toEqual({ query: 'kanban', first: 25 })
  })

  it('throws not-found when GraphQL returns null issue or entity-not-found error', async () => {
    const nullFetch = vi.fn<LinearFetchFn>(async () => jsonResponse({ data: { issue: null } }))
    const adapter1 = makeAdapter('lin_api_key', nullFetch)
    await expect(
      adapter1.fetch({ key: 'ENG-999', url: 'https://linear.app/acme/issue/ENG-999' })
    ).rejects.toMatchObject({
      name: 'TrackerError',
      provider: 'linear',
      code: 'not-found'
    })

    const errFetch = vi.fn<LinearFetchFn>(async () =>
      jsonResponse({
        errors: [{ message: 'Entity not found: Issue' }]
      })
    )
    const adapter2 = makeAdapter('lin_api_key', errFetch)
    await expect(
      adapter2.fetch({ key: 'ENG-999', url: 'https://linear.app/acme/issue/ENG-999' })
    ).rejects.toMatchObject({
      name: 'TrackerError',
      provider: 'linear',
      code: 'not-found'
    })
  })

  it('rejects invalid issue keys before making network calls', async () => {
    const fetchImpl = vi.fn<LinearFetchFn>()
    const adapter = makeAdapter('lin_api_key', fetchImpl)

    await expect(adapter.fetch({ key: 'invalid', url: '' })).rejects.toBeInstanceOf(TrackerError)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('LinearAdapter.testConnection & error handling', () => {
  it('succeeds with viewer displayName on valid API key', async () => {
    const fetchImpl = vi.fn<LinearFetchFn>(async () =>
      jsonResponse({
        data: {
          viewer: { id: 'u1', name: 'Ada Lovelace', displayName: 'Ada', email: 'ada@acme.com' }
        }
      })
    )
    const adapter = makeAdapter('lin_api_valid', fetchImpl)
    const result = await adapter.testConnection()

    expect(result).toEqual({
      ok: true,
      provider: 'linear',
      authMode: 'api-key',
      account: 'Ada',
      message: 'Connected to Linear as Ada.'
    })
  })

  it('reports not-configured when API key is missing', async () => {
    const adapter = makeAdapter('   ')
    const result = await adapter.testConnection()

    expect(result.ok).toBe(false)
    expect(result.authMode).toBe('api-key')
    expect(result.message).toContain('Settings → Kanban')
  })

  it('reports actionable 401 auth error without leaking the API key', async () => {
    const secret = 'lin_api_super_secret_value'
    const fetchImpl = vi.fn<LinearFetchFn>(async () =>
      jsonResponse({ errors: [{ message: 'Authentication required' }] }, 401)
    )
    const adapter = makeAdapter(secret, fetchImpl)
    const result = await adapter.testConnection()

    expect(result.ok).toBe(false)
    expect(result.message).toContain('401')
    expect(result.message).not.toContain(secret)
  })

  it('classifies GraphQL AUTHENTICATION_ERROR and network errors accurately', async () => {
    const authFetch = vi.fn<LinearFetchFn>(async () =>
      jsonResponse({
        errors: [{ message: 'Invalid API key', extensions: { code: 'AUTHENTICATION_ERROR' } }]
      })
    )
    const adapterAuth = makeAdapter('lin_api_bad', authFetch)
    await expect(adapterAuth.search('')).rejects.toMatchObject({
      provider: 'linear',
      code: 'auth'
    })

    const netFetch = vi.fn<LinearFetchFn>(async () => {
      throw new TypeError('fetch failed')
    })
    const adapterNet = makeAdapter('lin_api_ok', netFetch)
    const netResult = await adapterNet.testConnection()
    expect(netResult.ok).toBe(false)
    expect(netResult.message).toContain('Could not reach Linear')
  })
})
