import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RemoteSpaces from '../RemoteSpaces.vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import type { SpaceEntry } from '@shared/spaces'
import type { RemoteSpaceInfo } from '@shared/remote/types'

/**
 * The phone's space screen (spec-kleron-remote §3.8, R1-6).
 *
 * Mounted, because the screen's whole job is a judgement about *reach*: a read
 * device may look at any space that is open and may not open one, and the two
 * cases differ only in which rows it can press.
 */
function entry(id: string, name: string, path: string): SpaceEntry {
  return {
    id,
    kind: 'project',
    name,
    location: { type: 'local', path },
    pinned: false,
    lastOpened: '2026-12-18T00:00:00.000Z'
  }
}

const LIVE: RemoteSpaceInfo[] = [
  { id: 'space-a', name: 'kleron', visible: true },
  { id: 'space-b', name: 'Docs', visible: false }
]

const REGISTRY = [
  entry('space-a', 'kleron', '/code/kleron'),
  entry('space-b', 'Docs', '/code/docs'),
  entry('space-parked', 'Parked', '/code/parked')
]

function mount(canAct = true, current = 'space-a'): ReturnType<typeof mountInApp> {
  return mountInApp(RemoteSpaces, { props: { current, live: LIVE, canAct } })
}

/**
 * The screen's own emits. `mountInApp` returns the host that wraps it in
 * `UApp`, whose `emitted()` sees only what bubbles natively — a click, never a
 * `switch`.
 */
function emitted(
  wrapper: ReturnType<typeof mount>['wrapper'],
  name: string
): unknown[][] | undefined {
  return wrapper.findComponent(RemoteSpaces).emitted(name)
}

/** The rows, by the space name each shows. */
function rows(wrapper: ReturnType<typeof mount>['wrapper']): Map<string, HTMLButtonElement> {
  const found = new Map<string, HTMLButtonElement>()
  for (const button of wrapper.findAll<HTMLButtonElement>('li button')) {
    found.set(button.text().trim(), button.element)
  }
  return found
}

/** What `space:list` answers: the live set, which carries no names. */
function liveSet(
  ...ids: string[]
): { id: string; kind: 'project'; pmRoot: string; visible: boolean }[] {
  return ids.map((id, i) => ({ id, kind: 'project', pmRoot: `/code/${id}`, visible: i === 0 }))
}

