/**
 * Barrel for the LSP client. Consumers outside `codemirror/` should import from
 * `@renderer/codemirror`, not reach in here.
 */

export { lspEnabledForLanguage, notifyDocumentSaved } from './client'

export { statusFor } from './bridge'

export { setNavigationHost } from './navigation'
