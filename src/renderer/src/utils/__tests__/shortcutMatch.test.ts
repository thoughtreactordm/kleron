import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindingToKbds } from '@renderer/composables/useShortcuts'
import { isModifierOnlyEvent, keyboardEventToBinding, matchesNuxtShortcut } from '../shortcutMatch'

const realPlatform = process.platform

function setPlatform(p: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: p, configurable: true })
  vi.stubGlobal('api', { platform: p })
}

function makeKeyEvent(init: {
  key: string
  code?: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
}): KeyboardEvent {
  return {
    key: init.key,
    code: init.code ?? '',
    ctrlKey: init.ctrlKey ?? false,
    metaKey: init.metaKey ?? false,
    altKey: init.altKey ?? false,
    shiftKey: init.shiftKey ?? false
  } as KeyboardEvent
}

afterEach(() => {
  vi.unstubAllGlobals()
  Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })
})

describe('shortcutMatch — macOS recording, matching, raw_ctrl, and Option dead keys', () => {
  it('normalizes macOS Cmd to ctrl and physical Control to raw_ctrl', () => {
    setPlatform('darwin')

    const cmdK = makeKeyEvent({ key: 'k', code: 'KeyK', metaKey: true })
    expect(keyboardEventToBinding(cmdK)).toBe('ctrl_k')
    expect(matchesNuxtShortcut(cmdK, 'ctrl_k')).toBe(true)
    expect(matchesNuxtShortcut(cmdK, 'raw_ctrl_k')).toBe(false)

    const physCtrlBacktick = makeKeyEvent({ key: '`', code: 'Backquote', ctrlKey: true })
    expect(keyboardEventToBinding(physCtrlBacktick)).toBe('raw_ctrl_`')
    expect(matchesNuxtShortcut(physCtrlBacktick, 'raw_ctrl_`')).toBe(true)
    expect(matchesNuxtShortcut(physCtrlBacktick, 'ctrl_`')).toBe(false)

    // Cmd+` must NOT trigger raw_ctrl_` (macOS switches OS windows with Cmd+`)
    const cmdBacktick = makeKeyEvent({ key: '`', code: 'Backquote', metaKey: true })
    expect(matchesNuxtShortcut(cmdBacktick, 'raw_ctrl_`')).toBe(false)
  })

  it('handles macOS Option dead keys and Shift-shifted punctuation in both recorder and matcher', () => {
    setPlatform('darwin')

    // Cmd+Option+E -> e.key is 'Dead', e.code is 'KeyE'
    const cmdOptE = makeKeyEvent({ key: 'Dead', code: 'KeyE', metaKey: true, altKey: true })
    expect(keyboardEventToBinding(cmdOptE)).toBe('ctrl_alt_e')
    expect(matchesNuxtShortcut(cmdOptE, 'ctrl_alt_e')).toBe(true)

    // Cmd+Option+[ -> e.key is '“', e.code is 'BracketLeft'
    const cmdOptBracket = makeKeyEvent({
      key: '“',
      code: 'BracketLeft',
      metaKey: true,
      altKey: true
    })
    expect(keyboardEventToBinding(cmdOptBracket)).toBe('ctrl_alt_[')
    expect(matchesNuxtShortcut(cmdOptBracket, 'ctrl_alt_[')).toBe(true)

    // Cmd+Shift+[ -> e.key is '{', e.code is 'BracketLeft'
    const cmdShiftBracket = makeKeyEvent({
      key: '{',
      code: 'BracketLeft',
      metaKey: true,
      shiftKey: true
    })
    expect(keyboardEventToBinding(cmdShiftBracket)).toBe('ctrl_shift_[')
    expect(matchesNuxtShortcut(cmdShiftBracket, 'ctrl_shift_[')).toBe(true)

    // Cmd+Option+Shift+D -> e.key is 'Î', e.code is 'KeyD'
    const cmdOptShiftD = makeKeyEvent({
      key: 'Î',
      code: 'KeyD',
      metaKey: true,
      altKey: true,
      shiftKey: true
    })
    expect(keyboardEventToBinding(cmdOptShiftD)).toBe('ctrl_alt_shift_d')
    expect(matchesNuxtShortcut(cmdOptShiftD, 'ctrl_alt_shift_d')).toBe(true)
  })

  it('matches Ctrl on Windows/Linux and rejects stray Meta key', () => {
    setPlatform('linux')

    const ctrlP = makeKeyEvent({ key: 'p', code: 'KeyP', ctrlKey: true })
    expect(keyboardEventToBinding(ctrlP)).toBe('ctrl_p')
    expect(matchesNuxtShortcut(ctrlP, 'ctrl_p')).toBe(true)
    expect(matchesNuxtShortcut(ctrlP, 'raw_ctrl_p')).toBe(true)

    const metaP = makeKeyEvent({ key: 'p', code: 'KeyP', metaKey: true })
    expect(matchesNuxtShortcut(metaP, 'ctrl_p')).toBe(false)
  })

  it('ignores bare modifier keydowns', () => {
    setPlatform('darwin')
    for (const key of ['Meta', 'Control', 'Shift', 'Alt']) {
      const ev = makeKeyEvent({ key })
      expect(isModifierOnlyEvent(ev)).toBe(true)
      expect(keyboardEventToBinding(ev)).toBe('')
    }
  })

  it('formats bindingToKbds with platform keycaps for single keys, raw_ctrl, and chords', () => {
    expect(bindingToKbds('ctrl_shift_p', 'darwin')).toEqual(['⌘', '⇧', 'P'])
    expect(bindingToKbds('raw_ctrl_`', 'darwin')).toEqual(['⌃', '`'])
    expect(bindingToKbds('ctrl_k ctrl_p', 'darwin')).toEqual(['⌘K', '⌘P'])

    expect(bindingToKbds('ctrl_shift_p', 'linux')).toEqual(['Ctrl', 'Shift', 'P'])
    expect(bindingToKbds('raw_ctrl_`', 'linux')).toEqual(['Ctrl', '`'])
    expect(bindingToKbds('ctrl_k ctrl_p', 'linux')).toEqual(['Ctrl+K', 'Ctrl+P'])
  })
})
