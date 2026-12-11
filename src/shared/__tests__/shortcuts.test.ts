import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMMAND_SEED, SHORTCUT_COMMAND_MAP } from '../commands'
import {
  SHORTCUT_DEFAULTS,
  SHORTCUT_SCOPES,
  formatShortcut,
  formatShortcutKeycaps,
  getDefaultShortcut,
  getShortcutScope,
  normalizeShortcut,
  parseShortcutSegment,
  shortcutToAccelerator,
  type ShortcutAction
} from '../shortcuts'

const SRC_ROOT = join(__dirname, '../..')
const RENDERER_SRC = join(SRC_ROOT, 'renderer/src')
const SOURCE_EXT = /\.(ts|tsx|vue)$/
const TEST_FILE = /\.(test|spec)\./

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      collectSourceFiles(full, out)
    } else if (SOURCE_EXT.test(entry.name) && !TEST_FILE.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

const ALL_ACTIONS = Object.keys(SHORTCUT_DEFAULTS) as ShortcutAction[]

describe('platform shortcut defaults (WS56-8)', () => {
  it('resolves macOS overrides for system collisions and compact/Magic Keyboard binds', () => {
    expect(getDefaultShortcut('terminal.toggle', 'linux')).toBe('ctrl_`')
    expect(getDefaultShortcut('terminal.toggle', 'win32')).toBe('ctrl_`')
    expect(getDefaultShortcut('terminal.toggle', 'darwin')).toBe('raw_ctrl_`')

    expect(getDefaultShortcut('explorer.rename', 'linux')).toBe('f2')
    expect(getDefaultShortcut('explorer.rename', 'darwin')).toBe('ctrl_shift_r')

    expect(getDefaultShortcut('kanban.renameCard', 'linux')).toBe('f2')
    expect(getDefaultShortcut('kanban.renameCard', 'darwin')).toBe('ctrl_shift_r')

    expect(getDefaultShortcut('explorer.delete', 'linux')).toBe('delete')
    expect(getDefaultShortcut('explorer.delete', 'darwin')).toBe('ctrl_backspace')

    expect(getDefaultShortcut('panel.previousTab', 'linux')).toBe('ctrl_shift_[')
    expect(getDefaultShortcut('panel.nextTab', 'linux')).toBe('ctrl_shift_]')
    expect(getDefaultShortcut('panel.previousGroup', 'linux')).toBe('ctrl_alt_[')
    expect(getDefaultShortcut('panel.nextGroup', 'linux')).toBe('ctrl_alt_]')
  })

  it('has zero same-scope default collisions on Linux/Windows and on macOS', () => {
    for (const platform of ['linux', 'darwin'] as const) {
      const seen = new Map<string, ShortcutAction[]>()
      for (const action of ALL_ACTIONS) {
        const binding = normalizeShortcut(getDefaultShortcut(action, platform))
        if (!binding) continue
        const bucketKey = `${getShortcutScope(action)}::${binding}`
        const bucket = seen.get(bucketKey) ?? []
        bucket.push(action)
        seen.set(bucketKey, bucket)
      }
      const collisions = [...seen.entries()].filter(([, list]) => list.length > 1)
      expect(collisions, `Default shortcut collisions on ${platform}`).toEqual([])
    }
  })

  it('avoids macOS system shortcuts and PageUp/PageDown/Home/End/Insert defaults', () => {
    const macForbidden = new Set(['ctrl_`', 'ctrl_alt_d', 'ctrl_alt_h'])
    const compactUnfriendly = new Set(['pageup', 'pagedown', 'home', 'end', 'insert'])
    const macMagicUnfriendly = new Set([
      ...compactUnfriendly,
      'delete',
      'f2',
      'f3',
      'f4',
      'f5',
      'f6',
      'f7',
      'f8',
      'f9',
      'f10',
      'f11',
      'f12'
    ])

    for (const action of ALL_ACTIONS) {
      for (const platform of ['linux', 'darwin'] as const) {
        const binding = normalizeShortcut(getDefaultShortcut(action, platform))
        if (!binding) continue
        if (platform === 'darwin') {
          expect(macForbidden.has(binding), `${action} collides with macOS system shortcut`).toBe(
            false
          )
        }
        for (const segment of binding.split(' ')) {
          const parsed = parseShortcutSegment(segment)
          expect(parsed, `Invalid default binding for ${action}: ${binding}`).not.toBeNull()
          const forbiddenKeys = platform === 'darwin' ? macMagicUnfriendly : compactUnfriendly
          expect(
            forbiddenKeys.has(parsed!.key),
            `${action} on ${platform} relies on ${parsed!.key}`
          ).toBe(false)
        }
      }
    }
  })
})

describe('shortcut grammar, formatting, and Electron accelerators', () => {
  it('parses raw_ctrl, primary ctrl, legacy meta, and underscore keys cleanly', () => {
    const rawCtrl = parseShortcutSegment('raw_ctrl_`')
    expect(rawCtrl?.key).toBe('`')
    expect([...(rawCtrl?.mods ?? [])]).toEqual(['raw_ctrl'])

    const underscoreKey = parseShortcutSegment('ctrl__')
    expect(underscoreKey?.key).toBe('_')
    expect([...(underscoreKey?.mods ?? [])]).toEqual(['ctrl'])

    expect(normalizeShortcut('shift_alt_ctrl_m')).toBe('ctrl_alt_shift_m')
    expect(normalizeShortcut('meta_k')).toBe('ctrl_k')
    expect(normalizeShortcut('shift_ctrl_k alt_ctrl_p')).toBe('ctrl_shift_k ctrl_alt_p')
  })

  it('renders platform-appropriate keycaps and strings', () => {
    expect(formatShortcutKeycaps('raw_ctrl_`', 'darwin')).toEqual([['⌃', '`']])
    expect(formatShortcutKeycaps('raw_ctrl_`', 'linux')).toEqual([['Ctrl', '`']])
    expect(formatShortcut('ctrl_shift_p', 'darwin')).toBe('⌘⇧P')
    expect(formatShortcut('ctrl_shift_p', 'linux')).toBe('Ctrl+Shift+P')
    expect(formatShortcut('ctrl_alt_shift_m', 'darwin')).toBe('⌘⌥⇧M')
    expect(formatShortcut('ctrl_backspace', 'darwin')).toBe('⌘⌫')
    expect(formatShortcut('ctrl_k ctrl_p', 'darwin')).toBe('⌘K ⌘P')
    expect(formatShortcut('ctrl_k ctrl_p', 'win32')).toBe('Ctrl+K Ctrl+P')
  })

  it('converts single-stroke bindings to Electron accelerators and skips chords', () => {
    expect(shortcutToAccelerator('raw_ctrl_`')).toBe('Control+`')
    expect(shortcutToAccelerator('ctrl_shift_[')).toBe('CommandOrControl+Shift+[')
    expect(shortcutToAccelerator('ctrl_alt_arrowup')).toBe('CommandOrControl+Alt+Up')
    expect(shortcutToAccelerator('ctrl_k ctrl_p')).toBeUndefined()
    expect(shortcutToAccelerator('')).toBeUndefined()
  })
})

describe('shortcut dispatch exhaustiveness (CI guard)', () => {
  const dispatcherSources = [
    join(RENDERER_SRC, 'composables/useAppShortcuts.ts'),
    join(RENDERER_SRC, 'composables/useCommandPaletteShortcuts.ts'),
    join(RENDERER_SRC, 'components/TopMenu.vue')
  ]
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n')

  const componentCorpus = [
    ...collectSourceFiles(join(RENDERER_SRC, 'components')),
    join(RENDERER_SRC, 'codemirror/commandRegistry.ts')
  ]
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n')

  const commandRegistrarCorpus = collectSourceFiles(join(RENDERER_SRC, 'composables/commands'))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n')

  const seedIds = new Set(COMMAND_SEED.map((c) => c.id))

  it('ensures every ShortcutAction resolves to a direct dispatcher, panel handler, or registered palette command', () => {
    const unwired: string[] = []

    for (const action of ALL_ACTIONS) {
      const quoted = `'${action}'`
      const scope = getShortcutScope(action)

      // 1. Panel-scoped actions must be referenced in a component (e.g. FileTreeRoot, Kanban, Prose, Wiki, Chat)
      //    or a dedicated scoped dispatcher (editor.* in useAppShortcuts).
      if (scope !== 'global') {
        const wiredInPanel = componentCorpus.includes(quoted) || dispatcherSources.includes(quoted)
        if (!wiredInPanel) unwired.push(`${action} (scoped:${scope} has no panel dispatcher)`)
        continue
      }

      // 2. Global actions with a direct dispatcher in useAppShortcuts / useCommandPaletteShortcuts / TopMenu.
      if (dispatcherSources.includes(quoted)) continue

      // 3. Otherwise must resolve through SHORTCUT_COMMAND_MAP to a seeded & registered palette command
      //    (dispatched by the command-registry fallback in useAppShortcuts).
      const commandId = SHORTCUT_COMMAND_MAP[action]
      if (!commandId) {
        unwired.push(`${action} (no dispatcher and no SHORTCUT_COMMAND_MAP entry)`)
        continue
      }
      if (!seedIds.has(commandId)) {
        unwired.push(`${action} -> ${commandId} (missing from COMMAND_SEED)`)
        continue
      }
      const registered =
        commandRegistrarCorpus.includes(`'${commandId}'`) ||
        commandRegistrarCorpus.includes(`"${commandId}"`)
      if (!registered) {
        unwired.push(`${action} -> ${commandId} (never registered with registerAction)`)
      }
    }

    expect(unwired, 'Unwired ShortcutAction(s) found').toEqual([])
  })

  it('keeps SHORTCUT_SCOPES aligned with actual scoped actions', () => {
    for (const action of Object.keys(SHORTCUT_SCOPES) as ShortcutAction[]) {
      expect(action in SHORTCUT_DEFAULTS).toBe(true)
    }
  })
})
