import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '' } }))

const state = vi.hoisted(() => ({
  shortcuts: {} as Record<string, string>
}))

vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'shortcuts' ? state.shortcuts : undefined)
  }
}))

import {
  CHECK_BLOCKING,
  CHECK_PARSERS,
  CHECK_STAGES,
  REPORT_DIR_TOKEN,
  parseChecksFile
} from '../../../shared/checks'
import { PANEL_METADATA } from '../../../shared/panels'
import { SETTINGS_SECTIONS } from '../../../shared/settings'
import { KLERON_TOOLS, type KleronToolContext } from '../index'
import { HELP_TOPIC_IDS, kleronHelp } from '../help'

const ctx: KleronToolContext = {
  conversationId: 'conv-help',
  brand: 'claude',
  emit: () => {},
  requestDecision: async () => ({ requestId: 'req-1', behavior: 'allow' })
}

beforeEach(() => {
  state.shortcuts = {}
})

describe('kleron_help (WS64-4 / Q10)', () => {
  it('is registered in KLERON_TOOLS', () => {
    expect(KLERON_TOOLS.map((t) => t.name)).toContain('kleron_help')
  })

  it('returns the topic index when called with no arguments', async () => {
    const res = await kleronHelp.handler({}, ctx)
    expect(res.isError).toBe(false)
    const data = JSON.parse(res.content)
    expect(data.topics.map((t: { id: string }) => t.id)).toEqual([...HELP_TOPIC_IDS])
    expect(data.hint).toContain('kleron_get_settings')
  })

  it('derives all user-facing panels from PANEL_METADATA', async () => {
    const res = await kleronHelp.handler({ topic: 'panels' }, ctx)
    expect(res.isError).toBe(false)
    const data = JSON.parse(res.content)
    expect(data.topic).toBe('panels')
    for (const panel of Object.values(PANEL_METADATA)) {
      if (panel.internal) continue
      expect(data.content, `missing panel ${panel.id}`).toContain(`\`${panel.id}\``)
    }
    expect(data.content).toContain('Orchestration')
    expect(data.content).toContain('workspace.chatToEditKeepChat')
  })

  it('resolves aliases and documents Experience Modes dynamically', async () => {
    const res = await kleronHelp.handler({ topic: 'experience-modes' }, ctx)
    expect(res.isError).toBe(false)
    const data = JSON.parse(res.content)
    expect(data.topic).toBe('modes')
    expect(data.content).toContain('Lite (`lite`)')
    expect(data.content).toContain('Nimble (`nimble`)')
    expect(data.content).toContain('Advanced (`advanced`)')
  })

  it('derives keyboard shortcuts with user overrides and documents middle-click ergonomics', async () => {
    state.shortcuts = { 'terminal.toggle': 'ctrl_alt_t' }

    const res = await kleronHelp.handler({ topic: 'keybindings' }, ctx)
    expect(res.isError).toBe(false)
    const data = JSON.parse(res.content)
    expect(data.topic).toBe('shortcuts')
    expect(data.content).toContain('Middle-click')
    expect(data.content).toContain('Shift+middle-click')
    expect(data.content).toContain('terminal.toggle')
    expect(data.content).toContain('commandPalette.toggle')

    // Searching within shortcuts surfaces even unbound actions (e.g. git.*)
    const filtered = await kleronHelp.handler({ topic: 'shortcuts', query: 'kanban.newCard' }, ctx)
    const filteredData = JSON.parse(filtered.content)
    expect(filteredData.content).toContain('kanban.newCard')
  })

  it('derives all Settings tabs from SETTINGS_SECTIONS', async () => {
    const res = await kleronHelp.handler({ topic: 'settings' }, ctx)
    expect(res.isError).toBe(false)
    const data = JSON.parse(res.content)
    for (const section of SETTINGS_SECTIONS) {
      expect(data.content, `missing section ${section.id}`).toContain(`group: "${section.id}"`)
    }
  })

  it('searches across topics, panels, and shortcuts via query', async () => {
    const res = await kleronHelp.handler({ query: 'shift+middle-click' }, ctx)
    expect(res.isError).toBe(false)
    const data = JSON.parse(res.content)
    expect(data.sections.some((s: { topic: string }) => s.topic === 'shortcuts')).toBe(true)

    const panelQuery = await kleronHelp.handler({ query: 'terminal' }, ctx)
    const panelData = JSON.parse(panelQuery.content)
    expect(panelData.matchedPanels.some((p: { id: string }) => p.id === 'terminal')).toBe(true)
    expect(
      panelData.matchedShortcuts.some((s: { action: string }) => s.action === 'terminal.toggle')
    ).toBe(true)
  })

  it('documents the .kleron/checks.json schema with valid examples under the checks topic', async () => {
    const res = await kleronHelp.handler({ topic: 'checks.json' }, ctx)
    expect(res.isError).toBe(false)
    const data = JSON.parse(res.content)
    expect(data.topic).toBe('checks')
    for (const parser of CHECK_PARSERS) {
      expect(data.content, `missing parser ${parser}`).toContain(`"${parser}"`)
    }
    for (const stage of CHECK_STAGES) {
      expect(data.content, `missing stage ${stage}`).toContain(`"${stage}"`)
    }
    for (const blocking of CHECK_BLOCKING) {
      expect(data.content, `missing blocking ${blocking}`).toContain(`"${blocking}"`)
    }
    expect(data.content).toContain(REPORT_DIR_TOKEN)
    expect(data.content).toContain('timeoutSec')
    expect(data.content).toContain('(?<message>...)')

    // Every JSON example in the help output must pass the real checks.json validator.
    const jsonBlocks = [...(data.content as string).matchAll(/```json\n([\s\S]*?)```/g)]
    expect(jsonBlocks.length).toBeGreaterThanOrEqual(2)
    for (const match of jsonBlocks) {
      const parsed = parseChecksFile(match[1])
      expect(parsed.ok, parsed.ok ? '' : parsed.error).toBe(true)
    }

    // Searching by schema keywords surfaces the checks topic directly.
    const searchRes = await kleronHelp.handler({ query: 'checks.json schema' }, ctx)
    const searchData = JSON.parse(searchRes.content)
    expect(searchData.sections.some((s: { topic: string }) => s.topic === 'checks')).toBe(true)
  })

  it('returns an error with availableTopics for an unmatchable topic', async () => {
    const res = await kleronHelp.handler({ topic: 'zzzz-unknown-topic-xyz' }, ctx)
    expect(res.isError).toBe(true)
    const data = JSON.parse(res.content)
    expect(data.availableTopics.length).toBe(HELP_TOPIC_IDS.length)
  })
})
