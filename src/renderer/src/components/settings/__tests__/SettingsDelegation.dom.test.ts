import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import SettingsDelegation from '@renderer/components/settings/SettingsDelegation.vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

describe('SettingsDelegation — playbook wiki article picker', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi({
      wikiGetIndex: vi.fn(async () => [
        { name: 'delegation-playbook', title: 'Delegation Playbook', kind: 'wiki' },
        { name: 'notes/architecture', title: 'Architecture Notes', kind: 'wiki' },
        { name: '01ABC-some-card', title: 'Kanban Card', kind: 'card' }
      ]),
      agentGetConfig: vi.fn(async () => ({ agents: [] })),
      kiroListModels: vi.fn(async () => ({
        catalog: {
          models: [{ id: 'claude-haiku-4.5', name: 'Claude Haiku 4.5', effortLevels: [] }],
          modes: [],
          image: false
        },
        health: { state: 'ok' }
      }))
    })
  })

  afterEach(() => {
    wrapper?.unmount()
  })

  it('offers every brand that can run as a delegate, under its delegate id', async () => {
    wrapper = mountInApp(SettingsDelegation).wrapper
    await settle(5)

    const items = wrapper.findComponent({ name: 'SelectMenu' }).props('items') as Array<{
      type?: string
      label: string
      value?: string
    }>
    expect(items.map((i) => i.value)).toEqual(
      expect.arrayContaining(['claude:haiku', 'codex:gpt-5.4', 'cursor:composer-2.5'])
    )
    expect(items.some((i) => i.type === 'label' && i.label === 'OpenAI')).toBe(true)
  })

  it("lists the Kiro account's models without a chat picker having loaded them", async () => {
    wrapper = mountInApp(SettingsDelegation).wrapper
    await settle(5)
    const items = wrapper.findComponent({ name: 'SelectMenu' }).props('items') as Array<{
      value?: string
    }>
    expect(items.map((i) => i.value)).toContain('kiro:claude-haiku-4.5')
  })

  it('lists project wiki articles (excluding cards), selects/clears, and normalizes custom entries', async () => {
    const mounted = mountInApp(SettingsDelegation)
    wrapper = mounted.wrapper
    const settings = useSettingsStore()
    settings.set('agents.delegator.enabled', true)
    settings.set('agents.delegator.playbookWikiDoc', '')
    await settle(5)

    // Second SelectMenu is the Delegation Playbook Wiki Doc picker (first is Default Delegate Model).
    const menus = wrapper.findAllComponents({ name: 'SelectMenu' })
    expect(menus.length).toBeGreaterThanOrEqual(2)
    const playbookMenu = menus[1]

    const items = playbookMenu.props('items') as Array<{
      type?: string
      label: string
      description?: string
      value?: string
    }>
    expect(
      items.some((i) => i.value === 'delegation-playbook' && i.label === 'Delegation Playbook')
    ).toBe(true)
    expect(
      items.some((i) => i.value === 'notes/architecture' && i.label === 'Architecture Notes')
    ).toBe(true)
    expect(items.some((i) => i.value === '01ABC-some-card')).toBe(false)

    // Selecting a wiki article writes its slug to settings.
    playbookMenu.vm.$emit('update:modelValue', 'delegation-playbook')
    await settle()
    expect(settings.get('agents.delegator.playbookWikiDoc')).toBe('delegation-playbook')

    // Selecting None clears the setting back to ''.
    playbookMenu.vm.$emit('update:modelValue', '__none__')
    await settle()
    expect(settings.get('agents.delegator.playbookWikiDoc')).toBe('')

    // Creating a custom entry normalizes `.md` and leading slashes, and shows a fallback item.
    playbookMenu.vm.$emit('create', ' /custom/team-guide.md ')
    await settle()
    expect(settings.get('agents.delegator.playbookWikiDoc')).toBe('custom/team-guide')

    const updatedItems = playbookMenu.props('items') as Array<{
      label: string
      description?: string
      value?: string
    }>
    expect(
      updatedItems.some(
        (i) => i.value === 'custom/team-guide' && i.description === 'Not in this project’s wiki'
      )
    ).toBe(true)
  })
})
