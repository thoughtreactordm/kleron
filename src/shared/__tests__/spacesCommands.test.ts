import { describe, expect, it } from 'vitest'
import { COMMAND_SEED, COMMAND_SHORTCUT_MAP } from '../commands'
import { SHORTCUT_DEFAULTS, getDefaultShortcut, type ShortcutAction } from '../shortcuts'
import {
  enterSpaceAction,
  isSpacesMenuAction,
  spacesPaletteCommands,
  type SpacesMenuModel
} from '../spacesMenu'

describe('Spaces shortcuts', () => {
  it('binds Go to Hub, Back to last space and the strip toggle to keys nothing else uses', () => {
    expect(getDefaultShortcut('spaces.goToHub', 'linux')).toBe('ctrl_alt_j')
    expect(getDefaultShortcut('spaces.backToLast', 'linux')).toBe('ctrl_alt_k')
    expect(getDefaultShortcut('spaces.toggleStrip', 'linux')).toBe('ctrl_alt_b')
    const allActions = Object.keys(SHORTCUT_DEFAULTS) as ShortcutAction[]
    for (const key of ['ctrl_alt_j', 'ctrl_alt_k', 'ctrl_alt_b']) {
      expect(allActions.filter((a) => getDefaultShortcut(a, 'linux') === key)).toHaveLength(1)
    }
  })

  it('shows the bindings on the palette commands, Back included', () => {
    expect(COMMAND_SHORTCUT_MAP['spaces:hub']).toBe('spaces.goToHub')
    expect(COMMAND_SHORTCUT_MAP['spaces:back']).toBe('spaces.backToLast')
    expect(COMMAND_SHORTCUT_MAP['spaces:toggle-strip']).toBe('spaces.toggleStrip')
  })

  it('leaves Suspend and Close bindable but unbound', () => {
    expect(getDefaultShortcut('spaces.suspendSpace', 'linux')).toBe('')
    expect(getDefaultShortcut('spaces.closeSpace', 'linux')).toBe('')
    expect(COMMAND_SHORTCUT_MAP['spaces:suspend']).toBe('spaces.suspendSpace')
    expect(COMMAND_SHORTCUT_MAP['spaces:close']).toBe('spaces.closeSpace')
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
          {
            label: 'nas',
            action: enterSpaceAction('c'),
            kind: 'pinned',
            suffix: 'SSH homelab.local'
          }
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

  it('offers Suspend Space and Close Space under fixed ids, and suspended tiles to switch to', () => {
    const model: SpacesMenuModel = {
      count: 0,
      sections: [
        {
          label: 'Suspended',
          items: [{ label: 'site', action: enterSpaceAction('d'), kind: 'suspended' }]
        },
        {
          items: [
            { label: 'Suspend Space', action: 'spaces:suspend', kind: 'suspend' },
            { label: 'Close Space', action: 'spaces:close', kind: 'close' }
          ]
        }
      ]
    }
    expect(spacesPaletteCommands(model).map(({ id, label }) => ({ id, label }))).toEqual([
      { id: 'spaces:enter:d', label: 'Switch to Space: site' },
      { id: 'spaces:suspend', label: 'Suspend Space' },
      { id: 'spaces:close', label: 'Close Space' }
    ])
    expect(isSpacesMenuAction('spaces:suspend')).toBe(true)
    expect(isSpacesMenuAction('spaces:close')).toBe(true)
    expect(isSpacesMenuAction('spaces:quit')).toBe(false)
  })

  it('offers Back to <space> from the Hub under one id', () => {
    const inHub: SpacesMenuModel = {
      count: 0,
      sections: [
        {
          items: [
            { label: 'Back to kleron', action: 'spaces:back', kind: 'back' },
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
    expect(isSpacesMenuAction('spaces:back')).toBe(true)
  })

  it('recognizes space:save-as-blueprint as a menu action and keeps it seeded once in COMMAND_SEED', () => {
    expect(isSpacesMenuAction('space:save-as-blueprint')).toBe(true)
    const seeded = COMMAND_SEED.find((c) => c.id === 'space:save-as-blueprint')
    expect(seeded).toEqual({
      id: 'space:save-as-blueprint',
      label: 'Space: Save Current Space as Blueprint',
      category: 'Spaces',
      icon: 'i-tabler-bookmark-plus'
    })
    const model: SpacesMenuModel = {
      count: 0,
      sections: [
        {
          items: [
            {
              label: 'Save Space as Blueprint',
              action: 'space:save-as-blueprint',
              kind: 'save-blueprint'
            }
          ]
        }
      ]
    }
    expect(spacesPaletteCommands(model)).toEqual([])
  })
})

describe('Familiars palette commands (WS73-8)', () => {
  it('seeds Open Today’s Brief, Pause All, Resume All, and Settings: Open Familiars with zero Squad labels', () => {
    expect(COMMAND_SEED.find((c) => c.id === 'familiars:open-brief')).toEqual({
      id: 'familiars:open-brief',
      label: "Familiars: Open Today's Brief",
      category: 'Familiars',
      icon: 'i-tabler-notes'
    })
    expect(COMMAND_SEED.find((c) => c.id === 'familiars:pause-all')).toEqual({
      id: 'familiars:pause-all',
      label: 'Familiars: Pause All',
      category: 'Familiars',
      icon: 'i-tabler-player-pause'
    })
    expect(COMMAND_SEED.find((c) => c.id === 'familiars:resume-all')).toEqual({
      id: 'familiars:resume-all',
      label: 'Familiars: Resume All',
      category: 'Familiars',
      icon: 'i-tabler-player-play'
    })
    expect(COMMAND_SEED.find((c) => c.id === 'settings:open-familiar')?.label).toBe(
      'Settings: Open Familiars'
    )
    expect(COMMAND_SEED.filter((c) => /\bsquads?\b/i.test(c.label))).toEqual([])
  })
})
