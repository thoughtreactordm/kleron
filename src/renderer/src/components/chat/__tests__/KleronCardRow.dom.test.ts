// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import { useKanbanStore } from '@renderer/stores/kanban'
import type { KanbanBoardSnapshot } from '@shared/kanban'
import ChatToolCard from '../ChatToolCard.vue'

const mountCard = (
  summary: string,
  tool: string,
  extra: Record<string, unknown> = {}
): VueWrapper =>
  mountInApp(ChatToolCard, {
    props: {
      toolUse: {
        type: 'tool-use',
        callId: 'c1',
        toolName: `mcp__kleron__kleron_kanban_${tool}`,
        summary,
        toolInput: {}
      },
      result: {
        type: 'tool-result',
        callId: 'c1',
        content: JSON.stringify({
          taskId: '01ABC',
          title: 'Ship it',
          status: 'done',
          priority: 'urgent',
          ...extra
        })
      }
    }
  }).wrapper

describe('A card tool row', () => {
  beforeEach(() => {
    stubWindowApi({ trackerListSnapshots: async () => [] })
  })
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('shows a move on one line, then swaps the columns for Open card when opened', async () => {
    const wrapper = mountCard('Move card \u2192 done', 'move_card', {
      previousStatus: 'in-progress'
    })
    const header = wrapper.find('.chat-card-header')
    const columns = /in.progress.*done/i

    expect(header.text()).toContain('Ship it')
    expect(header.text()).toMatch(columns)
    expect(wrapper.text()).not.toContain('Open card')
    expect(wrapper.find('dl').exists()).toBe(false)
    // Only the chevron: any other button would catch clicks meant to open the row.
    expect(header.findAll('button')).toHaveLength(1)

    await header.trigger('click')
    expect(header.text()).toContain('Ship it')
    expect(header.text()).not.toMatch(columns)
    expect(header.text()).toContain('Open card')
    expect(wrapper.find('dl').text()).toMatch(/Status.*in.progress.*done.*Priority.*urgent/i)
    expect(wrapper.text().match(/Ship it/g)).toHaveLength(1)

    await header.trigger('click')
    expect(header.text()).toMatch(columns)
    expect(wrapper.text()).not.toContain('Open card')
    wrapper.unmount()
  })

  it('names the action when the card was not moved, and links a card it created', async () => {
    const wrapper = mountCard('Create card: Ship it', 'create_card')
    const header = wrapper.find('.chat-card-header')
    expect(header.text()).toContain('Create card')
    expect(wrapper.text().match(/Ship it/g)).toHaveLength(1)
    await header.trigger('click')
    expect(header.text()).toContain('Open card')
    wrapper.unmount()
  })

  describe('a call that failed', () => {
    const mountFailed = async (
      toolInput: Record<string, unknown>,
      content: string
    ): Promise<VueWrapper> => {
      const pinia = createPinia()
      setActivePinia(pinia)
      const kanban = useKanbanStore()
      const card = { taskId: '01ABC', title: 'Ship it', status: 'todo', order: 1, created: '' }
      kanban.snapshot = { board: { columns: [] }, cards: [card] } as unknown as KanbanBoardSnapshot
      vi.spyOn(kanban, 'ensureLoaded').mockResolvedValue()
      const { wrapper } = mountInApp(ChatToolCard, {
        pinia,
        props: {
          toolUse: {
            type: 'tool-use',
            callId: 'c1',
            toolName: 'mcp__kleron__kleron_kanban_move_card',
            summary: 'Move card \u2192 done',
            toolInput
          },
          result: { type: 'tool-result', callId: 'c1', content, isError: true }
        }
      })
      await nextTick()
      return wrapper
    }

    it('names the card and the reason before it is opened', async () => {
      const wrapper = await mountFailed({ taskId: '01ABC' }, 'Checks are red.\nSee the log.')
      const header = wrapper.find('.chat-card-header')
      expect(header.text()).toMatch(/Move card . done.*Ship it.*Checks are red\..*Failed/)
      expect(header.text()).not.toMatch(/See the log|Open card/)

      await header.trigger('click')
      expect(header.text()).not.toContain('Checks are red')
      expect(header.text()).toContain('Open card')
      expect(wrapper.text().match(/Checks are red/g)).toHaveLength(1)
      wrapper.unmount()
    })

    it('offers no link to a card that is not on the board', async () => {
      const wrapper = await mountFailed({ taskId: '01GONE' }, 'No card found.')
      const header = wrapper.find('.chat-card-header')
      expect(header.text()).toContain('No card found.')
      await header.trigger('click')
      expect(header.text()).not.toMatch(/Open card|Deleted/)
      wrapper.unmount()
    })
  })
})
