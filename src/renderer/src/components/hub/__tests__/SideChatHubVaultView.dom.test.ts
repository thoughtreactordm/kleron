import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import SideChatHubVaultView from '../SideChatHubVaultView.vue'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import type { ArtifactMeta } from '@shared/artifacts'
import type { HubVaultFileEntry, HubVaultWikiEntry } from '@shared/hubVault'

const mockAtHub = ref(true)
const mockOpenInSpacePanel = vi.fn(async () => true)
const mockFiles = ref<HubVaultFileEntry[]>([])
const mockWiki = ref<HubVaultWikiEntry[]>([])
const mockArtifacts = ref<ArtifactMeta[]>([])

vi.mock('@renderer/composables/useSpacesStrip', () => ({
  useSpacesStrip: () => ({
    atHub: mockAtHub
  })
}))

vi.mock('@renderer/composables/useHubVault', () => ({
  HUB_VAULT_DRAG_MIME: 'application/x-kleron-vault-item',
  serializeHubVaultDragPayload: (p: unknown) => JSON.stringify(p),
  vaultFileIcon: () => ({ icon: 'i-tabler-file-code', tone: 'text-primary bg-primary/10' }),
  vaultArtifactIcon: () => ({ icon: 'i-tabler-browser', tone: 'text-info bg-info/10' }),
  useHubVault: () => ({
    files: mockFiles,
    wiki: mockWiki,
    artifacts: mockArtifacts,
    totalCount: ref(3),
    loading: ref(false),
    loaded: ref(true),
    refresh: vi.fn(async () => {}),
    ensureLoaded: vi.fn(async () => {}),
    pinByRef: vi.fn(async () => 'Item'),
    openInSpacePanel: mockOpenInSpacePanel
  })
}))

vi.mock('@renderer/stores/chat', () => ({
  useChatStore: () => ({
    hubConversationId: 'conv-hub',
    currentConversationId: 'conv-space'
  })
}))

