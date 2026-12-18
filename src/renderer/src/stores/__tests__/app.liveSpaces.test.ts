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

  beforeEach(() => {
    const mock = setupHarness()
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

  it('skips a space the registry has no entry for', async () => {
    entries = []
    emit([live()])
    await vi.waitFor(() => expect(entries).toEqual([]))
    expect(app.liveSpaceIds).toEqual([])
  })

  it('skips a space with no PM root, which has nothing to open', async () => {
    emit([live({ pmRoot: null })])
    await vi.waitFor(() => expect(app.liveSpaceIds).toEqual([]))
  })
})
