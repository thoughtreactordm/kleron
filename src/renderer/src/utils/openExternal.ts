import { copyCommandAction, notifyError } from './notifyError'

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
      actions: [copyCommandAction(url, 'Copy link')]
    })
  }
}
