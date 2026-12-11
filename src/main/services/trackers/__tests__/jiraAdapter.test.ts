// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import {
  JiraAdapter,
  buildJiraSearchJql,
  escapeJqlString,
  mapJiraStatusCategory,
  type JiraAdapterConfig,
  type JiraFetchFn
} from '../jiraAdapter'
import { TrackerError } from '../types'

const FIXED_NOW = new Date('2026-12-05T15:00:00.000Z')

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

function makeAdapter(config: JiraAdapterConfig, fetchImpl?: JiraFetchFn): JiraAdapter {
  return new JiraAdapter({
    getConfig: () => config,
    fetchImpl,
    now: () => FIXED_NOW
  })
}

describe('JiraAdapter helpers', () => {
  it('maps Jira statusCategory keys accurately', () => {
    expect(mapJiraStatusCategory('new')).toBe('todo')
    expect(mapJiraStatusCategory('indeterminate')).toBe('in-progress')
    expect(mapJiraStatusCategory('done')).toBe('done')
    expect(mapJiraStatusCategory('undefined')).toBe('unknown')
    expect(mapJiraStatusCategory(undefined)).toBe('unknown')
  })

  it('builds JQL for empty, exact issue key, and escaped text queries', () => {
    expect(buildJiraSearchJql('')).toBe(
      'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC'
    )
    expect(buildJiraSearchJql('   ')).toBe(
      'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC'
    )
    expect(buildJiraSearchJql('proj-42')).toBe('key = "PROJ-42" ORDER BY updated DESC')
    expect(buildJiraSearchJql('fix "login" \\ retry')).toBe(
      'summary ~ "fix \\"login\\" \\\\ retry" ORDER BY updated DESC'
    )
    expect(escapeJqlString('line1\n"line2"')).toBe('line1 \\"line2\\"')
  })
})

describe('JiraAdapter.parseLink', () => {
  const cloudAdapter = makeAdapter({
    baseUrl: 'https://acme.atlassian.net',
    authMode: 'cloud',
    email: 'dev@acme.com',
    token: 'secret-token'
  })

  it('recognizes /browse/KEY, ?selectedIssue=KEY, and /issues/KEY URLs', () => {
    expect(cloudAdapter.parseLink('https://acme.atlassian.net/browse/PROJ-123')).toEqual({
      key: 'PROJ-123',
      url: 'https://acme.atlassian.net/browse/PROJ-123'
    })

    expect(
      cloudAdapter.parseLink(
        'https://acme.atlassian.net/jira/software/projects/PROJ/boards/7?selectedIssue=proj-456'
      )
    ).toEqual({
      key: 'PROJ-456',
      url: 'https://acme.atlassian.net/browse/PROJ-456'
    })

    expect(
      cloudAdapter.parseLink(
        'https://acme.atlassian.net/jira/software/projects/PROJ/issues/WS50-6?filter=allissues'
      )
    ).toEqual({
      key: 'WS50-6',
      url: 'https://acme.atlassian.net/browse/WS50-6'
    })
  })

  it('recognizes configured Server/DC baseUrl including context paths', () => {
    const serverAdapter = makeAdapter({
      baseUrl: 'https://jira.internal.corp/jira/',
      authMode: 'pat',
      token: 'pat-secret'
    })

    expect(serverAdapter.parseLink('https://jira.internal.corp/jira/browse/ENG_2-88')).toEqual({
      key: 'ENG_2-88',
      url: 'https://jira.internal.corp/jira/browse/ENG_2-88'
    })

    expect(serverAdapter.parseLink('https://jira.internal.corp/jira/issues/ENG_2-89')).toEqual({
      key: 'ENG_2-89',
      url: 'https://jira.internal.corp/jira/browse/ENG_2-89'
    })
  })

  it('rejects non-Jira URLs and invalid schemes', () => {
    expect(cloudAdapter.parseLink('https://github.com/org/repo/issues/42')).toBeNull()
    expect(cloudAdapter.parseLink('https://linear.app/acme/issue/ENG-123/slug')).toBeNull()
    expect(cloudAdapter.parseLink('javascript:alert(1)')).toBeNull()
    expect(cloudAdapter.parseLink('not a url')).toBeNull()
  })
})

