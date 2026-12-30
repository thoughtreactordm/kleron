// useMuseTrust - trusting a chat's folder for Muse, shared by the chat warning, the palette and Settings.
import { computed, type ComputedRef } from 'vue'
import type { MuseTrustReply } from '@shared/museTrust'
import MuseTrustModal from '@renderer/components/chat/MuseTrustModal.vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'

export function useMuseTrust(): {
  trustedFolders: ComputedRef<string[]>
  /** Asks main which folder to trust unless the caller already has it from a warning. */
  requestTrust: (conversationId: string, folder?: string) => Promise<void>
  untrust: (folder: string) => Promise<void>
} {
  const settings = useSettingsStore()
  const overlay = useOverlay()
  const toast = useToast()

  async function ask(
    title: string,
    send: () => Promise<MuseTrustReply>
  ): Promise<string | undefined> {
    try {
      const reply = await send()
      if (!reply.ok) throw new Error(reply.error)
      return reply.folder
    } catch (error) {
      notifyError({ title, error })
      return undefined
    }
  }

  async function requestTrust(conversationId: string, shown?: string): Promise<void> {
    const title = "Couldn't trust this folder for Muse"
    const folder = shown ?? (await ask(title, () => window.api.museFolderToTrust(conversationId)))
    if (!folder) return
    const confirmed = await overlay
      .create(MuseTrustModal, { destroyOnClose: true, props: { folder } })
      .open()
    if (confirmed !== true) return
    const saved = await ask(title, () => window.api.museTrustFolder(conversationId, folder))
    if (!saved) return
    toast.add({
      title: 'Folder trusted for Muse',
      description: "Your next message starts Muse with Kleron's tools.",
      icon: 'i-tabler-shield-check',
      color: 'success'
    })
  }

  async function untrust(folder: string): Promise<void> {
    await ask("Couldn't stop trusting this folder", () => window.api.museUntrustFolder(folder))
  }

  return {
    trustedFolders: computed(() => settings.get('muse.trustedFolders')),
    requestTrust,
    untrust
  }
}
