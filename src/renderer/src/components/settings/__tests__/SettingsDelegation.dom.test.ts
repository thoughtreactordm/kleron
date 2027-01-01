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
      agentGetConfig: vi.fn(async () => ({ agents: [] }))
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

describe('SettingsDelegation — delegate results table', () => {
  let wrapper: VueWrapper

  afterEach(() => {
    wrapper?.unmount()
  })

  it('offers the steering mode only while delegates and steering are on', async () => {
    stubWindowApi({
      wikiGetIndex: vi.fn(async () => []),
      agentGetConfig: vi.fn(async () => ({ agents: [] }))
    })
    ;({ wrapper } = mountInApp(SettingsDelegation))
    const settings = useSettingsStore()
    settings.set('agents.delegator.enabled', true)
    await settle(5)
    const picker = (): VueWrapper =>
      wrapper
        .findAllComponents({ name: 'SettingControl' })
        .find((c) => c.props('settingKey') === 'agents.delegator.steering.mode') as VueWrapper

    expect(picker().props()).toMatchObject({ disabled: false })
    picker().findComponent({ name: 'Select' }).vm.$emit('update:modelValue', 'warn')
    await settle()
    expect(settings.get('agents.delegator.steering.mode')).toBe('warn')

    settings.set('agents.delegator.steering.enabled', false)
    await settle()
    expect(picker().props()).toMatchObject({ disabled: true })
  })

  function stubResults(summary: unknown): void {
    stubWindowApi({
      wikiGetIndex: vi.fn(async () => []),
      agentGetConfig: vi.fn(async () => ({ agents: [] })),
      delegateResultsSummary:
        typeof summary === 'function'
          ? (summary as ReturnType<typeof vi.fn>)
          : vi.fn(async () => summary)
    })
  }

  it('shows the percentage only at five or more checked jobs', async () => {
    stubResults([
      {
        model: 'ollama:m1',
        jobKind: 'patch',
        jobs: 8,
        finishedCleanly: 7,
        checksPassed: 4,
        checksRun: 5,
        medianDurationMs: 2000,
        medianCalls: 3
      },
      {
        model: 'ollama:m2',
        jobKind: 'digest',
        jobs: 3,
        finishedCleanly: 3,
        checksPassed: 2,
        checksRun: 4,
        medianDurationMs: 500,
        medianCalls: null
      }
    ])
    ;({ wrapper } = mountInApp(SettingsDelegation))
    await settle(5)

    const text = wrapper.text()
    expect(text).toContain('Delegate results')
    expect(text).toContain('4/5 (80%)')
    expect(text).toContain('2/4')
    expect(text).not.toContain('2/4 (')
    expect(text).toContain('2s')
    expect(text).toContain('500ms')
  })

  it('says when no checks are configured instead of showing a rate', async () => {
    const row = {
      model: 'ollama:m1',
      jobs: 6,
      finishedCleanly: 6,
      checksPassed: 0,
      checksRun: 0,
      medianDurationMs: 2000,
      medianCalls: 3
    }
    stubResults([
      { ...row, jobKind: 'patch' },
      { ...row, jobKind: 'digest' }
    ])
    ;({ wrapper } = mountInApp(SettingsDelegation))
    await settle(5)
    const cells = wrapper.findAll('tbody tr').map((tr) => tr.findAll('td')[4].text())
    expect(cells).toEqual(['No checks configured', '—'])
    expect(wrapper.text()).not.toContain('0%')
  })

  it('shows the empty state when there are no jobs', async () => {
    stubResults([])
    ;({ wrapper } = mountInApp(SettingsDelegation))
    await settle(5)
    expect(wrapper.text()).toContain('No delegate jobs recorded in the last 30 days.')
  })

  it('shows an error with Retry and recovers on retry', async () => {
    const summary = vi
      .fn()
      .mockRejectedValueOnce(new Error('db locked'))
      .mockResolvedValue([
        {
          model: 'ollama:m1',
          jobKind: 'patch',
          jobs: 1,
          finishedCleanly: 1,
          checksPassed: 0,
          checksRun: 0,
          medianDurationMs: 100,
          medianCalls: 1
        }
      ])
    stubResults(summary)
    ;({ wrapper } = mountInApp(SettingsDelegation))
    await settle(5)
    expect(wrapper.text()).toContain("Couldn't load delegate results: db locked")

    const retry = wrapper.findAll('button').find((b) => b.text().includes('Retry'))
    expect(retry).toBeDefined()
    await retry!.trigger('click')
    await settle(5)
    expect(wrapper.text()).toContain('ollama:m1')
    expect(summary).toHaveBeenCalledTimes(2)
  })
})
