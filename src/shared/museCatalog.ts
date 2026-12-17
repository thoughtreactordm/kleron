// Muse model catalog shapes shared by main (discovery), the preload bridge
// and the renderer picker. Main derives the list from a short `muse acp`
// session (`muse:listModels`); the renderer only displays it. Muse fronts
// only its own models, so there is no vendor split and no account shape —
// the sign-in is Muse's own (`muse login`), never Kleron's to describe.

/** One entry of the chat picker's Muse model list. */
export interface MuseCatalogModel {
  key: string
  displayName: string
}

/** Why a catalog is degraded, as main reports it. */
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
