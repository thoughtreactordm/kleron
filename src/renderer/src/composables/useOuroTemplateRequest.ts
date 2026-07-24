import { ref } from 'vue'

/**
 * Cross-panel request for "New Ouro from template" (LM-21).
 * Palette / empty-state actions set the pending flag; OuroPanel consumes it
 * after ensuring the panel is mounted.
 */
const pendingTemplatePicker = ref(false)

export function requestOuroTemplatePicker(): void {
  pendingTemplatePicker.value = true
}

export function consumeOuroTemplateRequest(): boolean {
  if (!pendingTemplatePicker.value) return false
  pendingTemplatePicker.value = false
  return true
}

export function useOuroTemplateRequest(): {
  pending: typeof pendingTemplatePicker
  request: typeof requestOuroTemplatePicker
  consume: typeof consumeOuroTemplateRequest
} {
  return {
    pending: pendingTemplatePicker,
    request: requestOuroTemplatePicker,
    consume: consumeOuroTemplateRequest
  }
}
