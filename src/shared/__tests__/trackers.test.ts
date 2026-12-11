import { describe, expect, it } from 'vitest'
import { computeTicketDrift, isTrackerProvider, type NormalizedTicket } from '../trackers'

function makeTicket(over: Partial<NormalizedTicket> = {}): NormalizedTicket {
  return {
    provider: 'jira',
    key: 'PROJ-123',
    url: 'https://acme.atlassian.net/browse/PROJ-123',
    title: 'Add cursor pagination to search API',
    description: '## Business case\nSupport large result sets.\n',
    statusName: 'In Progress',
    statusCategory: 'in-progress',
    labels: ['backend', 'api'],
    assignee: 'Ada Lovelace',
    subtasks: [
      {
        key: 'PROJ-124',
        title: 'Add cursor token encoder',
        statusCategory: 'done',
        url: 'https://acme.atlassian.net/browse/PROJ-124'
      },
      {
        key: 'PROJ-125',
        title: 'Wire endpoint query param',
        statusCategory: 'todo',
        url: 'https://acme.atlassian.net/browse/PROJ-125'
      }
    ],
    updatedAt: '2026-12-05T10:00:00.000Z',
    fetchedAt: '2026-12-05T10:05:00.000Z',
    ...over
  }
}

describe('isTrackerProvider', () => {
  it('accepts valid providers and rejects unknown strings', () => {
    expect(isTrackerProvider('jira')).toBe(true)
    expect(isTrackerProvider('github')).toBe(true)
    expect(isTrackerProvider('linear')).toBe(true)
    expect(isTrackerProvider('link')).toBe(true)
    expect(isTrackerProvider('asana')).toBe(false)
    expect(isTrackerProvider(null)).toBe(false)
  })
})

describe('computeTicketDrift', () => {
  it('returns no drift when tracked fields are unchanged', () => {
    const baseline = makeTicket()
    const current = makeTicket({
      // Non-drift metadata, line-ending differences, and label order should not trigger drift
      description: '## Business case\r\nSupport large result sets.\r\n',
      labels: ['api', 'backend', 'api'],
      assignee: 'Grace Hopper',
      updatedAt: '2026-12-05T12:00:00.000Z',
      fetchedAt: '2026-12-05T12:05:00.000Z'
    })
    expect(computeTicketDrift(baseline, current)).toEqual({
      hasDrift: false,
      changes: {}
    })
  })

  it('detects title changes', () => {
    const baseline = makeTicket()
    const current = makeTicket({ title: 'Add keyset pagination to search API' })
    const diff = computeTicketDrift(baseline, current)
    expect(diff.hasDrift).toBe(true)
    expect(diff.changes).toEqual({
      title: {
        before: 'Add cursor pagination to search API',
        after: 'Add keyset pagination to search API'
      }
    })
  })

  it('detects description changes', () => {
    const baseline = makeTicket()
    const current = makeTicket({
      description: '## Business case\nSupport large result sets.\n\n- AC1'
    })
    const diff = computeTicketDrift(baseline, current)
    expect(diff.hasDrift).toBe(true)
    expect(diff.changes).toEqual({
      description: {
        before: baseline.description,
        after: current.description
      }
    })
  })

  it('detects status name and status category changes', () => {
    const baseline = makeTicket({ statusName: 'In Progress', statusCategory: 'in-progress' })
    const current = makeTicket({ statusName: 'In Review', statusCategory: 'in-progress' })
    expect(computeTicketDrift(baseline, current)).toEqual({
      hasDrift: true,
      changes: {
        status: {
          beforeName: 'In Progress',
          afterName: 'In Review',
          beforeCategory: 'in-progress',
          afterCategory: 'in-progress'
        }
      }
    })

    const done = makeTicket({ statusName: 'In Progress', statusCategory: 'done' })
    expect(computeTicketDrift(baseline, done)).toEqual({
      hasDrift: true,
      changes: {
        status: {
          beforeName: 'In Progress',
          afterName: 'In Progress',
          beforeCategory: 'in-progress',
          afterCategory: 'done'
        }
      }
    })
  })

  it('detects added and removed labels', () => {
    const baseline = makeTicket({ labels: ['backend', 'api'] })
    const current = makeTicket({ labels: ['api', 'perf', 'v2'] })
    expect(computeTicketDrift(baseline, current)).toEqual({
      hasDrift: true,
      changes: {
        labels: {
          added: ['perf', 'v2'],
          removed: ['backend'],
          before: ['backend', 'api'],
          after: ['api', 'perf', 'v2']
        }
      }
    })
  })

  it('detects added, removed, and status-changed subtasks', () => {
    const baseline = makeTicket()
    const addedSubtask = {
      key: 'PROJ-126',
      title: 'Add pagination docs',
      statusCategory: 'todo' as const,
      url: 'https://acme.atlassian.net/browse/PROJ-126'
    }
    const current = makeTicket({
      subtasks: [
        // PROJ-124 removed
        {
          key: 'PROJ-125',
          title: 'Wire endpoint query param',
          statusCategory: 'done',
          url: 'https://acme.atlassian.net/browse/PROJ-125'
        },
        addedSubtask
      ]
    })

    expect(computeTicketDrift(baseline, current)).toEqual({
      hasDrift: true,
      changes: {
        subtasks: {
          added: [addedSubtask],
          removed: [baseline.subtasks[0]],
          statusChanged: [
            {
              key: 'PROJ-125',
              title: 'Wire endpoint query param',
              before: 'todo',
              after: 'done',
              url: 'https://acme.atlassian.net/browse/PROJ-125'
            }
          ]
        }
      }
    })
  })

  it('reports combined multi-field drift cleanly', () => {
    const baseline = makeTicket()
    const current = makeTicket({
      title: 'Updated title',
      statusName: 'Done',
      statusCategory: 'done',
      labels: ['backend', 'api', 'shipped']
    })
    const diff = computeTicketDrift(baseline, current)
    expect(diff.hasDrift).toBe(true)
    expect(Object.keys(diff.changes).sort()).toEqual(['labels', 'status', 'title'])
  })
})
