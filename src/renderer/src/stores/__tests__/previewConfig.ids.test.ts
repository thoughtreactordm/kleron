import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectPreviewConfig } from '@shared/previewConfig'

vi.mock('../../composables/usePreviewRoot', () => ({ resolvePreviewRoot: () => '/p' }))
vi.mock('../../composables/useProjectLifecycle', () => ({
  useProjectLifecycle: () => ({ onSpaceShow: () => {}, onSpaceLeave: () => {} })
}))
vi.mock('@renderer/utils/notifyError', () => ({ notifyError: vi.fn() }))

const { usePreviewConfigStore } = await import('../previewConfig')

describe('preview config store by id (WS45-5)', () => {
  let disk: ProjectPreviewConfig

  beforeEach(() => {
    setActivePinia(createPinia())
    disk = {
      configs: [
        { id: 'a', name: 'Dev Server', command: 'npm run dev' },
        { id: 'b', name: 'Storybook', command: 'npm run storybook' }
      ],
      activeId: 'b'
    }
    const w = globalThis as unknown as { window: { api: Record<string, unknown> } }
    w.window.api = {
      platform: 'linux',
      previewConfigGet: vi.fn(async () => ({ ...disk, saved: true })),
      previewConfigSetConfigs: vi.fn(async (configs: ProjectPreviewConfig['configs']) => {
        disk = {
          configs,
          activeId: configs.some((c) => c.id === disk.activeId) ? disk.activeId : configs[0].id
        }
      }),
      previewConfigSetActive: vi.fn(async (id: string) => {
        disk = { ...disk, activeId: id }
      })
    }
  })

  it('renaming the active config keeps it active', async () => {
    const store = usePreviewConfigStore()
    await store.hydrate()
    await store.updateConfig('b', { name: 'Stories' })
    expect(store.activeConfigObj?.name).toBe('Stories')
    expect(disk.activeId).toBe('b')
  })

  it('Undo restores a deleted active config in place and active', async () => {
    const store = usePreviewConfigStore()
    await store.hydrate()
    const removed = await store.removeConfig('b')
    expect(store.activeId).toBe('a')
    await store.restoreConfig(removed!.config, removed!.index, removed!.wasActive)
    expect(store.configs.map((c) => c.id)).toEqual(['a', 'b'])
    expect(disk.activeId).toBe('b')
  })

  it('never deletes the last config, and duplicates below the original', async () => {
    const store = usePreviewConfigStore()
    await store.hydrate()
    const copy = await store.duplicateConfig('a')
    expect(store.configs.map((c) => c.id)).toEqual(['a', copy, 'b'])
    expect(store.configs[1].name).toBe('Dev Server copy')
    await store.removeConfig('a')
    await store.removeConfig(copy!)
    expect(await store.removeConfig('b')).toBeNull()
  })

  it('duplicates every field, and sends a cleared folder as no folder', async () => {
    disk.configs[0] = { ...disk.configs[0], cwd: 'web', env: { PORT: '3000', EMPTY: '' } }
    const store = usePreviewConfigStore()
    await store.hydrate()
    const copy = await store.duplicateConfig('a')
    const fields = { command: 'npm run dev', cwd: 'web', env: { PORT: '3000', EMPTY: '' } }
    expect(structuredClone(disk.configs[1])).toStrictEqual({
      id: copy,
      name: 'Dev Server copy',
      ...fields
    })

    await store.updateConfig('a', { cwd: undefined })
    expect(Object.keys(disk.configs[0])).not.toContain('cwd')
  })

  it('a loading flag covers the hydrate', async () => {
    const store = usePreviewConfigStore()
    const p = store.hydrate()
    expect(store.loading).toBe(true)
    await p
    expect(store.loading).toBe(false)
    expect(store.hasProject).toBe(true)
  })
})
