// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { LinkAdapter } from '../linkAdapter'
import { TrackerError } from '../types'

const FIXED_NOW = new Date('2026-12-05T15:00:00.000Z')

describe('LinkAdapter', () => {
  const adapter = new LinkAdapter({ now: () => FIXED_NOW })

  it('parses and normalizes Asana, Azure DevOps, Shortcut, Notion, and Trello URLs with zero network calls', async () => {
    const cases = [
      {
        url: 'https://app.asana.com/0/1200000001/1200000002/f',
        expectedKey: 'asana.com/1200000002',
        expectedTitle: 'asana.com/1200000002'
      },
      {
        url: 'https://dev.azure.com/acme/web/_workitems/edit/456',
        expectedKey: 'dev.azure.com/456',
        expectedTitle: 'dev.azure.com/456'
      },
      {
        url: 'https://app.shortcut.com/acme/story/1234/add-pagination',
        expectedKey: 'shortcut.com/add-pagination',
        expectedTitle: 'add pagination'
      },
      {
        url: 'https://www.notion.so/acme/Checkout-Redesign-a1b2c3d4e5f678901234567890123456',
        expectedKey: 'notion.so/Checkout-Redesign',
        expectedTitle: 'Checkout Redesign'
      },
      {
        url: 'https://trello.com/c/abc123/42-polish-toolbar',
        expectedKey: 'trello.com/42-polish-toolbar',
        expectedTitle: '42 polish toolbar'
      }
    ]

    for (const c of cases) {
      const ref = adapter.parseLink(c.url)
      expect(ref).toEqual({ key: c.expectedKey, url: c.url })

      const ticket = await adapter.fetch(ref!)
      expect(ticket).toEqual({
        provider: 'link',
        key: c.expectedKey,
        url: c.url,
        title: c.expectedTitle,
        description: '',
        statusName: 'Linked',
        statusCategory: 'unknown',
        labels: [],
        subtasks: [],
        updatedAt: '',
        fetchedAt: FIXED_NOW.toISOString()
      })
    }
  })

  it('handles root URLs without a path slug', async () => {
    const ref = adapter.parseLink('https://example.com')
    expect(ref).toEqual({ key: 'example.com', url: 'https://example.com/' })

    const ticket = await adapter.fetch(ref!)
    expect(ticket.key).toBe('example.com')
    expect(ticket.title).toBe('example.com')
    expect(ticket.statusCategory).toBe('unknown')
  })

  it('rejects non-http(s) schemes and malformed URLs', async () => {
    expect(adapter.parseLink('javascript:alert(1)')).toBeNull()
    expect(adapter.parseLink('file:///etc/passwd')).toBeNull()
    expect(adapter.parseLink('ftp://files.example.com/item')).toBeNull()
    expect(adapter.parseLink('mailto:dev@example.com')).toBeNull()
    expect(adapter.parseLink('not-a-url')).toBeNull()
    expect(adapter.parseLink('   ')).toBeNull()

    await expect(adapter.fetch({ key: 'bad', url: 'javascript:alert(1)' })).rejects.toSatisfy(
      (err: unknown) => err instanceof TrackerError && err.code === 'invalid-ref'
    )
  })
})
