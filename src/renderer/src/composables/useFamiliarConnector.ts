import { onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import type { FamiliarConnectorStatus } from '@shared/familiar/connectors'
import { useSecretsStatus } from '@renderer/composables/useSecretsStatus'
import type { StatusDotState } from '@renderer/composables/statusDot'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'

/** The chat app's state in the inventory vocabulary: a dot, its word, and a detail line. */
export interface ConnectorStatusView {
  dot: StatusDotState
  text: string
  detail?: string
}

const STATE_VIEW: Record<FamiliarConnectorStatus['state'], { dot: StatusDotState; text: string }> =
  {
    off: { dot: 'off', text: 'Off' },
    connecting: { dot: 'busy', text: 'Connecting' },
    connected: { dot: 'ok', text: 'Connected' },
    error: { dot: 'failed', text: 'Error' }
  }

/**
 * The Discord row's and page's status (SQ6): Off while the switch or Familiars are off,
 * else the connection's state, with the bot and the pairing (or what went wrong) as detail.
 */
export function connectorStatus(
  chat: FamiliarConnectorStatus | null,
  enabled: boolean,
  squadOn: boolean
): ConnectorStatusView {
  if (!enabled) return { ...STATE_VIEW.off }
  if (!squadOn) return { ...STATE_VIEW.off, detail: 'Familiars are off' }
  if (!chat) return { ...STATE_VIEW.off }
  const view = STATE_VIEW[chat.state]
  const problem = chat.tokenError ?? (chat.state === 'error' ? chat.message : undefined)
  if (problem) return { ...STATE_VIEW.error, detail: problem }
  const pairing = chat.paired ? 'paired' : chat.pending ? 'pairing' : 'not paired'
  return { ...view, detail: chat.bot ? `${chat.bot.name} · ${pairing}` : undefined }
}

export interface FamiliarConnector {
  /** The chat app's state; null while Familiars are off or the read failed. */
  chat: Ref<FamiliarConnectorStatus | null>
  /** Now, ticking every second while mounted, for the pairing code's countdown. */
  clock: Ref<number>
  refresh: () => Promise<void>
}

/**
 * The squad chat app's live status (spec-familiar-squad §8, U30), read once per Squad tab
 * so the Discord row and its page agree. Polls while it's connecting or a pairing code is
 * open, since neither broadcasts.
 */
export function useFamiliarConnector(): FamiliarConnector {
  const settingsStore = useSettingsStore()
  const chat = ref<FamiliarConnectorStatus | null>(null)
  const clock = ref(Date.now())

  /** Read the chat app's state. Quiet on failure: it's a poll, and the squad may be off. */
  async function refresh(): Promise<void> {
    if (!settingsStore.get('familiar.enabled')) {
      chat.value = null
      return
    }
    const before = chat.value?.pending ?? null
    try {
      chat.value = await window.api.familiarConnectorStatus()
    } catch {
      // A poll: the next tick or broadcast reads it again, and the row shows Off meanwhile.
      chat.value = null
      return
    }
    const after = chat.value
    if (before && !after.pending && !after.paired && Date.now() >= before.expiresAt) {
      notifyError({
        title: 'The pairing code ran out',
        description: 'Press Pair for a new code, then run /pair in the channel within 10 minutes.'
      })
    }
  }

  // A new token reconnects in main; read the state again once it's saved.
  const secrets = useSecretsStatus()
  watch(
    () => secrets.value?.configured['familiar.connector.discord.token'],
    () => void refresh()
  )
  watch(
    () => settingsStore.get('familiar.enabled'),
    () => void refresh()
  )

  let timer: ReturnType<typeof setInterval> | null = null
  let ticks = 0
  function tick(): void {
    clock.value = Date.now()
    const c = chat.value
    if (!c || (c.state !== 'connecting' && !c.pending)) return
    const expired = !!c.pending && clock.value >= c.pending.expiresAt
    if (expired || ++ticks % 3 === 0) void refresh()
  }

  let unsubscribe: (() => void) | null = null

  onMounted(() => {
    void refresh()
    timer = setInterval(tick, 1000)
    unsubscribe = window.api.onFamiliarChanged((change) => {
      if (change.topic === 'connector') void refresh()
    })
  })

  onBeforeUnmount(() => {
    unsubscribe?.()
    if (timer) clearInterval(timer)
  })

  return { chat, clock, refresh }
}
