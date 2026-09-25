// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('fs', () => ({
  promises: { readFile: vi.fn() }
}))

import { promises as fs } from 'fs'
import {
  buildAppendPromptSectionsConfig,
  buildAntigravitySystemPrompt,
  loadProjectRules,
  type AntigravitySystemPromptOptions
} from '../cascadeSystemPrompt'

describe('buildAppendPromptSectionsConfig', () => {
  // The bare PromptSectionCustomizationConfig, which is what plannerConfig
  // field 41 takes. The CustomAgentSpec wrapper is the shape the server
  // rejects with HTTP 500.
  it('builds the bare appendPromptSections fragment, with no CustomAgentSpec wrapper', () => {
    const config = buildAppendPromptSectionsConfig('Kleron contract text.')

    expect(config).toEqual({
      appendPromptSections: [{ title: 'Kleron', content: 'Kleron contract text.' }]
    })
    expect(config).not.toHaveProperty('promptSectionCustomization')
  })

  it('is a pure function with no file I/O', () => {
    const first = buildAppendPromptSectionsConfig('a')
    const second = buildAppendPromptSectionsConfig('a')

    expect(first).toEqual(second)
  })
})

// ── buildAntigravitySystemPrompt ────────────────────────────────────────────

function baseOptions(
  overrides: Partial<AntigravitySystemPromptOptions> = {}
): AntigravitySystemPromptOptions {
  return {
    projectRules: undefined,
    delegatorEnabled: false,
    delegatorAssertiveness: 'insist',
    mcpServerName: undefined,
    ...overrides
  }
}

