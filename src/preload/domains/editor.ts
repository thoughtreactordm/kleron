import { invokeIpc, sendIpc, onIpc } from '../ipc'
import type {
  LspDiagnosticsPayload,
  LspNotification,
  LspReleasedPayload,
  LspRequestResult,
  LspResult,
  LspRequestEnvelope,
  LspRequestKind,
  LspRequestParams,
  LspServerStatus,
  LspUserServerInput,
  LspUserServerScope
} from '@shared/lsp'

export const editorApi = {
  // Formatter config IPC
  formatterResolveConfig: () => invokeIpc('formatter:resolveConfig'),
  formatterPrettierFormat: (source: string, filePath: string) =>
    invokeIpc('formatter:prettier-format', { source, filePath }),
  formatterBiomeFormat: (source: string, languageId: string, filePath?: string) =>
    invokeIpc('formatter:biome-format', { source, languageId, filePath }),
  rustFormat: (source: string, filePath: string) => invokeIpc('rust:format', { source, filePath }),
  // Language servers (WS15-6) — one request channel, one notify channel, two
  // push channels. `lspNotify` is `send` rather than `invoke` because document
  // sync runs on the typing path and has no answer worth awaiting.
  lspRequest: <K extends LspRequestKind>(kind: K, params: LspRequestParams<K>) =>
    invokeIpc('lsp:request', { kind, params } as LspRequestEnvelope).then(
      // The result's shape follows `kind`; the contract entry can only hold the union.
      (res) => res as LspResult<LspRequestResult<K>>
    ),
  lspNotify: (notification: LspNotification): void => {
    sendIpc('lsp:notify', notification)
  },
  lspStatuses: () => invokeIpc('lsp:status'),
  lspLanguages: () => invokeIpc('lsp:languages'),
  lspRegistry: () => invokeIpc('lsp:registry'),
  // Your own servers in lsp.json: `at.index` puts a removed server back where it was (Undo).
  lspAddUserServer: (
    input: LspUserServerInput,
    at?: { scope?: LspUserServerScope; index?: number }
  ) => invokeIpc('lsp:addUserServer', input, at),
  lspUpdateUserServer: (scope: LspUserServerScope, id: string, input: LspUserServerInput) =>
    invokeIpc('lsp:updateUserServer', scope, id, input),
  lspRemoveUserServer: (scope: LspUserServerScope, id: string) =>
    invokeIpc('lsp:removeUserServer', scope, id),
  onLspRegistryChanged: (callback: () => void): (() => void) =>
    onIpc('lsp:registryChanged', callback),
  onLspDiagnostics: (callback: (payload: LspDiagnosticsPayload) => void): (() => void) =>
    onIpc('lsp:diagnostics', callback),
  onLspServerStatus: (callback: (status: LspServerStatus) => void): (() => void) =>
    onIpc('lsp:serverStatus', callback),
  onLspReleased: (callback: (payload: LspReleasedPayload) => void): (() => void) =>
    onIpc('lsp:released', callback)
}
