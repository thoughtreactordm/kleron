/**
 * Language-server support for the CodeMirror editor (WS15-6).
 *
 * `client.ts` owns the extensions, `bridge.ts` owns the IPC, `protocol.ts` owns
 * the conversions, `navigation.ts` owns the three go-to commands and
 * `clickToDefinition.ts` drives the first of them from the mouse. Consumers
 * outside `codemirror/` should import from `@renderer/codemirror` rather than
 * reaching in here.
 */

export {
  lspCompletionSource,
  lspDocument,
  lspEnabledForLanguage,
  lspExtensions,
  lspHoverExtension,
  lspInteractionExtensions,
  lspSettingForLanguage,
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