describe('RemoteSpaces', () => {
  let spaceOpen: ReturnType<typeof vi.fn>

  beforeEach(() => {
    spaceOpen = vi.fn(() => Promise.resolve({ ok: true, spaceId: 'space-parked', unavailable: [] }))
    stubWindowApi({
      spacesList: vi.fn(() => Promise.resolve(REGISTRY)),
      spaceList: vi.fn(() => Promise.resolve(liveSet('space-a', 'space-b'))),
      spaceOpen
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('lists the open spaces and the ones the desktop has closed, apart', async () => {
    const { wrapper } = mount()
    await settle()
    expect([...rows(wrapper).keys()]).toEqual(['kleron', 'Docs', 'Parked'])
    expect(wrapper.text()).toContain('Open on the desktop')
    expect(wrapper.text()).toContain('Not open')
    wrapper.unmount()
  })

  it('switches to another open space without opening anything', async () => {
    const { wrapper } = mount()
    await settle()
    await wrapper.findAll('li button')[1].trigger('click')
    await settle()
    expect(emitted(wrapper, 'switch')).toEqual([['space-b']])
    expect(spaceOpen).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('opens a closed space before switching to it', async () => {
    // The order matters: the gateway refuses a request naming a space that is
    // not live, so switching first would 403 every call after the reload.
    const { wrapper } = mount()
    await settle()
    await wrapper.findAll('li button')[2].trigger('click')
    await settle()
    expect(spaceOpen).toHaveBeenCalledWith({ kind: 'project', path: '/code/parked' })
    expect(emitted(wrapper, 'switch')).toEqual([['space-parked']])
    wrapper.unmount()
  })

  it('reports a space the desktop would not open rather than switching', async () => {
    spaceOpen.mockResolvedValue({ ok: false, reason: 'claimed', unavailable: ['/code/parked'] })
    const { wrapper } = mount()
    await settle()
    await wrapper.findAll('li button')[2].trigger('click')
    await settle()
    expect(emitted(wrapper, 'switch')).toBeUndefined()
    expect(wrapper.text()).toContain('could not be opened on the desktop (claimed)')
    wrapper.unmount()
  })

  it('leaves a read device the closed spaces disabled, not hidden', async () => {
    // "It exists, but not from here" is the true answer; hiding them would read
    // as "you have one project".
    const { wrapper } = mount(false)
    await settle()
    const found = rows(wrapper)
    expect(found.get('Parked')?.disabled).toBe(true)
    expect(found.get('Docs')?.disabled).toBe(false)
    expect(wrapper.text()).toContain('Read only')
    wrapper.unmount()
  })

  it('does not offer the space it is already on', async () => {
    const { wrapper } = mount()
    await settle()
    expect(rows(wrapper).get('kleron')?.disabled).toBe(true)
    wrapper.unmount()
  })

  it('shows a space opened at the desk since the phone booted', async () => {
    // `props.live` is the boot-time `/session` snapshot. Without the refresh,
    // a space opened since would sit under "Not open" and stay disabled for a
    // read device until a manual reload (review round 18).
    stubWindowApi({
      spacesList: vi.fn(() => Promise.resolve(REGISTRY)),
      spaceList: vi.fn(() => Promise.resolve(liveSet('space-a', 'space-b', 'space-parked'))),
      spaceOpen
    })
    const { wrapper } = mount(false)
    await settle()
    expect(wrapper.text()).not.toContain('Not open')
    expect(rows(wrapper).get('Parked')?.disabled).toBe(false)
    wrapper.unmount()
  })

  it('moves a space closed at the desk since boot down to Not open', async () => {
    stubWindowApi({
      spacesList: vi.fn(() => Promise.resolve(REGISTRY)),
      spaceList: vi.fn(() => Promise.resolve(liveSet('space-a'))),
      spaceOpen
    })
    const { wrapper } = mount()
    await settle()
    expect([...rows(wrapper).keys()]).toEqual(['kleron', 'Docs', 'Parked'])
    // Docs is now one of the closed ones, so opening it is `space:open`.
    await wrapper.findAll('li button')[1].trigger('click')
    await settle()
    expect(spaceOpen).toHaveBeenCalledWith({ kind: 'project', path: '/code/docs' })
    wrapper.unmount()
  })

  it('keeps the boot snapshot when the live list cannot be read', async () => {
    stubWindowApi({
      spacesList: vi.fn(() => Promise.resolve(REGISTRY)),
      spaceList: vi.fn(() => Promise.reject(new Error('refused'))),
      spaceOpen
    })
    const { wrapper } = mount()
    await settle()
    expect([...rows(wrapper).keys()]).toEqual(['kleron', 'Docs', 'Parked'])
    wrapper.unmount()
  })

  it('ignores a second tap while an open is in flight', async () => {
    // Both taps would otherwise reach `space:open`, and the client reloads on
    // the switch each one emits.
    let release = (): void => {}
    spaceOpen.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ ok: true, spaceId: 'space-parked', unavailable: [] })
        })
    )
    const { wrapper } = mount()
    await settle()
    await wrapper.findAll('li button')[2].trigger('click')
    await wrapper.findAll('li button')[2].trigger('click')
    release()
    await settle()
    expect(spaceOpen).toHaveBeenCalledTimes(1)
    expect(emitted(wrapper, 'switch')).toEqual([['space-parked']])
    wrapper.unmount()
  })

  it('still works when the registry cannot be read', async () => {
    // The open spaces alone make a working screen: a shorter list, not a broken
    // one.
    stubWindowApi({
      spacesList: vi.fn(() => Promise.reject(new Error('refused'))),
      spaceList: vi.fn(() => Promise.resolve(liveSet('space-a', 'space-b'))),
      spaceOpen
    })
    const { wrapper } = mount()
    await settle()
    expect([...rows(wrapper).keys()]).toEqual(['kleron', 'Docs'])
    expect(wrapper.text()).not.toContain('Not open')
    wrapper.unmount()
  })

  describe('a desktop with no space open (R1-9)', () => {
    beforeEach(() => {
      // The desktop is on the Hub: the registry still holds every space it has
      // ever opened, and none of them is live.
      stubWindowApi({
        spacesList: vi.fn(() => Promise.resolve(REGISTRY)),
        spaceList: vi.fn(() => Promise.resolve([])),
        spaceOpen
      })
    })

    it('stands in for the chats, with no way back and every space to open', async () => {
      const { wrapper } = mountInApp(RemoteSpaces, {
        props: { current: '', live: [], canAct: true, dismissable: false }
      })
      await settle()
      expect([...rows(wrapper).keys()]).toEqual(['kleron', 'Docs', 'Parked'])
      // A back button would lead nowhere: there is no space to show behind it.
      expect(wrapper.find('[aria-label="Back to chats"]').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('Open on the desktop')
      expect(wrapper.text()).toContain('Nothing is open on the desktop')
      wrapper.unmount()
    })

    it('tells a read device it cannot wake one from here', async () => {
      const { wrapper } = mountInApp(RemoteSpaces, {
        props: { current: '', live: [], canAct: false, dismissable: false }
      })
      await settle()
      // Listed, so the person can see the phone is not the thing that is
      // empty — but pressing one is refused, so the rows are disabled.
      expect([...rows(wrapper).values()].every((b) => b.disabled)).toBe(true)
      expect(wrapper.text()).toContain('cannot open one')
      wrapper.unmount()
    })

    it('opens the space it was given, then switches to it', async () => {
      const { wrapper } = mountInApp(RemoteSpaces, {
        props: { current: '', live: [], canAct: true, dismissable: false }
      })
      await settle()
      await wrapper.findAll('li button')[2].trigger('click')
      await settle()
      expect(spaceOpen).toHaveBeenCalledWith({ kind: 'project', path: '/code/parked' })
      expect(emitted(wrapper, 'switch')).toEqual([['space-parked']])
      wrapper.unmount()
    })

    it('checks again on demand, because nothing will tell it', async () => {
      // The stream is closed while there is no space (`/events` needs one), so
      // a space opened at the desk reaches this screen only if it asks.
      const spaceList = vi.fn(() => Promise.resolve([] as ReturnType<typeof liveSet>))
      stubWindowApi({
        spacesList: vi.fn(() => Promise.resolve(REGISTRY)),
        spaceList,
        spaceOpen
      })
      const { wrapper } = mountInApp(RemoteSpaces, {
        props: { current: '', live: [], canAct: true, dismissable: false }
      })
      await settle()
      expect(wrapper.text()).not.toContain('Open on the desktop')

      spaceList.mockResolvedValue(liveSet('space-a'))
      await wrapper.get('[aria-label="Check again"]').trigger('click')
      await settle()
      expect(wrapper.text()).toContain('Open on the desktop')
      expect(spaceList).toHaveBeenCalledTimes(2)
      wrapper.unmount()
    })

    it('says so when a tap answers nothing, rather than reading as empty', async () => {
      // A failed read on mount is a shorter list; a tap that answers nothing
      // has to say so, or an unreachable desktop reads as "no spaces".
      stubWindowApi({
        spacesList: vi.fn(() => Promise.reject(new Error('desktop asleep'))),
        spaceList: vi.fn(() => Promise.reject(new Error('desktop asleep'))),
        spaceOpen
      })
      const { wrapper } = mountInApp(RemoteSpaces, {
        props: { current: '', live: [], canAct: true, dismissable: false }
      })
      await settle()
      expect(wrapper.text()).not.toContain('did not answer')

      await wrapper.get('[aria-label="Check again"]').trigger('click')
      await settle()
      expect(wrapper.text()).toContain('desktop asleep')
      wrapper.unmount()
    })

    it('offers the way out the shell behind it would have', async () => {
      const { wrapper } = mountInApp(RemoteSpaces, {
        props: { current: '', live: [], canAct: false, dismissable: false }
      })
      await settle()
      // A read device can press nothing else here, so without this it is a
      // dead end: no stream, no rows, no browser reload bar on a phone.
      await wrapper.get('button[aria-label="Check again"]').trigger('click')
      const out = wrapper.findAll('button').find((b) => b.text().trim() === 'Sign out')
      await out?.trigger('click')
      expect(emitted(wrapper, 'sign-out')).toHaveLength(1)
      wrapper.unmount()
    })
  })

  it('leaves sign-out to the shell when there is a shell behind it', async () => {
    const { wrapper } = mount()
    await settle()
    expect(wrapper.findAll('button').some((b) => b.text().trim() === 'Sign out')).toBe(false)
    expect(wrapper.find('[aria-label="Back to chats"]').exists()).toBe(true)
    wrapper.unmount()
  })
})
