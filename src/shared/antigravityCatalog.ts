// Antigravity Cascade model catalog shapes shared by main (discovery), the
// preload bridge and the renderer picker. Main derives `vendor` from the
// language server's `apiProvider`; the renderer only displays it.

/**
 * Display vendor derived from the language server's `apiProvider` enum
 * (`API_PROVIDER_GOOGLE_GEMINI`, `API_PROVIDER_ANTHROPIC`, `API_PROVIDER_OPENAI`, …).
 */
export type AntigravityModelVendor = 'Google' | 'Anthropic' | 'OpenAI' | 'Other'

/** One entry of the chat picker's Antigravity model list. */
export interface AntigravityCatalogModel {
  key: string
  displayName: string
  vendor: AntigravityModelVendor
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
      return 'i-lucide-bot'
    default:
      return 'simple-icons:google'
  }
}
