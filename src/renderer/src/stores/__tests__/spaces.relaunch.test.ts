import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { effectScope } from 'vue'
import { setupHarness, type ApiMock } from './_harness'
import { useAppStore } from '../app'
import { useSettingsStore } from '../settings'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { recentlyShown, warmSpaceIds } from '@renderer/composables/spaceGrids'
import { useProjectLifecycle } from '@renderer/composables/useProjectLifecycle'
import type { LiveSpace, SpaceEntry, SpaceRestoreFailure } from '@shared/spaces'

const notifyError = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/notifyError', () => ({ notifyError }))

// WS35-18 (spec-hub H26): at boot the renderer takes over the spaces main
// brought back. Every one is a live tile, only the visible one is shown (so
// only its grid mounts), and the others open their stores on first show.

const entry = (id: string, path: string): SpaceEntry => ({
  id,
  kind: 'project',
  name: path.split('/').pop()!,
  location: { type: 'local', path },
  pinned: false,
  lastOpened: '2026-11-14T00:00:00Z'
})

const ENTRIES = [
  entry('rl-a', '/relaunch/a'),
  entry('rl-b', '/relaunch/b'),
  entry('rl-c', '/relaunch/c')
]

const live = (visible: string | null): LiveSpace[] =>
  ENTRIES.map((e) => ({
    id: e.id,
    kind: 'project',
    pmRoot: (e.location as { path: string }).path,
    visible: e.id === visible
  }))

describe('relaunch restores live spaces, lazily', () => {
  let h: ApiMock
  let app: ReturnType<typeof useAppStore>
  let opened: Mock
  let stopScope: () => void

  async function boot(spaces: LiveSpace[], failures: SpaceRestoreFailure[] = []): Promise<void> {
    Object.assign(h.api, {
      spaceList: vi.fn(async () => spaces),
      spacesList: vi.fn(async () => ENTRIES),
      spaceTakeRestoreFailures: vi.fn(async () => failures)
    })
    await app.restoreLiveSpaces()
  }

  beforeEach(async () => {
    h = setupHarness()
    notifyError.mockClear()
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k)
    })
    ;(h.api.settingsGetAll as Mock).mockResolvedValue({ 'experience.mode': 'advanced' })
    await useSettingsStore().hydrate()
    app = useAppStore()
    opened = vi.fn()
    const scope = effectScope()
    scope.run(() => useProjectLifecycle().onSpaceOpen(opened))
    stopScope = () => scope.stop()
  })

  afterEach(() => {
    stopScope()
    vi.unstubAllGlobals()
  })

  it('brings back three live tiles with only the visible space shown', async () => {
    await boot(live('rl-b'))
    expect(app.liveSpaceIds).toEqual(['rl-a', 'rl-c', 'rl-b'])
    expect(shownSpaceId.value).toBe('rl-b')
    expect(h.api.spaceShow).toHaveBeenCalledTimes(1)
    expect(h.api.spaceShow).toHaveBeenCalledWith('rl-b')
    // One grid: the warm set holds only spaces that have been shown.
    expect(warmSpaceIds(recentlyShown.value, app.liveSpaceIds, 3)).toEqual(['rl-b'])
    // Only the shown space's stores opened.
    expect(opened).toHaveBeenCalledTimes(1)
    expect(opened).toHaveBeenCalledWith({ path: '/relaunch/b', name: 'b' }, 'rl-b')
    expect(app.projectFor('rl-a')).toEqual({ path: '/relaunch/a', name: 'a' })
    expect(notifyError).not.toHaveBeenCalled()
  })

  it("opens a restored space's stores on its first show, once", async () => {
    await boot(live('rl-b'))
    await app.showSpace('rl-a')
    expect(shownSpaceId.value).toBe('rl-a')
    expect(opened).toHaveBeenLastCalledWith({ path: '/relaunch/a', name: 'a' }, 'rl-a')
    await app.showSpace('rl-b')
    await app.showSpace('rl-a')
    expect(opened).toHaveBeenCalledTimes(2)
  })

  it('boots to the Hub with every space live when none was visible', async () => {
    await boot(live(null))
    expect(app.liveSpaceIds).toEqual(['rl-a', 'rl-b', 'rl-c'])
    expect(shownSpaceId.value).toBeNull()
    expect(h.api.spaceShow).not.toHaveBeenCalled()
    expect(opened).not.toHaveBeenCalled()
  })

  it('boots to the Hub with nothing live when main restored nothing', async () => {
    await boot([])
    expect(app.liveSpaceIds).toEqual([])
    expect(shownSpaceId.value).toBeNull()
  })

  it('gives the spaces that could not come back one notice', async () => {
    await boot(
      [],
      [
        { name: 'gone', reason: 'missing' },
        { name: 'taken', reason: 'claimed' }
      ]
    )
    expect(notifyError).toHaveBeenCalledTimes(1)
    expect(notifyError.mock.calls[0][0]).toMatchObject({
      title: "Couldn't reopen 2 spaces",
      description: expect.stringContaining('gone: its folder is gone')
    })
  })
})
