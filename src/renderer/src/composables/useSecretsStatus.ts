import { ref, type Ref } from 'vue'
import type { SecretsStatus } from '@shared/settings/secrets'

// App-scoped: one subscription shared by every caller, so the status can be
// read outside a component (the sign-in alerts run from App.vue's setup).
const status = ref<SecretsStatus | null>(null)
let subscribed = false

/** Live secrets status (keyring availability + which keys are set), kept current. */
export function useSecretsStatus(): Ref<SecretsStatus | null> {
  if (!subscribed) {
    subscribed = true
    window.api.onSecretsChanged((next) => {
      status.value = next
    })
    window.api
      .secretsStatus()
      .then((next) => {
        status.value ??= next
      })
      .catch((err: unknown) => {
        // Unknown status reads as "can't tell"; the next secrets:changed push fills it.
        console.warn('[secrets] status unavailable', err)
      })
  }
  return status
}
