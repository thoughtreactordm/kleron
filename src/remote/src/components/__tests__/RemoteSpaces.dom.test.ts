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

describe('RemoteSpaces', () => {
  let spaceOpen: ReturnType<typeof vi.fn>

  beforeEach(() => {
    spaceOpen = vi.fn(() => Promise.resolve({ ok: true, spaceId: 'space-parked', unavailable: [] }))
    stubWindowApi({
      spacesList: vi.fn(() => Promise.resolve(REGISTRY)),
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

  it('still works when the registry cannot be read', async () => {
    // The open spaces alone make a working screen: a shorter list, not a broken
    // one.
    stubWindowApi({
      spacesList: vi.fn(() => Promise.reject(new Error('refused'))),
      spaceOpen
    })
    const { wrapper } = mount()
    await settle()
    expect([...rows(wrapper).keys()]).toEqual(['kleron', 'Docs'])
    expect(wrapper.text()).not.toContain('Not open')
    wrapper.unmount()
  })
})
