import { describe, expect, it, vi } from 'vitest'
import { createKeepAwake, createKeepAwakeGate } from '../keepAwake'

function setup(): {
  gate: ReturnType<typeof createKeepAwakeGate>
  state: { enabled: boolean; battery: boolean }
  held: string[]
} {
  const state = { enabled: true, battery: false }
  const held: string[] = []
  const gate = createKeepAwakeGate({
    enabled: () => state.enabled,
    onBattery: () => state.battery,
    hold: (reason) => {
      held.push(reason)
      return () => void held.splice(held.indexOf(reason), 1)
    }
  })
  return { gate, state, held }
}

describe('createKeepAwakeGate', () => {
  it('holds only when enabled and not on battery', () => {
    const { gate, state, held } = setup()
    const release = gate.hold('turn')
    expect(held).toEqual(['turn'])
    release()
    release()
    expect(held).toEqual([])

    state.battery = true
    gate.hold('turn')()
    expect(held).toEqual([])
  })

  it('lets go when the computer is unplugged mid-run, and holds again when it is plugged in', () => {
    const { gate, state, held } = setup()
    const release = gate.hold('delegate')
    state.battery = true
    gate.refresh()
    expect(held).toEqual([])

    state.battery = false
    gate.refresh()
    expect(held).toEqual(['delegate'])
    release()
    expect(held).toEqual([])
  })

  it('lets go when the setting is turned off mid-run', () => {
    const { gate, state, held } = setup()
    gate.hold('a')
    gate.hold('b')
    state.enabled = false
    gate.refresh()
    expect(held).toEqual([])
  })

  it('never takes a hold for work that already ended', () => {
    const { gate, state, held } = setup()
    state.battery = true
    gate.hold('turn')()
    state.battery = false
    gate.refresh()
    expect(held).toEqual([])
  })

  it('holds nothing when the setting or the battery cannot be read', () => {
    const { held } = setup()
    const gate = createKeepAwakeGate({
      enabled: () => {
        throw new Error('unreadable')
      },
      onBattery: () => false,
      hold: (reason) => {
        held.push(reason)
        return () => undefined
      }
    })
    gate.hold('turn')
    expect(held).toEqual([])
  })

  it('shares one block with the Familiar scheduler, and neither releases the other', () => {
    const stopBlocker = vi.fn()
    const awake = createKeepAwake({
      platform: 'win32',
      startBlocker: () => 1,
      stopBlocker,
      spawnInhibitor: vi.fn(),
      warn: vi.fn()
    })
    const gate = createKeepAwakeGate({
      enabled: () => true,
      onBattery: () => false,
      hold: awake.holdAwake
    })
    const releaseScheduler = awake.holdAwake('schedule')
    const releaseTurn = gate.hold('turn')

    releaseTurn()
    expect(awake.heldReasons()).toEqual(['schedule'])
    expect(stopBlocker).not.toHaveBeenCalled()

    const releaseNext = gate.hold('turn')
    releaseScheduler()
    expect(stopBlocker).not.toHaveBeenCalled()
    releaseNext()
    expect(stopBlocker).toHaveBeenCalledTimes(1)
  })
})
