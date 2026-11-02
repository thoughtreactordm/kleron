// ---------------------------------------------------------------------------
// The chat app's Pair, Send test and Unpair (spec-familiar-connectors §3.5, §5),
// shared by Settings → Familiar → Chat app and their palette entries. Each
// reports its own failure with an Open settings action, so callers may leave
// the promise unawaited.
// ---------------------------------------------------------------------------

import type { ConnectorPairCode } from '@shared/familiar/types'
import { notifyError, type NotifyErrorAction } from '@renderer/utils/notifyError'
import { openSettingsAt } from './usePanelCommands'

/** The Chat app group's anchor in Settings → Familiar. */
export const CHAT_APP_ANCHOR = 'familiar-chat-app'

export function openChatAppSettings(): void {
  openSettingsAt({ section: 'familiar', anchor: CHAT_APP_ANCHOR })
}

const OPEN_SETTINGS: NotifyErrorAction = {
  label: 'Open settings',
  icon: 'i-lucide-settings',
  onClick: openChatAppSettings
}

function report(title: string, error?: unknown, description?: string): void {
  notifyError({
    title,
    error,
    ...(description && { description }),
    icon: 'i-lucide-message-circle',
    actions: [OPEN_SETTINGS]
  })
}

/** Register `/pair` and mint a code; null (and says why) when it can't. */
export async function pairChatApp(): Promise<ConnectorPairCode | null> {
  try {
    return await window.api.familiarConnectorPair()
  } catch (error) {
    report("Couldn't start pairing", error)
    return null
  }
}

/** Post the test message. True when it went out. */
export async function sendChatAppTest(): Promise<boolean> {
  try {
    await window.api.familiarConnectorTest()
    useToast().add({
      title: 'Test message sent',
      description: 'Tap Approve or Deny on it to check the buttons come back.',
      icon: 'i-lucide-send',
      color: 'success'
    })
    return true
  } catch (error) {
    report("Couldn't send the chat app test", error)
    return false
  }
}

export async function unpairChatApp(): Promise<boolean> {
  try {
    await window.api.familiarConnectorUnpair()
    useToast().add({
      title: 'Chat app unpaired',
      description: 'Familiar no longer posts there or listens to it.',
      icon: 'i-lucide-unlink',
      color: 'neutral'
    })
    return true
  } catch (error) {
    report("Couldn't unpair the chat app", error)
    return false
  }
}

/** The open code ran out before `/pair` came in. */
export function reportPairingTimeout(): void {
  report(
    'Pairing timed out',
    undefined,
    'The code was not typed within 10 minutes. Press Pair for a fresh one, then run /pair code:… in your Familiar channel.'
  )
}
