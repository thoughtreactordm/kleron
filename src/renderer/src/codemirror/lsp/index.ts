/**
 * Barrel for the LSP client. Consumers outside `codemirror/` should import from
 * `@renderer/codemirror`, not reach in here.
 */

export {
  lspCompletionSource,
  lspDocument,
  lspEnabledForLanguage,
  lspExtensions,
  lspHoverExtension,
  lspInteractionExtensions,
  notifyDocumentSaved,
  type LspDocumentInfo
} from './client'

export {
  capabilitiesFor,
  serverStatuses,
  startLspBridge,
  statusFor,
  statusesForLanguage,
  _resetLspBridge
} from './bridge'

export {
  definitionsAt,
  goToDefinition,
  goToDefinitionAt,
  goToReferences,
  goToSymbol,
  setNavigationHost,
  type NavigationHost
} from './navigation'

export { clickToDefinitionExtension, definitionModifierHeld } from './clickToDefinition'

export {
  flattenMarkup,
  flattenSymbols,
  lspSnippetToCm,
  offsetToPosition,
  pathToUri,
  positionToOffset,
  rangeToOffsets,
  symbolKindIcon,
  symbolKindName,
  toCmDiagnostics,
  toCompletion,
  uriToPath,
  type FlatSymbol
} from './protocol'
