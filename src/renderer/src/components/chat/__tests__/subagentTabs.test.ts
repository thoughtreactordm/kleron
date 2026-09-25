import { describe, expect, it } from 'vitest'
import { MAX_SUBAGENT_TABS, splitSubagentTabs, subagentTabDetail } from '../subagentTabs'
import type { BackgroundTask } from '@shared/streamEvents'

function makeTask(
  id: string,
  startedAt: number,
  status: BackgroundTask['status'] = 'done',
  subagent?: BackgroundTask['subagent']
): BackgroundTask {
  return {
    id,
    label: `Task ${id}`,
    startedAt,
    status,
    ...(subagent ? { subagent } : {})
  } as BackgroundTask
}

describe('subagentTabs', () => {
  it('(a) <= max tasks -> all in tabs, history empty', () => {
    const tasks = [
      makeTask('task-1', 1000, 'running'),
      makeTask('task-2', 2000, 'done'),
      makeTask('task-3', 3000, 'failed')
    ]

    const result = splitSubagentTabs(tasks, null)
    expect(result.tabs).toHaveLength(3)
    expect(result.history).toHaveLength(0)
    expect(result.tabs.map((t) => t.id)).toEqual(
      expect.arrayContaining(['task-1', 'task-2', 'task-3'])
    )
  })

  it('(b) 25 finished tasks -> 5 tabs (the 5 newest), 20 in history newest first', () => {
    const tasks = Array.from({ length: 25 }, (_, i) =>
      makeTask(`task-${i + 1}`, (i + 1) * 1000, 'done')
    )

    const result = splitSubagentTabs(tasks, null)
    expect(result.tabs).toHaveLength(5)
    expect(result.tabs.map((t) => t.id)).toEqual([
      'task-25',
      'task-24',
      'task-23',
      'task-22',
      'task-21'
    ])

    expect(result.history).toHaveLength(20)
    const expectedHistoryIds = Array.from({ length: 20 }, (_, i) => `task-${20 - i}`)
    expect(result.history.map((t) => t.id)).toEqual(expectedHistoryIds)
  })

  it('(c) 7 running + 10 finished -> all 7 running in tabs, no finished tabs, 10 in history', () => {
    const runningTasks = Array.from({ length: 7 }, (_, i) =>
      makeTask(`run-${i + 1}`, (i + 1) * 1000, 'running')
    )
    const finishedTasks = Array.from({ length: 10 }, (_, i) =>
      makeTask(`done-${i + 1}`, (i + 1) * 1000, 'done')
    )
    const tasks = [...runningTasks, ...finishedTasks]

    const result = splitSubagentTabs(tasks, null)
    expect(result.tabs).toHaveLength(7)
    expect(result.tabs.every((t) => t.status === 'running')).toBe(true)
    expect(result.tabs.map((t) => t.id)).toEqual([
      'run-7',
      'run-6',
      'run-5',
      'run-4',
      'run-3',
      'run-2',
      'run-1'
    ])

    expect(result.history).toHaveLength(10)
    expect(result.history.every((t) => t.status !== 'running')).toBe(true)
    expect(result.history.map((t) => t.id)).toEqual([
      'done-10',
      'done-9',
      'done-8',
      'done-7',
      'done-6',
      'done-5',
      'done-4',
      'done-3',
      'done-2',
      'done-1'
    ])
  })

  it('(d) selected task is old and finished -> it is in tabs, tabs length is still max, and the oldest non-running tab moved to history', () => {
    const tasks = Array.from({ length: 10 }, (_, i) =>
      makeTask(`task-${i + 1}`, (i + 1) * 1000, 'done')
    )

    const result = splitSubagentTabs(tasks, 'task-1')

    expect(result.tabs).toHaveLength(MAX_SUBAGENT_TABS)
    expect(result.tabs.some((t) => t.id === 'task-1')).toBe(true)
    expect(result.tabs.some((t) => t.id === 'task-6')).toBe(false)
    expect(result.history.some((t) => t.id === 'task-6')).toBe(true)
    expect(result.history.some((t) => t.id === 'task-1')).toBe(false)
  })

  it('(e) subagentTabDetail joins role and short id with ·', () => {
    const taskWithRole = makeTask('12345678abcdef', 1000, 'done', {
      source: 'claude-native',
      role: 'Researcher'
    })
    expect(subagentTabDetail(taskWithRole)).toBe('Researcher · 12345678')

    const taskWithRoleAndModel = makeTask('abcdef123456', 2000, 'running', {
      source: 'antigravity-native',
      role: 'Coder',
      model: 'claude-3-7-sonnet'
    })
    expect(subagentTabDetail(taskWithRoleAndModel)).toBe('Coder · claude-3-7-sonnet · abcdef12')

    const taskWithoutSubagent = makeTask('87654321fedcba', 3000, 'done')
    expect(subagentTabDetail(taskWithoutSubagent)).toBe('87654321')
  })
})
