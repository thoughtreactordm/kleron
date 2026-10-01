import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useProjectGitStore } from '../projectGit'
import { useAppStore } from '../app'
import { ALLOWED_STORE_KEYS } from '../../../../main/store/schema'
import type { Project } from '../../types'

// WS24-12: git init offer for non-git projects under forced isolation.

vi.mock('../git', () => ({ useGitStore: () => ({ refresh: vi.fn(async () => {}) }) }))

describe('projectGit store', () => {
  let harness: ApiMock
  let store: ReturnType<typeof useProjectGitStore>

  beforeEach(() => {
    harness = setupHarness()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    useAppStore().currentProject = { path: '/plain', name: 'plain' } as Project
    harness.api.projectInitGit = vi.fn(async () => {})
    store = useProjectGitStore()
  })

  it('persists its declined list under a key main accepts', () => {
    // main rejects unknown keys; storeGet/storeSet are stubbed here, so this is
    // the check that the key is actually whitelisted.
    expect(ALLOWED_STORE_KEYS.has('gitInitDeclined')).toBe(true)
  })

  it('reports success when git init worked, even if saving the declined list fails', async () => {
    harness.api.storeSet = vi.fn(async () => {
      throw new Error('Unknown store key: gitInitDeclined')
    })

    expect(await store.initialize()).toBe(true)
    expect(store.isRepo).toBe(true)
  })

  it('reports failure when git init itself fails', async () => {
    harness.api.projectInitGit = vi.fn(async () => {
      throw new Error('boom')
    })
    expect(await store.initialize()).toBe(false)
  })
})
