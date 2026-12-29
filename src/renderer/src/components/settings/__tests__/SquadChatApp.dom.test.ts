import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import type { FamiliarConnectorStatus } from '@shared/familiar/connectors'
import SquadChatApp from '@renderer/components/settings/SquadChatApp.vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

let wrapper: VueWrapper

afterEach(() => wrapper?.unmount())

it('reconnects the chat app on Retry, then reads its state again', async () => {
  const calls: string[] = []
  stubWindowApi({ familiarConnectorRetry: vi.fn(async () => void calls.push('reconnect')) })
  const chat = ref<FamiliarConnectorStatus | null>({
    provider: 'discord',
    state: 'error',
    message: 'Turn on the Message Content intent',
    bot: null,
    paired: null,
    pending: null
  })
  const refresh = async (): Promise<void> => void calls.push('refresh')
  wrapper = mountInApp(SquadChatApp, {
    props: { connector: { chat, clock: ref(0), refresh } }
  }).wrapper
  useSettingsStore().set('familiar.connector.enabled', true)
  await settle()

  calls.length = 0
  await wrapper
    .findAll('button')
    .find((b) => b.text() === 'Retry')!
    .trigger('click')
  await settle()
  expect(calls).toEqual(['reconnect', 'refresh'])
})
