import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import type { ArtifactMeta, ArtifactRefineRun } from '@shared/artifacts'
import ArtifactPanel from '@renderer/components/panels/ArtifactPanel.vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const META: ArtifactMeta = {
  id: '01hq-notes',
  type: 'markdown',
  title: 'Notes',
  created: '2026-07-01T00:00:00.000Z',
  updated: '2026-07-01T00:00:00.000Z',
  versions: [{ version: 1, file: 'v1.md', created: '2026-07-01T00:00:00.000Z', bytes: 8 }]
}
const UNMERGED = 'Nothing merged. Merge it yourself: agent-99999999'

let wrapper: VueWrapper | undefined
// The panel subscribes once per module load, so the first test's callback serves them all.
let emitRun: (run: ArtifactRefineRun) => void

beforeEach(async () => {
  stubWindowApi({
    artifactsGet: vi.fn(async () => META),
    artifactsReadVersion: vi.fn(async () => ({ content: '# Notes' })),
    onArtifactRefineState: (callback: typeof emitRun) => {
      emitRun = callback
      return () => {}
    }
  })
  wrapper = mountInApp(ArtifactPanel, {
    props: {
      params: { api: { id: 'artifact-1', isVisible: true }, params: { artifactId: META.id } }
    }
  }).wrapper
  await settle(10)
})

afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
})

async function noticeFor(over: Partial<ArtifactRefineRun>): Promise<string> {
  emitRun({
    runId: 'r1',
    artifactId: META.id,
    executorId: 'claude-cloud',
    target: 'claude-cloud',
    instruction: 'darker',
    fromVersion: 1,
    startedAt: '2026-07-01T00:00:00.000Z',
    status: 'done',
    ...over
  })
  await settle()
  return document.body.textContent ?? ''
}

describe('ArtifactPanel run notice', () => {
  it('shows unmerged work beside the new version', async () => {
    const text = await noticeFor({ version: 2, unmergedWork: UNMERGED })
    expect(text).toContain(`claude-cloud produced v2. ${UNMERGED}`)
  })

  it('shows unmerged work when the run failed', async () => {
    const text = await noticeFor({ status: 'failed', error: 'No document', unmergedWork: UNMERGED })
    expect(text).toContain('Refinement failed')
    expect(text).toContain(UNMERGED)
  })

  it('adds nothing to a run that left no work behind', async () => {
    const text = await noticeFor({ version: 2 })
    expect(text).toContain('claude-cloud produced v2.')
    expect(text).not.toContain('Nothing merged')
  })
})