describe('JiraAdapter.fetch & search (Jira Cloud v3)', () => {
  const cloudConfig: JiraAdapterConfig = {
    baseUrl: 'https://acme.atlassian.net/',
    authMode: 'cloud',
    email: 'dev@acme.com',
    token: 'cloud-secret-token'
  }

  it('fetches and normalizes a Cloud v3 issue with ADF description and subtasks via GET only', async () => {
    const fetchMock = vi.fn<JiraFetchFn>(async () =>
      jsonResponse({
        key: 'PROJ-123',
        fields: {
          summary: 'Add pagination to orders API',
          description: {
            type: 'doc',
            version: 1,
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: 'Support ' },
                  { type: 'text', text: 'cursor', marks: [{ type: 'code' }] },
                  { type: 'text', text: ' pagination.' }
                ]
              }
            ]
          },
          status: {
            name: 'In Progress',
            statusCategory: { key: 'indeterminate' }
          },
          labels: ['backend', 'api'],
          assignee: { displayName: 'Jane Doe' },
          subtasks: [
            {
              key: 'PROJ-124',
              fields: {
                summary: 'Update SQL query',
                status: { statusCategory: { key: 'done' } }
              }
            },
            {
              key: 'PROJ-125',
              fields: {
                summary: 'Add integration tests',
                status: { statusCategory: { key: 'new' } }
              }
            }
          ],
          updated: '2026-12-05T14:30:00.000Z'
        }
      })
    )

    const adapter = makeAdapter(cloudConfig, fetchMock)
    const ticket = await adapter.fetch({
      key: 'PROJ-123',
      url: 'https://acme.atlassian.net/browse/PROJ-123'
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [calledUrl, calledInit] = fetchMock.mock.calls[0]
    expect(String(calledUrl)).toBe(
      'https://acme.atlassian.net/rest/api/3/issue/PROJ-123?fields=summary,description,status,labels,assignee,subtasks,updated,attachment'
    )
    expect(calledInit?.method).toBe('GET')
    const expectedAuth = `Basic ${Buffer.from('dev@acme.com:cloud-secret-token').toString('base64')}`
    expect((calledInit?.headers as Record<string, string>).Authorization).toBe(expectedAuth)

    expect(ticket).toEqual({
      provider: 'jira',
      key: 'PROJ-123',
      url: 'https://acme.atlassian.net/browse/PROJ-123',
      title: 'Add pagination to orders API',
      description: 'Support `cursor` pagination.',
      statusName: 'In Progress',
      statusCategory: 'in-progress',
      labels: ['backend', 'api'],
      assignee: 'Jane Doe',
      subtasks: [
        {
          key: 'PROJ-124',
          title: 'Update SQL query',
          statusCategory: 'done',
          url: 'https://acme.atlassian.net/browse/PROJ-124'
        },
        {
          key: 'PROJ-125',
          title: 'Add integration tests',
          statusCategory: 'todo',
          url: 'https://acme.atlassian.net/browse/PROJ-125'
        }
      ],
      updatedAt: '2026-12-05T14:30:00.000Z',
      fetchedAt: FIXED_NOW.toISOString()
    })
  })

  it('uses /rest/api/3/search/jql for Cloud search with Assigned to me and text JQL', async () => {
    const fetchMock = vi.fn<JiraFetchFn>(async () =>
      jsonResponse({
        issues: [
          {
            key: 'PROJ-10',
            fields: {
              summary: 'Assigned Story',
              description: null,
              status: { name: 'To Do', statusCategory: { key: 'new' } },
              labels: [],
              updated: '2026-12-05T10:00:00.000Z'
            }
          }
        ]
      })
    )

    const adapter = makeAdapter(cloudConfig, fetchMock)
    const assigned = await adapter.search('')
    expect(assigned).toHaveLength(1)
    expect(assigned[0].key).toBe('PROJ-10')

    const firstUrl = new URL(String(fetchMock.mock.calls[0][0]))
    expect(firstUrl.pathname).toBe('/rest/api/3/search/jql')
    expect(firstUrl.searchParams.get('jql')).toBe(
      'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC'
    )

    await adapter.search('billing "v2"')
    const secondUrl = new URL(String(fetchMock.mock.calls[1][0]))
    expect(secondUrl.searchParams.get('jql')).toBe(
      'summary ~ "billing \\"v2\\"" ORDER BY updated DESC'
    )
  })
})

