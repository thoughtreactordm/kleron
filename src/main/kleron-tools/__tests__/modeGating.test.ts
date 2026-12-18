import { describe, expect, it, vi } from 'vitest'

// gate.ts / modeSteer.ts reach SettingsService, which imports electron's app.
vi.mock('electron', () => ({ app: { getPath: () => '' } }))

import { resolveDefault, type ExperienceMode, type SettingsSchema } from '../../../shared/settings'
import {
  exposesKleronTool,
  gateAlways,
  gatePreviewPanel,
  gatePreviewControl,
  gatePreviewEvaluate,
  gatePreviewInput,
  preModeSettingsError,
  PRE_MODE_TOOL_NAMES,
  type KleronToolGateInput
} from '../gate'
import { experienceModeSteer, worktreeIsolationSteer } from '../modeSteer'

// ---------------------------------------------------------------------------
// WS24-4: before a mode is picked agents only see the pre-mode whitelist; after
// it, the preview tools follow their panel flag, and the steer names the
// mode and what it switched off.
// ---------------------------------------------------------------------------

function gateInput(overrides: Partial<KleronToolGateInput> = {}): KleronToolGateInput {
  return {
    modeSelected: true,
    nativeInteractionTools: false,
    transport: 'stream-session',
    planFlow: 'emulated',
    taskSource: 'mcp',
    planFlowEnabled: true,
    kanbanEnabled: true,
    workstreamsEnabled: false,
    wikiEnabled: true,
    delegatorEnabled: false,
    routerEnabled: false,
    routePreviewToolEnabled: false,
    artifactsEnabled: true,
    previewEnabled: true,
    previewControlEnabled: true,
    previewAllowEvaluate: true,
    previewAllowInput: true,
    ...overrides
  }
}

type Gate = (g: KleronToolGateInput) => boolean
const tool = (name: string, gate: Gate = gateAlways): { name: string; gate: Gate } => ({
  name,
  gate
})

describe('exposesKleronTool', () => {
  it('exposes only the pre-mode settings, help, and workspace tools before a mode is picked', () => {
    const g = gateInput({ modeSelected: false })
    expect(exposesKleronTool(tool('kleron_get_settings'), g)).toBe(true)
    expect(exposesKleronTool(tool('kleron_change_settings'), g)).toBe(true)
    expect(exposesKleronTool(tool('kleron_help'), g)).toBe(true)
    expect(exposesKleronTool(tool('kleron_workspace_info'), g)).toBe(true)
    for (const name of ['kleron_open_project', 'kleron_kanban_get_board', 'kleron_wiki_read']) {
      expect(exposesKleronTool(tool(name), g), name).toBe(false)
    }
    expect([...PRE_MODE_TOOL_NAMES].sort()).toEqual([
      'kleron_change_settings',
      'kleron_get_settings',
      'kleron_help',
      'kleron_workspace_info'
    ])
  })

  it("defers to the tool's own gate once a mode is picked", () => {
    const g = gateInput({ previewEnabled: false })
    expect(exposesKleronTool(tool('kleron_open_project'), g)).toBe(true)
    expect(exposesKleronTool(tool('kleron_preview_navigate', gatePreviewControl), g)).toBe(false)
  })
})

describe('preview gates', () => {
  it('closes every preview tool when the Preview panel is off', () => {
    const g = gateInput({ previewEnabled: false })
    for (const gate of [
      gatePreviewPanel,
      gatePreviewControl,
      gatePreviewEvaluate,
      gatePreviewInput
    ]) {
      expect(gate(g)).toBe(false)
    }
  })

  it('keeps status/start/stop but drops control when only agent control is off', () => {
    const g = gateInput({ previewControlEnabled: false })
    expect(gatePreviewPanel(g)).toBe(true)
    expect(gatePreviewControl(g)).toBe(false)
    expect(gatePreviewEvaluate(g)).toBe(false)
    expect(gatePreviewInput(g)).toBe(false)
  })
})

describe('preModeSettingsError', () => {
  it('accepts experience.mode alone while unset', () => {
    expect(preModeSettingsError(['experience.mode'], false)).toBeNull()
  })

  it('refuses any other key while unset, naming it', () => {
    const error = preModeSettingsError(['experience.mode', 'theme.name'], false)
    expect(error).toMatch(/^Pick an experience mode first/)
    expect(error).toContain('theme.name')
    expect(error).not.toContain('refused: experience.mode')
  })

  it('accepts anything once a mode is picked', () => {
    expect(preModeSettingsError(['theme.name', 'editor.fontSize'], true)).toBeNull()
  })
})

describe('experienceModeSteer', () => {
  const defaultsFor =
    (mode: ExperienceMode) =>
    (key: keyof SettingsSchema): unknown =>
      resolveDefault(key, mode)

  it('describes the modes and how to apply one while unset', () => {
    expect(experienceModeSteer('unset', defaultsFor('advanced'))).toMatchSnapshot()
  })

  it.each(['lite', 'nimble', 'advanced'] as const)('names what %s mode switches off', (mode) => {
    expect(experienceModeSteer(mode, defaultsFor(mode))).toMatchSnapshot()
  })

  it('lists a feature the user switched off even in Advanced', () => {
    const get = (key: keyof SettingsSchema): unknown =>
      key === 'kanban.enabled' ? false : resolveDefault(key, 'advanced')
    expect(experienceModeSteer('advanced', get)).toContain('Kanban Board')
  })

  it('leaves out features that are off by default in every mode', () => {
    expect(experienceModeSteer('lite', defaultsFor('lite'))).not.toContain('Delegator')
  })
})

describe('worktreeIsolationSteer (WS24-13)', () => {
  it('tells an agent in a Kleron worktree that its changes await Apply', () => {
    expect(worktreeIsolationSteer('/p/.claude/worktrees/wt-1-abc')).toMatch(/isolated git worktree/)
    expect(worktreeIsolationSteer('C:\\p\\.claude\\worktrees\\wt-1-abc')).not.toBeNull()
  })

  it('stays out of sessions running in the checkout itself', () => {
    expect(worktreeIsolationSteer('/p')).toBeNull()
    expect(worktreeIsolationSteer('')).toBeNull()
    expect(worktreeIsolationSteer(undefined)).toBeNull()
  })
})
