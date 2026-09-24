import { describe, expect, it } from 'vitest'
import { ADAPTERS } from '../../../../../shared/adapters'
import { exposesKleronTaskTools } from '../taskToolPolicy'

describe('exposesKleronTaskTools', () => {
  it('hides kleron_task_* from brands with their own task list', () => {
    expect(exposesKleronTaskTools(ADAPTERS.claude.capabilities)).toBe(false)
    // Codex: native todo_list items already become TaskCreate/TaskUpdate.
    expect(exposesKleronTaskTools(ADAPTERS.openai.capabilities)).toBe(false)
  })

  it('exposes them to brands whose checklist comes through MCP', () => {
    expect(exposesKleronTaskTools(ADAPTERS.cursor.capabilities)).toBe(true)
    // http-agentic brands resolve taskSource none → mcp at session start.
    expect(exposesKleronTaskTools({ ...ADAPTERS.ollama.capabilities, taskSource: 'mcp' })).toBe(
      true
    )
  })

  it('never offers two task systems to any brand', () => {
    for (const adapter of Object.values(ADAPTERS)) {
      const caps = adapter.capabilities
      const ownList = caps.taskSource === 'todo-list' || caps.taskSource === 'native-task-tools'
      if (ownList) expect(exposesKleronTaskTools(caps), adapter.brand).toBe(false)
    }
  })
})
