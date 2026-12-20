import { describe, expect, it } from 'vitest'
import { toolCardId, toolCategory, toolHue, toolIcon } from '../toolPartUi'

describe('toolCategory', () => {
  it.each([
    ['Read', 'read'],
    ['view_file', 'read'],
    ['Edit', 'write'],
    ['file_change', 'write'],
    ['Bash', 'exec'],
    ['run_command', 'exec'],
    ['Grep', 'search'],
    ['list_dir', 'search'],
    ['WebFetch', 'web'],
    ['web_search', 'web'],
    ['TodoWrite', 'plan'],
    ['Agent', 'agent'],
    ['invoke_subagent', 'agent'],
    ['mcp__kleron__kleron_kanban_move_card', 'plan'],
    ['kleron_kanban_create_card', 'plan'],
    ['mcp__kleron__kleron_wiki_search', 'search'],
    ['mcp__kleron__kleron_chat_peek', 'read'],
    ['mcp__kleron__kleron_preview_screenshot', 'web'],
    ['mcp__kleron__kleron_delegate', 'agent'],
    ['kleron_delegate_await', 'agent'],
    ['mcp__github__create_issue', 'other']
  ])('%s → %s', (name, category) => {
    expect(toolCategory(name)).toBe(category)
  })
})

describe('toolHue', () => {
  it('resolves to the theme var for the category palette', () => {
    expect(toolHue('Read')).toBe('var(--ui-sky)')
  })

  it('falls back to muted text for uncategorized tools', () => {
    expect(toolHue('mystery_tool')).toBe('var(--ui-text-muted)')
  })
})

describe('Kleron tool names without MCP namespacing', () => {
  it('get the same icon and card link as namespaced ones', () => {
    expect(toolIcon('kleron_kanban_move_card')).toBe(
      toolIcon('mcp__kleron__kleron_kanban_move_card')
    )
    expect(toolIcon('kleron_chat_peek')).toBe('i-tabler-eye')
    expect(toolCardId('kleron_kanban_move_card', { taskId: 'abc' })).toBe('abc')
  })
})
