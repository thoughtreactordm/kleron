// composables/useBusyAction.ts — a row of buttons where one action runs at a
// time: `busy` names the running one (for its spinner, and to disable the
// rest), and a failure is reported with `title` (never silent).

import { ref, type Ref } from 'vue'
import { notifyError } from '@renderer/utils/notifyError'

export interface BusyAction {
  /** The key of the action running now. */
  busy: Ref<string | null>
  /** Run `fn` as `key`. False when it failed, after the toast. */
  run(key: string, title: string, fn: () => Promise<unknown>): Promise<boolean>
}

export function useBusyAction(): BusyAction {
  const busy = ref<string | null>(null)
  async function run(key: string, title: string, fn: () => Promise<unknown>): Promise<boolean> {
    busy.value = key
    try {
      await fn()
      return true
    } catch (error) {
      notifyError({ title, error })
      return false
    } finally {
      busy.value = null
    }
  }
  return { busy, run }
}
