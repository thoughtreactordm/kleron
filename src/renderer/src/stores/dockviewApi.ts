// The shown space's grid API (WS47-6: split out of layout.ts so stores below
// layout can read it without importing the layout store).
//
// Each warm space has its own grid (WS35-12): the layout store points this at
// the shown one on show, and every programmatic open and the `resolvePosition`
// ladder go through it. Null while no grid is shown. Only the layout store
// writes it.

import { shallowRef } from 'vue'
import type { DockviewApi } from 'dockview-core'

export const dockviewApi = shallowRef<DockviewApi | null>(null)
