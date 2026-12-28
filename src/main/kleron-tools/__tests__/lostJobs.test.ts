import { tmpdir } from 'os'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackgroundTask } from '@shared/streamEvents'

// After a restart the agent still has the old job ids. Each one says what became of it.

const h = vi.hoisted(() => ({ tasks: [] as Partial<BackgroundTask>[], known: [] as string[] }))

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/ChatDatabase', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSubagentRuns: () => h.tasks.map((task) => ({ taskId: task.id, task }))
}))
vi.mock('../../services/chatDbRouting', () => ({ chatDbRouter: { projectFor: () => 'db' } }))
vi.mock('../../services/delegate', () => ({
  delegateJobService: {
    status: (_conv: string, id: string) => (h.known.includes(id) ? { jobId: id } : null)
  }
}))

import { lostJobs, summarizeLost, unknownJob } from '../lostJobs'

const job = (id: string, over: Partial<BackgroundTask> = {}): Partial<BackgroundTask> => ({
  id,
  taskType: 'delegate',
  status: 'abandoned',
  ...over
})

describe('jobs that ended with Kleron', () => {
  beforeEach(() => {
    h.known = ['dlg-new-2']
    h.tasks = [
      job('dlg-old-1', { status: 'done' }),
      job('dlg-old-2', { status: 'queued' }),
      job('dlg-old-3', { rerunId: 'dlg-mid-1' }),
      job('dlg-mid-1', { rerunId: 'dlg-new-2' }),
      job('dlg-new-2', { status: 'running' }),
      job('agent-1', { taskType: 'local_agent' })
    ]
  })

  it('lists only delegates main no longer has, with the newest rerun', () => {
    expect(lostJobs('c').map(({ jobId, rerunAs }) => [jobId, rerunAs])).toEqual([
      ['dlg-old-2', undefined],
      ['dlg-old-3', 'dlg-new-2'],
      ['dlg-mid-1', 'dlg-new-2']
    ])
  })

  it('names them in the summary, and adds nothing when there are none', () => {
    expect(summarizeLost(lostJobs('c'))).toEqual({
      lost: 'dlg-mid-1, dlg-old-2..3',
      lostRunAgainAs: { 'dlg-old-3': 'dlg-new-2', 'dlg-mid-1': 'dlg-new-2' },
      lostNote:
        'Kleron closed before the lost jobs finished, so they have no result. ' +
        'The user ran 2 of them again, under new ids.'
    })
    expect(summarizeLost([])).toEqual({})
  })

  it('says why an old id has no result', () => {
    expect(unknownJob('c', 'dlg-old-2').error).toMatch(/Kleron closed .* It was not run again\./)
    expect(unknownJob('c', 'dlg-old-3').error).toMatch(/ran it again as dlg-new-2/)
    expect(unknownJob('c', 'dlg-nope').error).toBe(
      'No delegate job "dlg-nope" for this conversation.'
    )
  })
})
