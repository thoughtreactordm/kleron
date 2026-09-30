import { onMounted, onUnmounted, ref, type Ref } from 'vue'
import type { SecretsStatus } from '@shared/settings/secrets'

/** Live secrets status (keyring availability + which keys are set), kept current. */
export function useSecretsStatus(): Ref<SecretsStatus | null> {
  const status = ref<SecretsStatus | null>(null)
  let unsub: (() => void) | null = null

  onMounted(async () => {
    status.value = await window.api.secretsStatus()
    unsub = window.api.onSecretsChanged((next) => {
      status.value = next
    })
  })

  onUnmounted(() => {
    unsub?.()
  })

  return status
}