describe('buildAntigravitySystemPrompt', () => {
  it('includes working rules when there is no MCP bridge, no project rules, and no delegator steer', () => {
    const prompt = buildAntigravitySystemPrompt(baseOptions())
    expect(prompt).toContain('--- Working Rules ---')
    expect(prompt).not.toContain('kleron_')
  })

  it('with mcpServerName undefined and no projectRules, the output carries the npx and schedule working rules', () => {
    const prompt = buildAntigravitySystemPrompt(
      baseOptions({ mcpServerName: undefined, projectRules: undefined })
    )
    expect(prompt).toContain('`npx`/`npm exec`')
    expect(prompt).toContain('destructive confirmation')
    expect(prompt).toContain('schedule')
  })

  it('never mentions kleron_ tools or the delegate tools without an mcpServerName', () => {
    const prompt = buildAntigravitySystemPrompt(
      baseOptions({ delegatorEnabled: true, delegatorAssertiveness: 'force' })
    )
    expect(prompt).toContain('--- Working Rules ---')
    expect(prompt).not.toContain('kleron_')
  })

  it('mentions the Kleron MCP tools and the bridge server name once attached', () => {
    const prompt = buildAntigravitySystemPrompt(baseOptions({ mcpServerName: 'kleron-abc12345' }))
    expect(prompt).toContain('kleron_ask_user')
    expect(prompt).toContain('kleron_delegate')
    expect(prompt).toContain('kleron_wiki_*')
    expect(prompt).toContain('kleron_kanban_*')
    expect(prompt).toContain('kleron-abc12345')
  })

  it('warns against tool substitution when an MCP bridge is attached', () => {
    const prompt = buildAntigravitySystemPrompt(baseOptions({ mcpServerName: 'kleron-abc12345' }))
    expect(prompt).toContain('Never substitute a different tool')
    expect(prompt).toContain('invoke_subagent')
  })

  it('omits tool substitution warning when mcpServerName is undefined', () => {
    const prompt = buildAntigravitySystemPrompt(baseOptions({ mcpServerName: undefined }))
    expect(prompt).not.toContain('Never substitute a different tool')
  })

  it('omits the delegator steer when the delegator is disabled, even with an MCP bridge', () => {
    const prompt = buildAntigravitySystemPrompt(
      baseOptions({ mcpServerName: 'kleron-abc12345', delegatorEnabled: false })
    )
    expect(prompt).not.toContain('kleron_delegate_await')
  })

  it('omits the delegator steer at the suggest level', () => {
    const prompt = buildAntigravitySystemPrompt(
      baseOptions({
        mcpServerName: 'kleron-abc12345',
        delegatorEnabled: true,
        delegatorAssertiveness: 'suggest'
      })
    )
    expect(prompt).not.toContain('kleron_delegate_await')
  })

  it.each(['encourage', 'insist', 'force'] as const)(
    'includes delegator guidance for assertiveness level %s once MCP is attached',
    (level) => {
      const prompt = buildAntigravitySystemPrompt(
        baseOptions({
          mcpServerName: 'kleron-abc12345',
          delegatorEnabled: true,
          delegatorAssertiveness: level
        })
      )
      expect(prompt).toContain('kleron_delegate_await')
    }
  )

  it("force guidance never claims the native subagent tool is DISABLED (Antigravity's invoke_subagent stays available)", () => {
    const prompt = buildAntigravitySystemPrompt(
      baseOptions({
        mcpServerName: 'kleron-abc12345',
        delegatorEnabled: true,
        delegatorAssertiveness: 'force'
      })
    )
    expect(prompt).not.toMatch(/DISABLED/)
  })

  it('includes cached project rules regardless of MCP state', () => {
    const withoutMcp = buildAntigravitySystemPrompt(
      baseOptions({ projectRules: '# Rules\nBe nice.' })
    )
    expect(withoutMcp).toContain('--- Project Rules (AGENTS.md) ---')
    expect(withoutMcp).toContain('Be nice.')

    const withMcp = buildAntigravitySystemPrompt(
      baseOptions({ projectRules: '# Rules\nBe nice.', mcpServerName: 'kleron-abc12345' })
    )
    expect(withMcp).toContain('Be nice.')
  })

  it('performs no file I/O — it is handed an already-loaded string', () => {
    buildAntigravitySystemPrompt(baseOptions({ projectRules: 'irrelevant' }))
    expect(fs.readFile).not.toHaveBeenCalled()
  })

  describe('kleronToolNames', () => {
    it('includes advertised tool names and omits fallback wildcard text when attached', () => {
      const prompt = buildAntigravitySystemPrompt(
        baseOptions({
          mcpServerName: 'kleron-abc12345',
          kleronToolNames: ['kleron_chat_search', 'kleron_delegate']
        })
      )
      expect(prompt).toContain('`kleron_chat_search`')
      expect(prompt).toContain('`kleron_delegate`')
      expect(prompt).not.toContain('kleron_wiki_*')
    })

    it('omits advertised tool names when mcpServerName is undefined', () => {
      const prompt = buildAntigravitySystemPrompt(
        baseOptions({
          mcpServerName: undefined,
          kleronToolNames: ['kleron_chat_search', 'kleron_delegate']
        })
      )
      expect(prompt).toContain('--- Working Rules ---')
      expect(prompt).not.toContain('kleron_')
      expect(prompt).not.toContain('kleron_chat_search')
    })
  })
})

// ── loadProjectRules ─────────────────────────────────────────────────────────

describe('loadProjectRules', () => {
  afterEach(() => vi.clearAllMocks())

  it('reads AGENTS.md from the given cwd via fs/promises (no sync fs calls)', async () => {
    vi.mocked(fs.readFile).mockResolvedValue('# Kleron rules')

    const result = await loadProjectRules('/proj')

    expect(result).toBe('# Kleron rules')
    expect(fs.readFile).toHaveBeenCalledWith(expect.stringContaining('AGENTS.md'), 'utf8')
  })

  it('resolves to undefined when the file is missing', async () => {
    vi.mocked(fs.readFile).mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))

    await expect(loadProjectRules('/proj')).resolves.toBeUndefined()
  })

  it('resolves to undefined (never rejects) on any other read error', async () => {
    vi.mocked(fs.readFile).mockRejectedValue(new Error('EACCES'))

    await expect(loadProjectRules('/proj')).resolves.toBeUndefined()
  })
})
