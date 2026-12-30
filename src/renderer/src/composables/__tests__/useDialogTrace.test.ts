import { effectScope, nextTick, reactive, shallowReactive, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const diag = vi.hoisted(() => vi.fn())
vi.mock('@renderer/diagnostics/install', () => ({ diagEvent: diag }))

import { useDialogTrace } from '../useDialogTrace'

const Confirm = { __name: 'ConfirmThing' }

/** Nuxt UI's overlay list as it opens and closes, on the Vue that the test runs. */
function fakeOverlay(): () => {
  overlays: unknown[]
  create: (component: object) => {
    open: () => Promise<unknown>
    close: (value?: unknown) => void
  }
} {
  const overlays = shallowReactive<unknown[]>([])
  const create = (component: object): ReturnType<ReturnType<typeof useOverlay>['create']> => {
    const it = reactive({ component, isOpen: false, resolvers: [] as ((v: unknown) => void)[] })
    overlays.push(it)
    return {
      open: () => {
        it.isOpen = true
        return new Promise((resolve) => it.resolvers.push(resolve))
      },
      close: (value) => {
        it.isOpen = false
        for (const resolve of it.resolvers.splice(0)) resolve(value)
      }
    }
  }
  return () => ({ overlays, create })
}
let useOverlay: ReturnType<typeof fakeOverlay>

describe('useDialogTrace', () => {
  let scope: EffectScope
  const lines = (): unknown[] => diag.mock.calls.map(([, msg, data]) => [msg, data.answer])

  beforeEach(() => {
    diag.mockReset()
    useOverlay = fakeOverlay()
    vi.stubGlobal('useOverlay', useOverlay)
    scope = effectScope()
    scope.run(() => useDialogTrace())
  })
  afterEach(() => scope.stop())

  it('records what was asked and that it was answered', async () => {
    const dialog = useOverlay().create(Confirm)
    const answer = dialog.open()
    await nextTick()
    dialog.close(false)
    expect(await answer).toBe(false)
    expect(lines()).toEqual([
      ['shown', undefined],
      ['answered', false]
    ])
    expect(diag.mock.calls[0]![2]).toEqual({ dialog: 'ConfirmThing' })
  })

  it('tells a dialog that closed without an answer apart, each time it opens', async () => {
    const dialog = useOverlay().create(Confirm)
    for (let i = 0; i < 2; i++) {
      void dialog.open()
      await nextTick()
      dialog.close()
      await nextTick()
    }
    expect(lines().map((l) => (l as unknown[])[0])).toEqual([
      'shown',
      'closed without an answer',
      'shown',
      'closed without an answer'
    ])
  })

  it('leaves out what was typed', async () => {
    const dialog = useOverlay().create(Confirm)
    void dialog.open()
    await nextTick()
    dialog.close({ name: 'my secret group' })
    expect(JSON.stringify(diag.mock.calls)).not.toContain('secret')
  })
})
