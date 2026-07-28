/**
 * Language-server support for the CodeMirror editor (WS15-6).
 *
 * `client.ts` owns the extensions, `bridge.ts` owns the IPC, `protocol.ts` owns
 * the conversions and `navigation.ts` owns the three go-to commands. Consumers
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
  goToDefinition,
  goToReferences,
  goToSymbol,
  setNavigationHost,
  type NavigationHost
} from './navigation'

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
