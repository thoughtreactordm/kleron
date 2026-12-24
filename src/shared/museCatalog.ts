// Shared by main, which derives the list from a short `muse acp` session via `muse:listModels`,
// the preload bridge and the picker, which only displays it. Sign-in is Muse's own (`muse login`),
// never Kleron's to describe.

export interface MuseCatalogModel {
  key: string
  displayName: string
}

export interface MuseCatalogHealth {
  state: 'ok' | 'degraded'
  reason?: 'not-installed' | 'not-signed-in' | 'not-running'
  detail?: string
  retryable?: boolean
}

/** What `muse:listModels` answers. `modes` is unset when degraded. */
export interface MuseModelList {
  models: Array<{ key: string; displayName: string }>
  health: MuseCatalogHealth
  /** The Muse session's `mode` values (approval modes). */
  modes?: string[]
}
