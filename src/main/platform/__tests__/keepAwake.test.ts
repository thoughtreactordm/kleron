import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import type { ChildProcess } from 'child_process'

vi.mock('electron', () => ({
  powerSaveBlocker: {
    start: vi.fn(() => 1),
    stop: vi.fn(),
    isStarted: vi.fn(() => true)
  }
}))

import { createKeepAwake, linuxInhibitor, type KeepAwake, type KeepAwakeDeps } from '../keepAwake'

interface FakeInhibitor extends EventEmitter {
  kill: ReturnType<typeof vi.fn>
}

function fakeInhibitor(): FakeInhibitor {
  const emitter = new EventEmitter() as FakeInhibitor
  emitter.kill = vi.fn(() => {
    emitter.emit('exit', null, 'SIGTERM')
    return true
  })
  return emitter
}

function setup(platform: NodeJS.Platform): {
  awake: KeepAwake
  startBlocker: KeepAwakeDeps['startBlocker']
  stopBlocker: KeepAwakeDeps['stopBlocker']
  spawnInhibitor: KeepAwakeDeps['spawnInhibitor']
  warn: KeepAwakeDeps['warn']
  children: FakeInhibitor[]
} {
  const children: FakeInhibitor[] = []
  const startBlocker = vi.fn(() => 7)
  const stopBlocker = vi.fn()
  const spawnInhibitor = vi.fn(() => {
    const child = fakeInhibitor()
    children.push(child)
    return child as unknown as ChildProcess
  })
  const warn = vi.fn()
  const awake = createKeepAwake({ platform, startBlocker, stopBlocker, spawnInhibitor, warn })
  return { awake, startBlocker, stopBlocker, spawnInhibitor, warn, children }
}

describe('platform/keepAwake', () => {
  it.each(['darwin', 'win32'] as const)(
    'on %s, one blocker covers overlapping holds and stops only after the last release',
    (platform) => {
      const { awake, startBlocker, stopBlocker } = setup(platform)
      const first = awake.holdAwake('familiar')
      const second = awake.holdAwake('digest')

      expect(startBlocker).toHaveBeenCalledTimes(1)
      expect(awake.heldReasons()).toEqual(['familiar', 'digest'])

      first()
      expect(stopBlocker).not.toHaveBeenCalled()
      first()
      expect(stopBlocker).not.toHaveBeenCalled()
      expect(awake.heldReasons()).toEqual(['digest'])

      second()
      expect(stopBlocker).toHaveBeenCalledTimes(1)
      expect(stopBlocker).toHaveBeenCalledWith(7)
      expect(awake.heldReasons()).toEqual([])

      awake.holdAwake('later')
      expect(startBlocker).toHaveBeenCalledTimes(2)
    }
  )

  it.each(['darwin', 'win32'] as const)(
    'on %s, two holds with the same reason are two holds',
    (platform) => {
      const { awake, startBlocker, stopBlocker } = setup(platform)
      const first = awake.holdAwake('same')
      const second = awake.holdAwake('same')
      expect(startBlocker).toHaveBeenCalledTimes(1)
      first()
      expect(stopBlocker).not.toHaveBeenCalled()
      second()
      expect(stopBlocker).toHaveBeenCalledTimes(1)
    }
  )

  it('on linux, spawns one inhibitor for overlapping holds and kills it on the last release', () => {
    const { awake, spawnInhibitor, warn, children } = setup('linux')
    const first = awake.holdAwake('overnight')
    const second = awake.holdAwake('digest')

    expect(spawnInhibitor).toHaveBeenCalledTimes(1)
    expect(spawnInhibitor).toHaveBeenCalledWith('overnight')
    first()
    first()
    expect(children[0]?.kill).not.toHaveBeenCalled()
    second()
    expect(children[0]?.kill).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalled()
  })

  it('on linux, warns once when the inhibitor errors and tries again on each new hold', () => {
    const { awake, spawnInhibitor, warn, children } = setup('linux')
    const first = awake.holdAwake('overnight')
    children[0]?.emit('error', new Error('ENOENT'))
    expect(warn).toHaveBeenCalledTimes(1)

    const second = awake.holdAwake('still-held')
    expect(spawnInhibitor).toHaveBeenCalledTimes(2)
    children[1]?.emit('error', new Error('ENOENT'))
    expect(() => second()).not.toThrow()
    expect(() => first()).not.toThrow()
    expect(() => first()).not.toThrow()

    awake.holdAwake('fresh')
    expect(spawnInhibitor).toHaveBeenCalledTimes(3)
    expect(spawnInhibitor).toHaveBeenLastCalledWith('fresh')
    children[2]?.emit('error', new Error('ENOENT'))
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('on linux, warns once when the inhibitor exits while held and respawns on a later hold', () => {
    const { awake, spawnInhibitor, warn, children } = setup('linux')
    const release = awake.holdAwake('digest')
    children[0]?.emit('exit', 1, null)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(children[0]?.kill).not.toHaveBeenCalled()

    release()
    expect(children[0]?.kill).not.toHaveBeenCalled()
    awake.holdAwake('again')
    expect(spawnInhibitor).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('on linux, a new hold re-takes an inhibitor that died while another hold was still on', () => {
    const { awake, spawnInhibitor, children } = setup('linux')
    const long = awake.holdAwake('familiar')
    children[0]?.emit('exit', 1, null)

    const run = awake.holdAwake('run')
    expect(spawnInhibitor).toHaveBeenCalledTimes(2)
    run()
    expect(children[1]?.kill).not.toHaveBeenCalled()
    long()
    expect(children[1]?.kill).toHaveBeenCalledTimes(1)
  })

  it('on an unsupported platform, holds are a no-op and warn once', () => {
    const { awake, startBlocker, spawnInhibitor, warn } = setup('freebsd')
    const release = awake.holdAwake('x')
    awake.holdAwake('y')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(startBlocker).not.toHaveBeenCalled()
    expect(spawnInhibitor).not.toHaveBeenCalled()
    expect(awake.heldReasons()).toEqual(['x', 'y'])
    expect(() => release()).not.toThrow()
    expect(awake.heldReasons()).toEqual(['y'])
  })
})

describe('linuxInhibitor', () => {
  it.each(['GNOME', 'ubuntu:GNOME'])('asks the GNOME session itself on %s', (desktop) => {
    expect(linuxInhibitor('chat turn', desktop)).toEqual([
      'gnome-session-inhibit',
      ['--inhibit', 'suspend', '--app-id', 'Kleron', '--reason', 'chat turn', 'cat']
    ])
  })

  it.each(['KDE', 'XFCE', 'Hyprland', undefined])('blocks only idle in logind on %s', (desktop) => {
    expect(linuxInhibitor('chat turn', desktop)).toEqual([
      'systemd-inhibit',
      ['--what=idle', '--who=Kleron', '--why=chat turn', '--mode=block', 'cat']
    ])
  })
})
