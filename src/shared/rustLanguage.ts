export interface RustTextDocument {
  uri: string
  filePath: string
  text: string
  version: number
}

export interface RustPosition {
  line: number
  character: number
}

export interface RustRange {
  start: RustPosition
  end: RustPosition
}

export interface RustTextEdit {
  range: RustRange
  newText: string
}

export interface RustDiagnostic {
  range: RustRange
  severity?: number
  code?: string | number
  source?: string
  message: string
}

export interface RustDiagnosticsPayload {
  uri: string
  diagnostics: RustDiagnostic[]
}

export interface RustDocumentPositionRequest {
  document: RustTextDocument
  position: RustPosition
}

export interface RustDocumentRequest {
  document: RustTextDocument
}

export type RustLanguageResult<T> = { ok: true; result: T } | { ok: false; error: string }

export type RustFormatResult = { ok: true; code: string } | { ok: false; error: string }

export interface RustCompletionList {
  isIncomplete?: boolean
  items: RustCompletionItem[]
}

export interface RustCompletionItem {
  label: string | { label: string; detail?: string; description?: string }
  kind?: number
  detail?: string
  documentation?: unknown
  sortText?: string
  filterText?: string
  insertText?: string
  insertTextFormat?: number
  textEdit?:
    | RustTextEdit
    | {
        newText: string
        insert: RustRange
        replace: RustRange
      }
  additionalTextEdits?: RustTextEdit[]
  commitCharacters?: string[]
  deprecated?: boolean
  preselect?: boolean
  data?: unknown
}

export interface RustHover {
  contents: unknown
  range?: RustRange
}

export interface RustLocation {
  uri: string
  range: RustRange
}

export interface RustSymbolInformation {
  name: string
  kind: number
  location?: RustLocation
  range?: RustRange
  selectionRange?: RustRange
  children?: RustSymbolInformation[]
  detail?: string
  containerName?: string
}
