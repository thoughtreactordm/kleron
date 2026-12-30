import { expect, it } from 'vitest'
import { kanbanPriorityIcon } from '@renderer/utils/kanbanMeta'
import { priorityItems } from '../useKanbanCardFields'

it('gives each priority the same icon in pickers as on cards', () => {
  for (const { value, icon } of priorityItems) {
    // Cards show nothing for `none`; a picker row still needs a glyph.
    expect(icon).toBe(value === 'none' ? 'i-tabler-minus' : kanbanPriorityIcon(value))
  }
})
