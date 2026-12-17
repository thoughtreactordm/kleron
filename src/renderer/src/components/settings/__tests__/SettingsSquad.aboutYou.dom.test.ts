import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const openSquadFileSpy = vi.fn(async () => {})

vi.mock('@renderer/composables/useFamiliarControls', () => ({
  useOpenSquadFile: () => openSquadFileSpy
}))

import SettingsSquad from '../SettingsSquad.vue'

describe('SettingsSquad About you card (WS60-8)', () => {
  let wrapper: VueWrapper
  let aboutYouFileSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    openSquadFileSpy.mockClear()
    aboutYouFileSpy = vi.fn(async () => '/home/user/.kleron/familiars/you.md')
    stubWindowApi({
      squadAboutYouFile: aboutYouFileSpy,
      squadList: async () => ({ familiars: [], broken: [], removedBuiltIns: [] }),
      squadStatus: async () => [],
      squadAsks: async () => [],
      squadSummary: async () => null,
      squadListParked: async () => [],
      familiarConnectorStatus: async () => ({
        provider: 'discord',
        state: 'disconnected',
        configured: false,
        paired: false,
        guildName: null,
        channelName: null,
        lastError: null
      }),
      settingsGetAll: async () => ({}),
      settingsUpdate: async () => {},
      agentList: async () => [],
      spacesList: async () => []
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  it('renders the compact About you card and opens you.md on Edit you.md click', async () => {
    ;({ wrapper } = mountInApp(SettingsSquad, {
      global: {
        stubs: {
          AgentSelector: true,
          SquadList: true,
          SquadActivateModal: true,
          SquadChatApp: true,
          SquadFamiliarMenu: true,
          SquadFamiliarPage: true,
          FamiliarAvatar: true
        }
      }
    }))
    await settle(6)

    const card = document.querySelector('[data-testid="settings-about-you-card"]')
    expect(card).not.toBeNull()
    expect(card?.textContent).toContain('About you')
    expect(card?.textContent).toContain(
      "Shared preferences every Familiar reads. Individual rules live in each Familiar's playbook; living docs live in its Library."
    )

    const editBtn = Array.from(card!.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Edit you.md'
    )!
    expect(editBtn).toBeDefined()
    editBtn.click()
    await settle(4)

    expect(aboutYouFileSpy).toHaveBeenCalledTimes(1)
    expect(openSquadFileSpy).toHaveBeenCalledWith('/home/user/.kleron/familiars/you.md')
  })
})
