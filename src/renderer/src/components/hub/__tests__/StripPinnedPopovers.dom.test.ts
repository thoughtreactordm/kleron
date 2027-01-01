import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import VaultStripTile from '../VaultStripTile.vue'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'

vi.mock('@renderer/composables/useHubVault', () => ({
  useHubVault: () => ({
    files: ref([]),
    wiki: ref([]),
    artifacts: ref([]),
    totalCount: ref(2),
    ensureLoaded: vi.fn(async () => {}),
    refresh: vi.fn(async () => {})
  }),
  vaultArtifactIcon: () => ({ icon: 'i-tabler-file', tone: 'text-primary bg-primary/10' }),
  vaultFileIcon: () => ({ icon: 'i-tabler-file', tone: 'text-muted bg-elevated' })
}))

describe('VaultStripTile pinned popover inside a Space', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    useHubSideChat().close()
    stubWindowApi({})
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    useHubSideChat().close()
    document.body.innerHTML = ''
  })

  it('opens a visible pinned Vault popover in a Space and stays visible on reopen without pointerleave', async () => {
    const sideChat = useHubSideChat()
    ;({ wrapper } = mountInApp(VaultStripTile, {
      props: { atHub: false },
      global: {
        stubs: {
          SideChatHubVaultView: {
            props: ['embeddedPopover', 'itemKind', 'itemId'],
            template: '<div data-stub-vault-view :data-embedded="embeddedPopover" />'
          }
        }
      }
    }))
    await settle(4)

    const trigger = wrapper.find('[data-spaces-strip-vault]')
    expect(trigger.exists()).toBe(true)

    // First click opens the joined pinned popover instead of HubSideChat
    await trigger.trigger('click')
    await settle(6)
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    await settle(2)

    expect(sideChat.isOpen.value).toBe(false)
    const vaultView = document.body.querySelector('[data-stub-vault-view]')
    expect(vaultView).not.toBeNull()
    const sheet = vaultView!.closest('.peek-sheet')
    expect(sheet).not.toBeNull()
    expect(sheet!.classList.contains('peek-sheet-ready')).toBe(true)
    expect(sheet!.classList.contains('peek-sheet-pending')).toBe(false)

    // Second click closes it; third click without pointerleave reopens it visibly (quiet cleared)
    await trigger.trigger('click')
    await settle(4)
    expect(document.body.querySelector('[data-stub-vault-view]')).toBeNull()

    await trigger.trigger('click')
    await settle(6)
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    await settle(2)

    const reopenedView = document.body.querySelector('[data-stub-vault-view]')
    expect(reopenedView).not.toBeNull()
    const reopenedSheet = reopenedView!.closest('.peek-sheet')
    expect(reopenedSheet!.classList.contains('peek-sheet-ready')).toBe(true)
    expect(reopenedSheet!.classList.contains('peek-sheet-pending')).toBe(false)
  })

  it('toggles docked HubSideChat when clicked on the Hub', async () => {
    const sideChat = useHubSideChat()
    ;({ wrapper } = mountInApp(VaultStripTile, {
      props: { atHub: true },
      global: { stubs: { SideChatHubVaultView: true } }
    }))
    await settle(4)

    const trigger = wrapper.find('[data-spaces-strip-vault]')
    await trigger.trigger('click')
    await settle()
    expect(sideChat.target.value?.kind).toBe('vault')
    expect(document.body.querySelector('[data-stub-vault-view]')).toBeNull()

    await trigger.trigger('click')
    await settle()
    expect(sideChat.target.value).toBeNull()
  })
})
