import { notifyError } from './notifyError'
import { copyToClipboard } from './clipboard'

/**
 * Open a link in the system browser, reporting a refusal (a non-http(s) URL, or
 * no handler) with a Copy link action. Never rejects, so handlers may `void` it.
 */
export async function openExternal(url: string): Promise<void> {
  try {
    await window.api.openExternal(url)
  } catch (error) {
    notifyError({
      title: "Couldn't open the link",
      error,
      actions: [
        {
          label: 'Copy link',
          icon: 'i-tabler-copy',
          onClick: () => void copyToClipboard(url)
        }
      ]
    })
  }
}
