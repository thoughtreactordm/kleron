// ---------------------------------------------------------------------------
// Workstream manager open-state (W6)
// ---------------------------------------------------------------------------
// Module-level shared state so the toolbar button, the KanbanPanel modal mount,
// and the command-palette entries all drive a single manager instance — mirrors
// the dialog-open seam in `useSwarmDispatch`. `createOnOpen` lets the
// "New workstream" command open the manager straight into its create form.
// ---------------------------------------------------------------------------

import { ref, type Ref } from 'vue'

export interface UseWorkstreamManagerResult {
  /** Whether the manager modal is open. */
  open: Ref<boolean>
  /** When true, the manager opens with its create form expanded. */
  createOnOpen: Ref<boolean>
  /** Open the manager; pass `{ create: true }` to start a new workstream. */
  openManager: (opts?: { create?: boolean }) => void
  /** Close the manager. */
  close: () => void
}

const open = ref(false)
const createOnOpen = ref(false)

export function useWorkstreamManager(): UseWorkstreamManagerResult {
  return {
    open,
    createOnOpen,
    openManager: (opts) => {
      createOnOpen.value = !!opts?.create
      open.value = true
    },
    close: () => {
      open.value = false
    }
  }
}
