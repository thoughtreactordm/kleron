// Antigravity model catalog shapes shared by main (discovery), the preload
// bridge and the renderer picker. Main derives `vendor` from the agy model id
// (`antigravityVendorOfModelId`); the renderer only displays it.

/** Display vendor of an Antigravity model; Antigravity fronts several. */
export type AntigravityModelVendor = 'Google' | 'Anthropic' | 'OpenAI' | 'Other'

/** One entry of the chat picker's Antigravity model list. */
export interface AntigravityCatalogModel {
  key: string
  displayName: string
  vendor: AntigravityModelVendor
}

/** Why a catalog is degraded, as main reports it. */
export interface AntigravityCatalogHealth {
  state: 'ok' | 'degraded'
  reason?: 'disabled' | 'not-installed' | 'not-signed-in' | 'not-running'
  detail?: string
  retryable?: boolean
}

/** How an agy ACP session signs in, and the Google plan it reported (WS40-5). */
export interface AntigravityAccount {
  signIn: 'google' | 'api-key' | 'vertex'
  /** `_meta.antigravity.tier` name, e.g. "Google AI Pro"; null on a key or Vertex. */
  plan: string | null
}

/** What `antigravity:listModels` answers. `account` and `modes` are unset when degraded. */
export interface AntigravityModelList {
  models: Array<{ key: string; displayName: string; vendor?: AntigravityModelVendor }>
  health: AntigravityCatalogHealth
  account?: AntigravityAccount
  /** The agy session's `mode` values; Plan is offered only when one is `plan`. */
  modes?: string[]
}

/** The vendor an agy model id names (`claude-opus-5-5-high`, `gpt-oss-120b-medium`). */
export function antigravityVendorOfModelId(id: string): AntigravityModelVendor {
  if (id.startsWith('claude-')) return 'Anthropic'
  if (id.startsWith('gpt-')) return 'OpenAI'
  return 'Google'
}

/**
 * Picker glyph for an entry in the Google (Antigravity) group. Third-party
 * models stay in that group, since Antigravity fronts them, but carry their
 * own vendor's icon so they read as what they are.
 */
export function antigravityVendorIcon(vendor: AntigravityModelVendor | undefined): string {
  switch (vendor) {
    case 'Anthropic':
      return 'simple-icons:anthropic'
    case 'OpenAI':
      return 'simple-icons:openai'
    case 'Other':
      return 'i-tabler-robot'
    default:
      return 'simple-icons:google'
  }
}