describe('JiraAdapter.fetch & search (Jira Server/DC PAT)', () => {
  const patConfig: JiraAdapterConfig = {
    baseUrl: 'https://jira.corp.local/jira',
    authMode: 'pat',
    token: 'my-pat-token'
  }

  it('uses Bearer PAT auth against REST v2 and normalizes wiki-markup descriptions', async () => {
    const fetchMock = vi.fn<JiraFetchFn>(async () =>
      jsonResponse({
        key: 'CORE-9',
        fields: {
          summary: 'Migrate auth middleware',
          description: 'h2. Context\n* Item one\n[Wiki|https://wiki.corp.local/auth]',
          status: { name: 'Done', statusCategory: { key: 'done' } },
          labels: ['security'],
          assignee: { displayName: 'Alex' },
          subtasks: [],
          updated: '2026-12-04T09:00:00.000Z'
        }
      })
    )

    const adapter = makeAdapter(patConfig, fetchMock)
    const ticket = await adapter.fetch({
      key: 'CORE-9',
      url: 'https://jira.corp.local/jira/browse/CORE-9'
    })

    const [calledUrl, calledInit] = fetchMock.mock.calls[0]
    expect(String(calledUrl)).toBe(
      'https://jira.corp.local/jira/rest/api/2/issue/CORE-9?fields=summary,description,status,labels,assignee,subtasks,updated,attachment'
    )
    expect(calledInit?.method).toBe('GET')
    expect((calledInit?.headers as Record<string, string>).Authorization).toBe(
      'Bearer my-pat-token'
    )
    expect(ticket.description).toBe('## Context\n- Item one\n[Wiki](https://wiki.corp.local/auth)')
    expect(ticket.statusCategory).toBe('done')
  })

  it('uses /rest/api/2/search for Server/DC PAT search', async () => {
    const fetchMock = vi.fn<JiraFetchFn>(async () => jsonResponse({ issues: [] }))
    const adapter = makeAdapter(patConfig, fetchMock)

    await adapter.search('CORE-9')
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.pathname).toBe('/jira/rest/api/2/search')
    expect(url.searchParams.get('jql')).toBe('key = "CORE-9" ORDER BY updated DESC')
  })
})

