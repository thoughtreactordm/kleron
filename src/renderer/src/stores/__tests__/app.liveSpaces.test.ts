import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness } from './_harness'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { useAppStore } from '../app'
import type { LiveSpace, SpaceEntry } from '@shared/spaces'

// A space main makes live while this window is running: today a remote device's
// `space:open` (spec-kleron-remote R1-7). The window has to end up with a tile
// for it — hidden, because what this window shows is this window's business and
// a phone must not move the grid in front of whoever is at the desk.

const ENTRY: SpaceEntry = {
  id: 'space-parked',
  kind: 'project',
  name: 'parked',
  location: { type: 'local', path: '/code/parked' },
  pinned: false,
  lastOpened: '2026-12-18T00:00:00.000Z'
}

function live(overrides: Partial<LiveSpace> = {}): LiveSpace {
  return { id: ENTRY.id, kind: 'project', pmRoot: '/code/parked', visible: false, ...overrides }
}

describe('app store — a space opened outside this window (R1-7)', () => {
  let app: ReturnType<typeof useAppStore>
  let emit: (spaces: LiveSpace[]) => void
  let entries: SpaceEntry[]
  /** The harness's `window.api`, for a test that re-stubs one method. */
  let mockApi: Record<string, unknown>

  beforeEach(() => {
    const mock = setupHarness()
    mockApi = mock.api
    entries = [ENTRY]
    emit = () => {}
    mock.api.onSpaceLiveChanged = vi.fn((cb: (spaces: LiveSpace[]) => void) => {
      emit = cb
      return () => {}
    })
    mock.api.spacesList = vi.fn(() => Promise.resolve(entries))
    // Installed before the store is created: the subscription is made in the
    // store body, as the PM-root one is.
    app = useAppStore()
  })

  it('adopts it as a live tile this window did not open', async () => {
    expect(app.liveSpaceIds).toEqual([])
    emit([live()])
    await vi.waitFor(() => expect(app.liveSpaceIds).toEqual([ENTRY.id]))
    expect(app.projectFor(ENTRY.id)).toEqual({ path: '/code/parked', name: 'parked' })
  })

  it('adopts it hidden even when main reports it visible', async () => {
    // `openSpaceInMain` never makes a space visible, so this is belt and braces
    // — but if it ever did, the phone would be moving the desk's screen.
    emit([live({ visible: true })])
    await vi.waitFor(() => expect(app.liveSpaceIds).toEqual([ENTRY.id]))
    expect(shownSpaceId.value).toBeNull()
  })

  it('leaves a space this window already has alone', async () => {
    // Main rebroadcasts the whole live set on every change, so the second
    // frame carries this space again. Re-adopting it would reset the tile.
    emit([live()])
    await vi.waitFor(() => expect(app.liveSpaceIds).toEqual([ENTRY.id]))
    entries = [{ ...ENTRY, name: 'renamed since' }]
    emit([live(), live({ id: 'space-other', pmRoot: null })])
    await vi.waitFor(() => expect(app.liveSpaceIds).toEqual([ENTRY.id]))
    expect(app.projectFor(ENTRY.id)).toEqual({ path: '/code/parked', name: 'parked' })
  })

  // The two negative cases await the store's own method rather than the
  // subscription: `liveSpaceIds` is already empty on tick 0, so a `waitFor`
  // that it stays empty passes before the registry read has even resolved —
  // and would pass just as well against code that adopted them (review).
  it('skips a space the registry has no entry for', async () => {
    entries = []
    await app.adoptNewLiveSpaces([live()])
    expect(app.liveSpaceIds).toEqual([])
  })

  it('skips a space with no PM root, which has nothing to open', async () => {
    await app.adoptNewLiveSpaces([live({ pmRoot: null })])
    expect(app.liveSpaceIds).toEqual([])
  })

  it('reads the registry only when the live set holds something new', async () => {
    // Every show, hide, suspend and close rebroadcasts the whole set, so the
    // common case is a frame with nothing new in it.
    await app.adoptNewLiveSpaces([live()])
    const reads = (window.api.spacesList as ReturnType<typeof vi.fn>).mock.calls.length
    await app.adoptNewLiveSpaces([live()])
    expect((window.api.spacesList as ReturnType<typeof vi.fn>).mock.calls.length).toBe(reads)
  })

  it('does not adopt a space that was closed while the registry was being read', async () => {
    // The registry read is an await, and the live set moves under it: a space
    // closed meanwhile is gone from the newer frame, and adopting it from the
    // stale one would leave a tile for a space main no longer has.
    let release = (): void => {}
    mockApi.spacesList = vi.fn(
      () =>
        new Promise((resolve) => {
          release = () => resolve(entries)
        })
    )
    const adopting = app.adoptNewLiveSpaces([live()])
    // Main's next frame, after the close: this space is no longer live.
    void app.adoptNewLiveSpaces([])
    release()
    await adopting
    expect(app.liveSpaceIds).toEqual([])
  })
})