describe('SideChatHubVaultView Space panel opening and Hub large modal preview', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    mockAtHub.value = true
    mockOpenInSpacePanel.mockReset()
    mockOpenInSpacePanel.mockResolvedValue(true)
    mockFiles.value = [
      {
        relPath: 'notes.ts',
        fullPath: '/home/user/.kleron/hub/files/notes.ts',
        name: 'notes.ts',
        size: 120,
        mtimeMs: 300
      },
      {
        relPath: 'manual.pdf',
        fullPath: '/home/user/.kleron/hub/files/manual.pdf',
        name: 'manual.pdf',
        size: 4096,
        mtimeMs: 250
      }
    ]
    mockWiki.value = [
      {
        name: 'architecture',
        title: 'Architecture Notes',
        filePath: '/home/user/.kleron/hub/wiki/architecture.md',
        updated: '2026-12-31T00:00:00Z',
        snippet: 'Core overview'
      }
    ]
    mockArtifacts.value = [
      {
        id: 'art-1',
        type: 'markdown',
        title: 'Release Plan',
        created: '2026-12-31T00:00:00Z',
        updated: '2026-12-31T00:00:00Z',
        versions: [{ version: 1, file: 'v1.md', created: '2026-12-31T00:00:00Z', bytes: 40 }]
      }
    ]
    stubWindowApi({
      hubVaultReadWiki: vi.fn(async () => ({
        name: 'architecture',
        title: 'Architecture Notes',
        body: '# Architecture\nDetails here.',
        created: '2026-12-31T00:00:00Z',
        updated: '2026-12-31T00:00:00Z',
        extra: {}
      })),
      hubVaultReadFile: vi.fn(async (relPath: string) => ({
        relPath,
        fullPath: `/home/user/.kleron/hub/files/${relPath}`,
        name: relPath,
        size: 4096,
        mtimeMs: 250,
        binary: relPath.endsWith('.pdf'),
        content: relPath.endsWith('.pdf') ? undefined : 'export const x = 1'
      })),
      hubVaultReadArtifact: vi.fn(async () => ({
        id: 'art-1',
        version: 1,
        type: 'markdown',
        mime: 'text/markdown',
        content: '# Release Plan'
      }))
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    useHubSideChat().close()
    document.body.innerHTML = ''
  })

  it('opens Vault items in their Space panels and closes the embedded popover when inside a Space', async () => {
    mockAtHub.value = false
    const onClose = vi.fn()
    ;({ wrapper } = mountInApp(SideChatHubVaultView, {
      props: { embeddedPopover: true, onClose },
      global: {
        stubs: {
          MarkdownViewer: {
            props: ['content', 'compact'],
            template: '<div data-stub-md>{{ content }}</div>'
          }
        }
      }
    }))
    await settle(4)

    // Large modal preview buttons are Hub-only
    expect(wrapper.find('[data-vault-row-large-preview]').exists()).toBe(false)

    // Clicking a note row opens it in the Space panel and closes the popover
    await wrapper.find('[data-vault-row="wiki:architecture"] button').trigger('click')
    await settle(4)
    expect(mockOpenInSpacePanel).toHaveBeenCalledWith('wiki', 'architecture')
    expect(onClose).toHaveBeenCalledTimes(1)

    // Clicking an artifact row opens it in ArtifactPanel
    await wrapper.find('[data-vault-row="artifact:art-1"] button').trigger('click')
    await settle(4)
    expect(mockOpenInSpacePanel).toHaveBeenCalledWith('artifact', 'art-1')
    expect(onClose).toHaveBeenCalledTimes(2)

    // When a binary file can't open in an editor panel, fall back to inline preview
    mockOpenInSpacePanel.mockResolvedValueOnce(false)
    await wrapper.find('[data-vault-row="file:manual.pdf"] button').trigger('click')
    await settle(4)
    expect(mockOpenInSpacePanel).toHaveBeenCalledWith('file', 'manual.pdf')
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Binary file')
  })

  it('keeps the sidechat on the list when opening large modal preview and never shows a stale prior item', async () => {
    mockAtHub.value = true
    ;({ wrapper } = mountInApp(SideChatHubVaultView, {
      global: {
        stubs: {
          MarkdownViewer: {
            props: ['content', 'compact'],
            template:
              '<div data-stub-md :data-compact="String(Boolean(compact))">{{ content }}</div>'
          }
        }
      }
    }))
    await settle(4)

    // 1. Expanding straight from a list row opens ONLY the modal — sidechat stays on the list
    await wrapper
      .find('[data-vault-row="artifact:art-1"] [data-vault-row-large-preview]')
      .trigger('click')
    await settle(4)

    expect(mockOpenInSpacePanel).not.toHaveBeenCalled()
    expect(wrapper.find('[data-vault-row="wiki:architecture"]').exists()).toBe(true)
    expect(wrapper.find('[data-vault-back]').exists()).toBe(false)
    const firstModal = document.body.querySelector('[data-vault-large-preview-modal]')
    expect(firstModal).not.toBeNull()
    expect(firstModal!.textContent).toContain('Release Plan')
    expect(document.body.querySelector('[role="dialog"] [data-stub-md]')?.textContent).toContain(
      '# Release Plan'
    )

    // Close modal via its close button
    const closeBtn = document.body.querySelector(
      '[role="dialog"] button[aria-label="Close"]'
    ) as HTMLButtonElement | null
    expect(closeBtn).not.toBeNull()
    closeBtn!.click()
    await settle(4)
    expect(document.body.querySelector('[data-vault-large-preview-modal]')).toBeNull()

    // 2. Expanding a different row without ever opening it inline loads the new item (never the prior one)
    await wrapper
      .find('[data-vault-row="wiki:architecture"] [data-vault-row-large-preview]')
      .trigger('click')
    await settle(4)

    expect(wrapper.find('[data-vault-back]').exists()).toBe(false)
    const secondModal = document.body.querySelector('[data-vault-large-preview-modal]')
    expect(secondModal).not.toBeNull()
    expect(secondModal!.textContent).toContain('Architecture Notes')
    const modalMd = document.body.querySelector('[role="dialog"] [data-stub-md]')
    expect(modalMd?.getAttribute('data-compact')).toBe('false')
    expect(modalMd?.textContent).toContain('Details here.')
    expect(modalMd?.textContent).not.toContain('Release Plan')

    // Close modal again
    ;(
      document.body.querySelector('[role="dialog"] button[aria-label="Close"]') as HTMLButtonElement
    ).click()
    await settle(4)

    // 3. Expanding from an inline sidechat preview hands off to the modal and returns the sidechat to the list
    await wrapper.find('[data-vault-row="wiki:architecture"] button').trigger('click')
    await settle(4)
    expect(wrapper.find('[data-vault-back]').exists()).toBe(true)
    expect(
      wrapper.find('[data-vault-preview-wiki] [data-stub-md]').attributes('data-compact')
    ).toBe('true')

    await wrapper.find('[data-vault-large-preview]').trigger('click')
    await settle(4)

    expect(wrapper.find('[data-vault-back]').exists()).toBe(false)
    expect(wrapper.find('[data-vault-row="wiki:architecture"]').exists()).toBe(true)
    expect(document.body.querySelector('[data-vault-large-preview-modal]')?.textContent).toContain(
      'Architecture Notes'
    )
  })
})