describe('JiraAdapter error classification & testConnection', () => {
  const secret = 'super-secret-api-token-999'
  const cloudConfig: JiraAdapterConfig = {
    baseUrl: 'https://acme.atlassian.net',
    authMode: 'cloud',
    email: 'dev@acme.com',
    token: secret
  }

  it('classifies 401, 404, 429, and network errors without leaking tokens', async () => {
    const adapter401 = makeAdapter(cloudConfig, async () => new Response('', { status: 401 }))
    await expect(
      adapter401.fetch({ key: 'PROJ-1', url: 'https://acme.atlassian.net/browse/PROJ-1' })
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof TrackerError &&
        err.code === 'auth' &&
        err.status === 401 &&
        !err.message.includes(secret)
      )
    })

    const adapter404 = makeAdapter(cloudConfig, async () => new Response('', { status: 404 }))
    await expect(
      adapter404.fetch({ key: 'PROJ-404', url: 'https://acme.atlassian.net/browse/PROJ-404' })
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TrackerError && err.code === 'not-found' && err.status === 404
    )

    const adapter429 = makeAdapter(cloudConfig, async () => new Response('', { status: 429 }))
    await expect(
      adapter429.fetch({ key: 'PROJ-1', url: 'https://acme.atlassian.net/browse/PROJ-1' })
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TrackerError && err.code === 'rate-limit' && err.retryable === true
    )

    const adapterNet = makeAdapter(cloudConfig, async () => {
      throw new Error('ECONNREFUSED')
    })
    await expect(
      adapterNet.fetch({ key: 'PROJ-1', url: 'https://acme.atlassian.net/browse/PROJ-1' })
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TrackerError && err.code === 'network' && err.retryable === true
    )
  })

  it('rejects invalid issue keys before making any network call', async () => {
    const fetchMock = vi.fn<JiraFetchFn>()
    const adapter = makeAdapter(cloudConfig, fetchMock)
    await expect(
      adapter.fetch({ key: 'not-a-key', url: 'https://acme.atlassian.net/browse/not-a-key' })
    ).rejects.toSatisfy((err: unknown) => err instanceof TrackerError && err.code === 'invalid-ref')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('tests connection against /myself for Cloud and PAT and handles failures safely', async () => {
    const okCloud = makeAdapter(cloudConfig, async (url) => {
      expect(String(url)).toBe('https://acme.atlassian.net/rest/api/3/myself')
      return jsonResponse({ displayName: 'Jane Doe' })
    })
    expect(await okCloud.testConnection()).toEqual({
      ok: true,
      provider: 'jira',
      authMode: 'cloud',
      account: 'Jane Doe',
      message: 'Connected to Jira as Jane Doe.'
    })

    const fail401 = makeAdapter(cloudConfig, async () => new Response('', { status: 401 }))
    const failed = await fail401.testConnection()
    expect(failed.ok).toBe(false)
    expect(failed.provider).toBe('jira')
    expect(failed.authMode).toBe('cloud')
    expect(failed.message).toContain('401')
    expect(failed.message).not.toContain(secret)

    const unconfigured = makeAdapter({
      baseUrl: 'https://acme.atlassian.net',
      authMode: 'cloud',
      email: '',
      token: ''
    })
    const missing = await unconfigured.testConnection()
    expect(missing.ok).toBe(false)
    expect(missing.message).toContain('Settings → Kanban')
  })

  it('automatically falls back to api.atlassian.com/ex/jira/{cloudId} for scoped Jira Cloud tokens', async () => {
    const calls: string[] = []
    const fetchMock = vi.fn<JiraFetchFn>(async (input) => {
      const url = String(input)
      calls.push(url)
      if (url === 'https://acme.atlassian.net/rest/api/3/myself') {
        return new Response('', { status: 401 })
      }
      if (url === 'https://acme.atlassian.net/_edge/tenant_info') {
        return jsonResponse({ cloudId: 'cloud-uuid-123' })
      }
      if (url === 'https://api.atlassian.com/ex/jira/cloud-uuid-123/rest/api/3/myself') {
        return jsonResponse({ displayName: 'Scoped User' })
      }
      if (
        url.startsWith('https://api.atlassian.com/ex/jira/cloud-uuid-123/rest/api/3/issue/PROJ-7')
      ) {
        return jsonResponse({
          key: 'PROJ-7',
          fields: {
            summary: 'Scoped fetch works',
            description: null,
            status: { name: 'To Do', statusCategory: { key: 'new' } },
            labels: [],
            subtasks: [],
            updated: '2026-12-05T10:00:00.000Z'
          }
        })
      }
      return new Response('', { status: 404 })
    })

    const adapter = makeAdapter(cloudConfig, fetchMock)
    const conn = await adapter.testConnection()
    expect(conn).toEqual({
      ok: true,
      provider: 'jira',
      authMode: 'cloud-scoped',
      account: 'Scoped User',
      message: 'Connected to Jira as Scoped User.'
    })

    const ticket = await adapter.fetch({
      key: 'PROJ-7',
      url: 'https://acme.atlassian.net/browse/PROJ-7'
    })
    expect(ticket.title).toBe('Scoped fetch works')
    expect(calls[calls.length - 1]).toContain(
      'https://api.atlassian.com/ex/jira/cloud-uuid-123/rest/api/3/issue/PROJ-7'
    )
  })

  it('falls back to the cloudId gateway when a cold issue fetch returns 404 for a scoped token', async () => {
    const calls: string[] = []
    const fetchMock = vi.fn<JiraFetchFn>(async (input) => {
      const url = String(input)
      calls.push(url)
      if (url.startsWith('https://acme.atlassian.net/rest/api/3/issue/PROJ-8')) {
        return new Response('', { status: 404 })
      }
      if (url === 'https://acme.atlassian.net/_edge/tenant_info') {
        return jsonResponse({ cloudId: 'cloud-uuid-456' })
      }
      if (
        url.startsWith('https://api.atlassian.com/ex/jira/cloud-uuid-456/rest/api/3/issue/PROJ-8')
      ) {
        return jsonResponse({
          key: 'PROJ-8',
          fields: {
            summary: 'Cold scoped fetch works',
            description: null,
            status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
            labels: [],
            subtasks: [],
            updated: '2026-12-05T10:00:00.000Z'
          }
        })
      }
      return new Response('', { status: 404 })
    })

    const adapter = makeAdapter(cloudConfig, fetchMock)
    const ticket = await adapter.fetch({
      key: 'PROJ-8',
      url: 'https://acme.atlassian.net/browse/PROJ-8'
    })
    expect(ticket.title).toBe('Cold scoped fetch works')
    expect(calls).toEqual([
      expect.stringContaining('https://acme.atlassian.net/rest/api/3/issue/PROJ-8'),
      'https://acme.atlassian.net/_edge/tenant_info',
      expect.stringContaining(
        'https://api.atlassian.com/ex/jira/cloud-uuid-456/rest/api/3/issue/PROJ-8'
      )
    ])
  })

  it('preserves 404 not-found when a classic token fetches a nonexistent issue', async () => {
    const fetchMock = vi.fn<JiraFetchFn>(async (input) => {
      const url = String(input)
      if (url === 'https://acme.atlassian.net/_edge/tenant_info') {
        return jsonResponse({ cloudId: 'cloud-uuid-789' })
      }
      if (url.startsWith('https://api.atlassian.com/ex/jira/')) {
        return new Response('', { status: 401 })
      }
      return new Response('', { status: 404 })
    })

    const adapter = makeAdapter(cloudConfig, fetchMock)
    await expect(
      adapter.fetch({ key: 'PROJ-404', url: 'https://acme.atlassian.net/browse/PROJ-404' })
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TrackerError && err.code === 'not-found' && err.status === 404
    )
  })

  it('inlines Jira ADF image attachments as base64 data URIs and falls back to links for non-images', async () => {
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47])
    const fetchMock = vi.fn<JiraFetchFn>(async (input) => {
      const url = String(input)
      if (url.startsWith('https://acme.atlassian.net/rest/api/3/issue/PROJ-9')) {
        return jsonResponse({
          key: 'PROJ-9',
          fields: {
            summary: 'Issue with image',
            description: {
              type: 'doc',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'See screenshot:' }] },
                {
                  type: 'mediaSingle',
                  content: [
                    {
                      type: 'media',
                      attrs: { type: 'file', id: 'media-uuid-1', alt: 'shot.png' }
                    }
                  ]
                },
                {
                  type: 'mediaGroup',
                  content: [
                    {
                      type: 'media',
                      attrs: { type: 'file', id: 'media-uuid-2', alt: 'spec.pdf' }
                    }
                  ]
                }
              ]
            },
            attachment: [
              {
                id: '10001',
                filename: 'shot.png',
                mimeType: 'image/png',
                size: 4,
                content: 'https://acme.atlassian.net/rest/api/3/attachment/content/10001'
              },
              {
                id: '10002',
                filename: 'spec.pdf',
                mimeType: 'application/pdf',
                size: 1024,
                content: 'https://acme.atlassian.net/rest/api/3/attachment/content/10002'
              }
            ],
            status: { name: 'To Do', statusCategory: { key: 'new' } },
            labels: [],
            subtasks: [],
            updated: '2026-12-05T10:00:00.000Z'
          }
        })
      }
      if (url === 'https://acme.atlassian.net/rest/api/3/attachment/content/10001') {
        return new Response(pngBytes, {
          status: 200,
          headers: { 'content-type': 'image/png' }
        })
      }
      return new Response('', { status: 404 })
    })

    const adapter = makeAdapter(cloudConfig, fetchMock)
    const ticket = await adapter.fetch({
      key: 'PROJ-9',
      url: 'https://acme.atlassian.net/browse/PROJ-9'
    })

    expect(ticket.description).toContain(
      `![shot.png](data:image/png;base64,${Buffer.from(pngBytes).toString('base64')})`
    )
    expect(ticket.description).toContain(
      '[spec.pdf](https://acme.atlassian.net/rest/api/3/attachment/content/10002)'
    )
  })
})
