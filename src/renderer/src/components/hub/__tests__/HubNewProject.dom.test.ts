import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { BUILT_IN_BLUEPRINTS, type BlueprintDefinition } from '@shared/blueprints'
import { useHubNewProject } from '@renderer/composables/useHubNewProject'

const mockHubConversationId = ref<string | null>('hub-live-1')

vi.mock('@renderer/stores/chat', () => ({
  useChatStore: () => ({
    get hubConversationId() {
      return mockHubConversationId.value
    }
  })
}))

import HubNewProject from '../HubNewProject.vue'

const CUSTOM_BLUEPRINT: BlueprintDefinition = {
  id: 'custom-synth-rack',
  name: 'DSP Synth Rack',
  tagline: 'Audio plugin workspace with C++ DSP tests and patch notes.',
  category: 'Custom',
  icon: 'i-tabler-wave-sine',
  builtin: false,
  recommendedPreset: 'Agentic',
  recommendedPanels: ['Explorer', 'Editor', 'Terminal', 'Wiki'],
  gitignore: 'build/\n*.vst3\n',
  agentsMd: '# AGENTS.md\n\nDSP audio rules.\n',
  setupPlaybook: 'Confirm target plugin format (CLAP/VST3) and initialize CMake.',
  wikiSeed: [{ slug: 'signal-flow', title: 'Signal Flow', content: '# Signal Flow\n' }],
  kanbanSeed: [
    { title: 'Set up DSP host unit tests', status: 'todo', labels: ['dsp'] },
    { title: 'Wire MIDI note parser', status: 'todo', labels: ['midi'] }
  ],
  sourceSpace: 'oscine'
}

describe('HubNewProject (WS73-12)', () => {
  let wrapper: VueWrapper | null = null
  let projectCreateMock: ReturnType<typeof vi.fn>
  let blueprintListMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    mockHubConversationId.value = 'hub-live-1'
    useHubNewProject().open()
    blueprintListMock = vi.fn(async () => [...BUILT_IN_BLUEPRINTS, CUSTOM_BLUEPRINT])
    projectCreateMock = vi.fn(async (input) => ({
      ok: true,
      created: true,
      opened: true,
      path: input.path ?? `/home/dev/Projects/${input.name}`,
      name: input.name,
      blueprintId: input.blueprintId ?? 'blank',
      recommendedPreset: 'Agentic',
      recommendedPanels: ['Explorer', 'Editor']
    }))
    stubWindowApi({
      blueprintList: blueprintListMock,
      onBlueprintsChanged: vi.fn(() => () => {}),
      projectCreate: projectCreateMock
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    useHubNewProject().close()
    document.body.innerHTML = ''
  })

  it('lists all built-in and custom Blueprints without any manual folder-path input box', async () => {
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()

    expect(blueprintListMock).toHaveBeenCalledTimes(1)
    const items = wrapper.findAll('[data-blueprint-item]')
    expect(items).toHaveLength(BUILT_IN_BLUEPRINTS.length + 1)
    expect(wrapper.find('[data-blueprint-item="custom-synth-rack"]').exists()).toBe(true)
    expect(wrapper.find('[data-blueprint-custom-badge]').text()).toBe('Custom')

    // No manual folder-path text input exists (only the conversational textarea + switch).
    expect(wrapper.findAll('input[type="text"]')).toHaveLength(0)

    // Selecting the custom Blueprint updates the dynamic starter summary from its real seeds.
    await wrapper.find('[data-blueprint-item="custom-synth-rack"]').trigger('click')
    await settle()
    expect(wrapper.find('[data-launch-starter-summary]').text()).toContain(
      '2 starter cards · 1 wiki doc · AGENTS.md · .gitignore'
    )
    expect(wrapper.find('[data-launch-preset]').text()).toContain('Agentic preset')
  })

  it('infers project name, default ~/Projects/<slug> path, and matching Blueprint from description', async () => {
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()

    const textarea = wrapper.find('[data-new-project-input] textarea, textarea')
    await textarea.setValue('Build a smart lamp controller for ESP32')
    await wrapper.find('[data-new-project-send]').trigger('click')
    await settle()

    expect(wrapper.find('[data-launch-project-name]').text()).toBe('Smart Lamp Controller')
    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Projects/smart-lamp-controller')
    expect(wrapper.find('[data-blueprint-item="embedded"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.find('[data-launch-starter-summary]').text()).toContain(
      '3 starter cards · 2 wiki docs · AGENTS.md · .gitignore'
    )
  })

  it('parses a custom folder path stated in chat and passes it to projectCreate', async () => {
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()

    const textarea = wrapper.find('[data-new-project-input] textarea, textarea')
    await textarea.setValue('Build a web app called Folio')
    await wrapper.find('[data-new-project-send]').trigger('click')
    await settle()

    expect(wrapper.find('[data-launch-project-name]').text()).toBe('Folio')
    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Projects/folio')

    await textarea.setValue('Put it in ~/Code/folio-web please')
    await wrapper.find('[data-new-project-send]').trigger('click')
    await settle()

    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Code/folio-web')

    // Live chat switch defaults ON when hubConversationId exists -> button reads "Continue in Folio".
    const launchBtn = wrapper.find('[data-new-project-launch]')
    expect(launchBtn.text()).toContain('Continue in Folio')

    await launchBtn.trigger('click')
    await settle()

    expect(projectCreateMock).toHaveBeenCalledWith({
      name: 'Folio',
      path: '~/Code/folio-web',
      blueprintId: 'web',
      notes: 'Build a web app called Folio\nPut it in ~/Code/folio-web please',
      moveChatId: 'hub-live-1'
    })
    expect(useHubNewProject().isOpen.value).toBe(false)
  })

  it('respects toggling the live-chat-move switch off and disables it when no Hub chat is active', async () => {
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()

    const switchBtn = wrapper.find('[data-move-chat-switch] button, button[role="switch"]')
    expect(switchBtn.exists()).toBe(true)
    expect(wrapper.find('[data-new-project-launch]').text()).toContain('Continue in Web App')

    await switchBtn.trigger('click')
    await settle()
    expect(wrapper.find('[data-new-project-launch]').text()).toContain('Open Web App')

    await wrapper.find('[data-new-project-launch]').trigger('click')
    await settle()
    expect(projectCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Web App',
        blueprintId: 'web'
      })
    )
    expect(projectCreateMock.mock.calls[0][0]).not.toHaveProperty('moveChatId')

    // When no active Hub chat exists, the button defaults to Open and omits moveChatId.
    wrapper.unmount()
    mockHubConversationId.value = null
    useHubNewProject().open()
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()
    expect(wrapper.find('[data-new-project-launch]').text()).toContain('Open Web App')
  })
})
