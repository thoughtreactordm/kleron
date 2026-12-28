// The shown space's grid API; each warm space has its own grid. Only the layout store writes it,
// pointing it at the shown grid on show; null while no grid is shown. Stores below layout read it
// here, so they never import the layout store.

import { shallowRef } from 'vue'
import type { DockviewApi } from 'dockview-core'

export const dockviewApi = shallowRef<DockviewApi | null>(null)
