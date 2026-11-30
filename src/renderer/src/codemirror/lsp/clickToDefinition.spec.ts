import { afterEach, describe, expect, it, vi } from 'vitest'
import { definitionModifierHeld } from './clickToDefinition'

// The renderer reads the platform the preload bridge exposes on `window.api`.
function on(platform: NodeJS.Platform): void {
  vi.stubGlobal('api', { platform })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('definitionModifierHeld', () => {
  it('reads Cmd on macOS', () => {
    on('darwin')
    expect(definitionModifierHeld({ metaKey: true, ctrlKey: false } as MouseEvent)).toBe(true)
    // Ctrl-click is a right-click there, so it must not navigate.
    expect(definitionModifierHeld({ metaKey: false, ctrlKey: true } as MouseEvent)).toBe(false)
  })

  it('reads Ctrl everywhere else', () => {
    on('linux')
    expect(definitionModifierHeld({ metaKey: false, ctrlKey: true } as MouseEvent)).toBe(true)
    expect(definitionModifierHeld({ metaKey: true, ctrlKey: false } as MouseEvent)).toBe(false)
  })

  it('is false with no modifier at all', () => {
    on('win32')
    expect(definitionModifierHeld({ metaKey: false, ctrlKey: false } as KeyboardEvent)).toBe(false)
  })
})
