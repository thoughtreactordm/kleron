// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import type { WorktreeApplyResult } from '@shared/worktree'
import ChatChangesCard from '../ChatChangesCard.vue'

const CONV = 'conv-1'

async function applyWith(result: WorktreeApplyResult): Promise<string> {
  stubWindowApi()
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useWorktreesStore()
  store.worktrees = [
    {
      id: 'wt-a',
      branch: 'wt/a',
      path: '/proj/.claude/worktrees/wt-a',
      status: 'running',
      agentLabel: 'claude',
      terminalId: '',
      conversationId: CONV,
      createdAt: '2026-12-28T00:00:00Z'
    }
  ]
  store.changes = {
    'wt-a': [{ path: 'a.txt', status: 'M', additions: 1, deletions: 1, patch: '' }]
  }
  vi.spyOn(store, 'refreshConversationChanges').mockResolvedValue([])
  vi.spyOn(store, 'applyForConversation').mockResolvedValue(result)
  const { wrapper } = mountInApp(ChatChangesCard, {
    pinia,
    props: { conversationId: CONV, streaming: false }
  })
  await wrapper
    .findAll('button')
    .find((b) => b.text() === 'Apply')!
    .trigger('click')
  await flushPromises()
  return wrapper.text()
}

describe('ChatChangesCard: a refused Apply', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('says how to finish what stopped an Apply', async () => {
    const error = 'The worktree has a rebase in progress. Finish it with "git rebase --continue".'
    const text = await applyWith({ ok: false, reason: 'unfinished', files: [], error })
    expect(text).toContain('The worktree is not ready to apply')
    expect(text).toContain(`Nothing was applied. ${error}`)
  })

  it('names the files that conflict', async () => {
    const text = await applyWith({ ok: false, reason: 'conflict', files: ['a.txt'], error: '' })
    expect(text).toContain('These changes conflict with your project')
    expect(text).toContain('a.txt. Nothing was applied.')
  })
})
