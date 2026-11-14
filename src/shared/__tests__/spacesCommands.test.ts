import { describe, expect, it } from 'vitest'
import { COMMAND_SHORTCUT_MAP } from '../commands'
import { SHORTCUT_DEFAULTS } from '../shortcuts'
import { enterSpaceAction, spacesPaletteCommands, type SpacesMenuModel } from '../spacesMenu'

describe('Spaces shortcuts', () => {
  it('binds Go to Hub and the strip toggle to keys nothing else uses', () => {
    expect(SHORTCUT_DEFAULTS['spaces.goToHub']).toBe('ctrl_alt_j')
    expect(SHORTCUT_DEFAULTS['spaces.toggleStrip']).toBe('ctrl_alt_b')
    for (const key of ['ctrl_alt_j', 'ctrl_alt_b']) {
      expect(Object.values(SHORTCUT_DEFAULTS).filter((v) => v === key)).toHaveLength(1)
    }
  })

  it('shows the bindings on the palette commands, Back included', () => {
    expect(COMMAND_SHORTCUT_MAP['spaces:hub']).toBe('spaces.goToHub')
    expect(COMMAND_SHORTCUT_MAP['spaces:back']).toBe('spaces.goToHub')
    expect(COMMAND_SHORTCUT_MAP['spaces:toggle-strip']).toBe('spaces.toggleStrip')
  })
})

describe('spacesPaletteCommands', () => {
  const inSpace: SpacesMenuModel = {
    count: 0,
    sections: [
      {
        items: [
          { label: 'Go to Hub', action: 'spaces:hub', kind: 'hub' },
          { label: 'Hide Spaces Strip', action: 'spaces:toggle-strip', kind: 'strip' }
        ]
      },
      {
        label: 'Open',
        items: [{ label: 'kleron', action: enterSpaceAction('a'), kind: 'current' }]
      },
      {
        label: 'Pinned',
        items: [
          { label: 'oscine', action: enterSpaceAction('b'), kind: 'pinned' },
          { label: 'nas', action: enterSpaceAction('c'), kind: 'pinned', suffix: 'SSH homelab.local' }
        ]
      }
    ]
  }

  it('mirrors the menu in a space, leaving out the current space', () => {
    expect(spacesPaletteCommands(inSpace)).toEqual([
      { id: 'spaces:hub', label: 'Go to Hub', action: 'spaces:hub', kind: 'hub' },
      {
        id: 'spaces:toggle-strip',
        label: 'Hide Spaces Strip',
        action: 'spaces:toggle-strip',
        kind: 'strip'
      },
      {
        id: 'spaces:enter:b',
        label: 'Switch to Space: oscine',
        action: 'spaces:enter:b',
        kind: 'pinned'
      },
      {
        id: 'spaces:enter:c',
        label: 'Switch to Space: nas (SSH homelab.local)',
        action: 'spaces:enter:c',
        kind: 'pinned'
      }
    ])
  })

  it('offers Back to <space> from the Hub under one id', () => {
    const inHub: SpacesMenuModel = {
      count: 0,
      sections: [
        {
          items: [
            { label: 'Back to kleron', action: enterSpaceAction('a'), kind: 'back' },
            { label: 'Fold Spaces Column', action: 'spaces:toggle-strip', kind: 'strip' }
          ]
        },
        inSpace.sections[1]
      ]
    }
    expect(spacesPaletteCommands(inHub).map(({ id, label }) => ({ id, label }))).toEqual([
      { id: 'spaces:back', label: 'Back to kleron' },
      { id: 'spaces:toggle-strip', label: 'Fold Spaces Column' }
    ])
  })
})
