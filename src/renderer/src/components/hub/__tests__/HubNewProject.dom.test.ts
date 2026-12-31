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
    },
    agentPickerRequest: { nonce: 0, key: null },
    getMessagesFor: vi.fn(() => []),
    agentConfigFor: vi.fn(() => null),
    effortFor: vi.fn(() => null),
    effectiveEffortFor: vi.fn(() => null),
    numCtxFor: vi.fn(() => null),
    permissionModeFor: vi.fn(() => 'default'),
    setComposerAgent: vi.fn(),
    setComposerEffort: vi.fn(),
    setPermissionModeFor: vi.fn()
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
  let openFolderMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    mockHubConversationId.value = 'hub-live-1'
    useHubNewProject().open()
    blueprintListMock = vi.fn(async () => [...BUILT_IN_BLUEPRINTS, CUSTOM_BLUEPRINT])
    openFolderMock = vi.fn(async () => null)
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
      openFolder: openFolderMock,
      projectCreate: projectCreateMock
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    useHubNewProject().close()
    document.body.innerHTML = ''
  })

  it('lists all built-in and custom Blueprints with a project name input and no manual folder-path input', async () => {
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()

    expect(blueprintListMock).toHaveBeenCalledTimes(1)
    const items = wrapper.findAll('[data-blueprint-item]')
    expect(items).toHaveLength(BUILT_IN_BLUEPRINTS.length + 1)
    expect(wrapper.find('[data-blueprint-item="custom-synth-rack"]').exists()).toBe(true)
    expect(wrapper.find('[data-blueprint-custom-badge]').text()).toContain('Saved custom')

    // Only the project name input exists (no manual folder-path text input).
    const nameInput = wrapper.find('[data-new-project-name-input]')
    expect(nameInput.exists()).toBe(true)
    expect(nameInput.attributes('aria-label')).toBe('Project name')
    expect(nameInput.attributes('placeholder')).toBe('my-web-app')
    expect(wrapper.findAll('input[type="text"]')).toHaveLength(1)

    // Blueprint picker and Launch Card share Kleron's fx-card surface polish.
    expect(wrapper.find('[data-blueprint-list]').classes()).toContain('fx-card')
    expect(wrapper.find('[data-new-project-launch-card]').classes()).toContain('fx-card')

    // Uses Kleron's native UChatPrompt (form[data-slot="root"]) with opaque bg-default surface.
    const promptForm = wrapper.find('[data-new-project-composer] form[data-slot="root"]')
    expect(promptForm.exists()).toBe(true)
    expect(promptForm.classes()).toContain('bg-default')
    expect(promptForm.find('textarea').attributes('aria-label')).toBe('Describe your project')
    expect(promptForm.find('button[aria-label="Send message"]').exists()).toBe(true)
  })

  it('updates prose lead and Launch Card in place on Blueprint clicks with zero appended bubbles or setupPlaybook dumps', async () => {
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()

    expect(wrapper.findAll('[data-new-project-msg]')).toHaveLength(0)
    expect(wrapper.find('[data-new-project-lead]').text()).toContain('Web App')

    for (const id of ['embedded', 'cli', 'writing', 'custom-synth-rack']) {
      await wrapper.find(`[data-blueprint-item="${id}"]`).trigger('click')
      await settle()
    }

    // Zero messages appended anywhere (never pushes Blueprint picker down).
    expect(wrapper.findAll('[data-new-project-msg]')).toHaveLength(0)
    expect(wrapper.find('[data-new-project-thread]').exists()).toBe(false)

    // Lead and Launch Card updated in place for the custom Blueprint without dumping setupPlaybook.
    expect(wrapper.find('[data-new-project-lead]').text()).toContain('DSP Synth Rack')
    expect(wrapper.text()).not.toContain(CUSTOM_BLUEPRINT.setupPlaybook)
    for (const bp of BUILT_IN_BLUEPRINTS) {
      expect(wrapper.text()).not.toContain(bp.setupPlaybook)
    }

    expect(wrapper.find('[data-launch-starter-summary]').text()).toContain(
      '2 starter cards · 1 wiki doc · AGENTS.md · .gitignore'
    )
    expect(wrapper.find('[data-launch-preset]').text()).toContain('Agentic layout')
    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Projects/new-project')
  })

  it('places the live-chat switch before the primary CTA in the Launch Card footer and never displays "Open Web App"', async () => {
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()

    const switchEl = wrapper.find('[data-move-chat-switch]').element
    const ctaEl = wrapper.find('[data-new-project-launch]').element
    expect(switchEl.compareDocumentPosition(ctaEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // Uses clean starter slug ("my-web-app"), never the Blueprint display name ("Web App").
    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Projects/my-web-app')
    expect(wrapper.find('[data-new-project-launch]').text()).toContain('Continue in my-web-app')
    expect(wrapper.text()).not.toContain('Continue in Web App')
    expect(wrapper.text()).not.toContain('Open Web App')

    // Toggling the switch off updates CTA to "Open my-web-app" and omits moveChatId.
    const switchBtn = wrapper.find('[data-move-chat-switch] button, button[role="switch"]')
    await switchBtn.trigger('click')
    await settle()
    expect(wrapper.find('[data-new-project-launch]').text()).toContain('Open my-web-app')
    expect(wrapper.text()).not.toContain('Open Web App')

    await wrapper.find('[data-new-project-launch]').trigger('click')
    await settle()
    expect(projectCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'my-web-app',
        blueprintId: 'web'
      })
    )
    expect(projectCreateMock.mock.calls[0][0]).not.toHaveProperty('moveChatId')

    // When no active Hub chat exists, switch is disabled and button defaults to Open <slug>.
    wrapper.unmount()
    mockHubConversationId.value = null
    useHubNewProject().open()
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()
    expect(wrapper.find('[data-new-project-launch]').text()).toContain('Open my-web-app')
    expect(wrapper.find('[data-no-hub-chat-hint]').exists()).toBe(true)
  })

  it('renders user-sent follow-up turns below the Launch Card and infers name, path, blueprint, and clarifying question', async () => {
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()

    const textarea = wrapper.find('[data-new-project-input] textarea, textarea')
    await textarea.setValue('I want to build a pocket MIDI clock synth on an ESP32-S3')
    await wrapper.find('[data-new-project-send]').trigger('click')
    await settle()

    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Projects/pocket-midi-clock-synth')
    expect(wrapper.find('[data-blueprint-item="embedded"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.find('[data-new-project-launch]').text()).toContain(
      'Continue in pocket-midi-clock-synth'
    )
    expect(wrapper.find('[data-launch-starter-summary]').text()).toContain(
      '3 starter cards · 2 wiki docs · AGENTS.md · .gitignore'
    )

    // Follow-up user & assistant turns must appear AFTER the Launch Card in DOM order.
    const launchCardEl = wrapper.find('[data-new-project-launch-card]').element
    const msgs = wrapper.findAll('[data-new-project-msg]')
    expect(msgs).toHaveLength(2)
    expect(msgs[0].attributes('data-new-project-msg')).toBe('user')
    expect(msgs[1].attributes('data-new-project-msg')).toBe('assistant')
    for (const msg of msgs) {
      expect(
        launchCardEl.compareDocumentPosition(msg.element) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    }

    // Assistant reply asks a brief toolchain clarifier without dumping raw setupPlaybook.
    expect(msgs[1].text()).toContain('PlatformIO')
    expect(msgs[1].text()).not.toContain(BUILT_IN_BLUEPRINTS[1].setupPlaybook)
  })

  it('parses a custom folder path stated in chat and passes it to projectCreate', async () => {
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()

    const textarea = wrapper.find('[data-new-project-input] textarea, textarea')
    await textarea.setValue('Build a web app called Folio')
    await wrapper.find('[data-new-project-send]').trigger('click')
    await settle()

    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Projects/folio')
    expect(wrapper.find('[data-new-project-launch]').text()).toContain('Continue in folio')

    await textarea.setValue('Put it in ~/Code/folio-web please')
    await wrapper.find('[data-new-project-send]').trigger('click')
    await settle()

    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Code/folio-web')
    expect(wrapper.find('[data-new-project-launch]').text()).toContain('Continue in folio')

    await wrapper.find('[data-new-project-launch]').trigger('click')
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

  it('infers slug from custom folder path when the user only specifies a path first', async () => {
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()

    const textarea = wrapper.find('[data-new-project-input] textarea, textarea')
    await textarea.setValue('put it in ~/Code/synth')
    await wrapper.find('[data-new-project-send]').trigger('click')
    await settle()

    expect((wrapper.find('[data-new-project-name-input]').element as HTMLInputElement).value).toBe(
      'Synth'
    )
    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Code/synth')
    expect(wrapper.find('[data-new-project-launch]').text()).toContain('Continue in synth')
  })

  it('lets the user type, override, and clear the project name directly in the Launch Card', async () => {
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()

    const nameInput = wrapper.find('[data-new-project-name-input]')
    await nameInput.setValue('Solaris Dashboard')
    await settle()

    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Projects/solaris-dashboard')
    expect(wrapper.find('[data-new-project-launch]').text()).toContain(
      'Continue in solaris-dashboard'
    )

    // Subsequent chat description without an explicit rename preserves the typed name.
    const textarea = wrapper.find('[data-new-project-input] textarea, textarea')
    await textarea.setValue('Track solar panel output with Vue and Tailwind')
    await wrapper.find('[data-new-project-send]').trigger('click')
    await settle()

    expect((nameInput.element as HTMLInputElement).value).toBe('Solaris Dashboard')
    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Projects/solaris-dashboard')

    // Clearing via the trailing button restores the blueprint starter slug placeholder & path.
    await wrapper.find('[data-new-project-name-clear]').trigger('click')
    await settle()

    expect((nameInput.element as HTMLInputElement).value).toBe('')
    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Projects/my-web-app')

    // Typing a fresh name and launching sends that exact name to projectCreate.
    await nameInput.setValue('Helios')
    await settle()
    await wrapper.find('[data-new-project-launch]').trigger('click')
    await settle()

    expect(projectCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Helios',
        blueprintId: 'web',
        moveChatId: 'hub-live-1'
      })
    )
  })

  it('lets the user pick a parent folder via the native dialog, updates the path with the project slug, and resets back to default', async () => {
    ;({ wrapper } = mountInApp(HubNewProject))
    await settle()

    // Canceling the dialog leaves the default path intact and hides the reset button.
    openFolderMock.mockResolvedValueOnce(null)
    await wrapper.find('[data-new-project-pick-folder]').trigger('click')
    await settle()

    expect(openFolderMock).toHaveBeenCalledWith({
      title: 'Choose parent folder for new project'
    })
    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Projects/my-web-app')
    expect(wrapper.find('[data-new-project-reset-folder]').exists()).toBe(false)

    // Picking a parent folder appends the live project slug and updates as the name changes.
    openFolderMock.mockResolvedValueOnce('/home/dev/Projects/Web Dev')
    await wrapper.find('[data-new-project-pick-folder]').trigger('click')
    await settle()

    expect(wrapper.find('[data-launch-path]').text()).toBe('/home/dev/Projects/Web Dev/my-web-app')
    expect(wrapper.find('[data-new-project-reset-folder]').exists()).toBe(true)

    await wrapper.find('[data-new-project-name-input]').setValue('Folio App')
    await settle()

    expect(wrapper.find('[data-launch-path]').text()).toBe('/home/dev/Projects/Web Dev/folio-app')

    await wrapper.find('[data-new-project-launch]').trigger('click')
    await settle()

    expect(projectCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Folio App',
        path: '/home/dev/Projects/Web Dev/folio-app',
        blueprintId: 'web',
        moveChatId: 'hub-live-1'
      })
    )

    // Resetting restores the default ~/Projects/<slug> location.
    await wrapper.find('[data-new-project-reset-folder]').trigger('click')
    await settle()

    expect(wrapper.find('[data-launch-path]').text()).toBe('~/Projects/folio-app')
    expect(wrapper.find('[data-new-project-reset-folder]').exists()).toBe(false)
  })
})
