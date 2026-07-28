import { afterEach, describe, expect, it, vi } from 'vitest'
import { definitionModifierHeld } from './clickToDefinition'

function on(platform: string): void {
  vi.stubGlobal('navigator', { platform })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('definitionModifierHeld', () => {
  it('reads Cmd on macOS', () => {
    on('MacIntel')
    expect(definitionModifierHeld({ metaKey: true, ctrlKey: false } as MouseEvent)).toBe(true)
    // Ctrl-click is a right-click there, so it must not navigate.
    expect(definitionModifierHeld({ metaKey: false, ctrlKey: true } as MouseEvent)).toBe(false)
  })

  it('reads Ctrl everywhere else', () => {
    on('Linux x86_64')
    expect(definitionModifierHeld({ metaKey: false, ctrlKey: true } as MouseEvent)).toBe(true)
    expect(definitionModifierHeld({ metaKey: true, ctrlKey: false } as MouseEvent)).toBe(false)
  })

  it('is false with no modifier at all', () => {
    on('Win32')
    expect(definitionModifierHeld({ metaKey: false, ctrlKey: false } as KeyboardEvent)).toBe(false)
  })
})
