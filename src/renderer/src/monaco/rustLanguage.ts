import * as monaco from 'monaco-editor'
import type {
  RustCompletionItem,
  RustDiagnosticsPayload,
  RustDocumentPositionRequest,
  RustHover,
  RustLocation,
  RustRange,
  RustSymbolInformation,
  RustTextDocument
} from '@shared/rustLanguage'

const RUST_MARKER_OWNER = 'rust-analyzer'
const CHANGE_DEBOUNCE_MS = 250

let registered = false
const modelDisposables = new Map<string, monaco.IDisposable[]>()
const pendingDiagnostics = new Map<string, RustDiagnosticsPayload['diagnostics']>()

function isRustFileModel(model: monaco.editor.ITextModel): boolean {
  return model.getLanguageId() === 'rust' && model.uri.scheme === 'file'
}

function documentForModel(model: monaco.editor.ITextModel): RustTextDocument {
  return {
    uri: model.uri.toString(),
    filePath: model.uri.fsPath,
    text: model.getValue(),
    version: model.getVersionId()
  }
}

function toLspPosition(position: monaco.Position): { line: number; character: number } {
  return {
    line: position.lineNumber - 1,
    character: position.column - 1
  }
}

function toMonacoRange(range: RustRange): monaco.Range {
  return new monaco.Range(
    range.start.line + 1,
    range.start.character + 1,
    range.end.line + 1,
    range.end.character + 1
  )
}

function labelText(label: RustCompletionItem['label']): string {
  return typeof label === 'string' ? label : label.label
}

function flattenMarkup(value: unknown): string {
  if (!value) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(flattenMarkup).filter(Boolean).join('\n\n')
  if (typeof value !== 'object') return String(value)

  const record = value as Record<string, unknown>
  if (typeof record.value === 'string') {
    if (typeof record.language === 'string') {
      return `\`\`\`${record.language}\n${record.value}\n\`\`\``
    }
    return record.value
  }

  return ''
}

function completionKind(kind: number | undefined): monaco.languages.CompletionItemKind {
  switch (kind) {
    case 1:
      return monaco.languages.CompletionItemKind.Text
    case 2:
      return monaco.languages.CompletionItemKind.Method
    case 3:
      return monaco.languages.CompletionItemKind.Function
    case 4:
      return monaco.languages.CompletionItemKind.Constructor
    case 5:
      return monaco.languages.CompletionItemKind.Field
    case 6:
      return monaco.languages.CompletionItemKind.Variable
    case 7:
      return monaco.languages.CompletionItemKind.Class
    case 8:
      return monaco.languages.CompletionItemKind.Interface
    case 9:
      return monaco.languages.CompletionItemKind.Module
    case 10:
      return monaco.languages.CompletionItemKind.Property
    case 11:
      return monaco.languages.CompletionItemKind.Unit
    case 12:
      return monaco.languages.CompletionItemKind.Value
    case 13:
      return monaco.languages.CompletionItemKind.Enum
    case 14:
      return monaco.languages.CompletionItemKind.Keyword
    case 15:
      return monaco.languages.CompletionItemKind.Snippet
    case 16:
      return monaco.languages.CompletionItemKind.Color
    case 17:
      return monaco.languages.CompletionItemKind.File
    case 18:
      return monaco.languages.CompletionItemKind.Reference
    case 19:
      return monaco.languages.CompletionItemKind.Folder
    case 20:
      return monaco.languages.CompletionItemKind.EnumMember
    case 21:
      return monaco.languages.CompletionItemKind.Constant
    case 22:
      return monaco.languages.CompletionItemKind.Struct
    case 23:
      return monaco.languages.CompletionItemKind.Event
    case 24:
      return monaco.languages.CompletionItemKind.Operator
    case 25:
      return monaco.languages.CompletionItemKind.TypeParameter
    default:
      return monaco.languages.CompletionItemKind.Text
  }
}

function symbolKind(kind: number): monaco.languages.SymbolKind {
  switch (kind) {
    case 1:
      return monaco.languages.SymbolKind.File
    case 2:
      return monaco.languages.SymbolKind.Module
    case 3:
      return monaco.languages.SymbolKind.Namespace
    case 4:
      return monaco.languages.SymbolKind.Package
    case 5:
      return monaco.languages.SymbolKind.Class
    case 6:
      return monaco.languages.SymbolKind.Method
    case 7:
      return monaco.languages.SymbolKind.Property
    case 8:
      return monaco.languages.SymbolKind.Field
    case 9:
      return monaco.languages.SymbolKind.Constructor
    case 10:
      return monaco.languages.SymbolKind.Enum
    case 11:
      return monaco.languages.SymbolKind.Interface
    case 12:
      return monaco.languages.SymbolKind.Function
    case 13:
      return monaco.languages.SymbolKind.Variable
    case 14:
      return monaco.languages.SymbolKind.Constant
    case 15:
      return monaco.languages.SymbolKind.String
    case 16:
      return monaco.languages.SymbolKind.Number
    case 17:
      return monaco.languages.SymbolKind.Boolean
    case 18:
      return monaco.languages.SymbolKind.Array
    case 19:
      return monaco.languages.SymbolKind.Object
    case 20:
      return monaco.languages.SymbolKind.Key
    case 21:
      return monaco.languages.SymbolKind.Null
    case 22:
      return monaco.languages.SymbolKind.EnumMember
    case 23:
      return monaco.languages.SymbolKind.Struct
    case 24:
      return monaco.languages.SymbolKind.Event
    case 25:
      return monaco.languages.SymbolKind.Operator
    case 26:
      return monaco.languages.SymbolKind.TypeParameter
    default:
      return monaco.languages.SymbolKind.Object
  }
}

function diagnosticSeverity(severity: number | undefined): monaco.MarkerSeverity {
  switch (severity) {
    case 1:
      return monaco.MarkerSeverity.Error
    case 2:
      return monaco.MarkerSeverity.Warning
    case 3:
      return monaco.MarkerSeverity.Info
    case 4:
      return monaco.MarkerSeverity.Hint
    default:
      return monaco.MarkerSeverity.Info
  }
}

function defaultCompletionRange(
  model: monaco.editor.ITextModel,
  position: monaco.Position
): monaco.Range {
  const word = model.getWordUntilPosition(position)
  return new monaco.Range(
    position.lineNumber,
    word.startColumn,
    position.lineNumber,
    word.endColumn
  )
}

function completionRange(
  item: RustCompletionItem,
  fallback: monaco.Range
): monaco.IRange | monaco.languages.CompletionItemRanges {
  const edit = item.textEdit
  if (!edit) return fallback

  if ('range' in edit) return toMonacoRange(edit.range)
  return {
    insert: toMonacoRange(edit.insert),
    replace: toMonacoRange(edit.replace)
  }
}

function completionInsertText(item: RustCompletionItem): string {
  if (item.textEdit) return item.textEdit.newText
  return item.insertText ?? labelText(item.label)
}

function toCompletionItem(
  item: RustCompletionItem,
  fallbackRange: monaco.Range
): monaco.languages.CompletionItem {
  const documentation = flattenMarkup(item.documentation)
  return {
    label: item.label,
    kind: completionKind(item.kind),
    detail: item.detail,
    documentation: documentation ? { value: documentation } : undefined,
    sortText: item.sortText,
    filterText: item.filterText,
    insertText: completionInsertText(item),
    insertTextRules:
      item.insertTextFormat === 2
        ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
        : undefined,
    range: completionRange(item, fallbackRange),
    additionalTextEdits: item.additionalTextEdits?.map((edit) => ({
      range: toMonacoRange(edit.range),
      text: edit.newText
    })),
    commitCharacters: item.commitCharacters,
    tags: item.deprecated ? [monaco.languages.CompletionItemTag.Deprecated] : undefined,
    preselect: item.preselect
  }
}

function requestForModel(
  model: monaco.editor.ITextModel,
  position: monaco.Position
): RustDocumentPositionRequest {
  return {
    document: documentForModel(model),
    position: toLspPosition(position)
  }
}

function toLocations(locations: RustLocation[]): monaco.languages.Location[] {
  return locations.map((location) => ({
    uri: monaco.Uri.parse(location.uri),
    range: toMonacoRange(location.range)
  }))
}

function toDocumentSymbol(symbol: RustSymbolInformation): monaco.languages.DocumentSymbol | null {
  const range = symbol.range ?? symbol.location?.range
  const selectionRange = symbol.selectionRange ?? range
  if (!range || !selectionRange) return null

  return {
    name: symbol.name,
    detail: symbol.detail ?? symbol.containerName ?? '',
    kind: symbolKind(symbol.kind),
    tags: [],
    range: toMonacoRange(range),
    selectionRange: toMonacoRange(selectionRange),
    children: symbol.children
      ?.map(toDocumentSymbol)
      .filter((child): child is monaco.languages.DocumentSymbol => child !== null)
  }
}

function hoverContents(hover: RustHover | null): monaco.IMarkdownString[] {
  if (!hover) return []
  const content = flattenMarkup(hover.contents)
  return content ? [{ value: content }] : []
}

function applyDiagnostics(payload: RustDiagnosticsPayload): void {
  pendingDiagnostics.set(payload.uri, payload.diagnostics)
  const model = monaco.editor.getModel(monaco.Uri.parse(payload.uri))
  if (!model) return

  monaco.editor.setModelMarkers(
    model,
    RUST_MARKER_OWNER,
    payload.diagnostics.map((diagnostic) => ({
      ...toMonacoRange(diagnostic.range),
      severity: diagnosticSeverity(diagnostic.severity),
      source: diagnostic.source ?? 'rust-analyzer',
      code: diagnostic.code === undefined ? undefined : String(diagnostic.code),
      message: diagnostic.message
    }))
  )
}

function attachRustModel(model: monaco.editor.ITextModel): void {
  if (!isRustFileModel(model)) return

  const uri = model.uri.toString()
  if (modelDisposables.has(uri)) return

  let changeTimer: ReturnType<typeof setTimeout> | null = null

  const sendChange = (): void => {
    void window.api.rustChangeDocument(documentForModel(model))
  }

  void window.api.rustOpenDocument(documentForModel(model))

  const disposables: monaco.IDisposable[] = [
    model.onDidChangeContent(() => {
      if (changeTimer !== null) clearTimeout(changeTimer)
      changeTimer = setTimeout(() => {
        changeTimer = null
        sendChange()
      }, CHANGE_DEBOUNCE_MS)
    }),
    model.onWillDispose(() => {
      if (changeTimer !== null) clearTimeout(changeTimer)
      modelDisposables.get(uri)?.forEach((disposable) => disposable.dispose())
      modelDisposables.delete(uri)
      pendingDiagnostics.delete(uri)
      monaco.editor.setModelMarkers(model, RUST_MARKER_OWNER, [])
      void window.api.rustCloseDocument(uri)
    })
  ]

  modelDisposables.set(uri, disposables)

  const diagnostics = pendingDiagnostics.get(uri)
  if (diagnostics) applyDiagnostics({ uri, diagnostics })
}

export async function formatRustCode(source: string, filePath?: string): Promise<string> {
  if (!filePath) return source
  const result = await window.api.rustFormat(source, filePath)
  if (!result.ok) {
    console.warn('[rustLanguage] rustfmt failed:', result.error)
    return source
  }
  return result.code
}

export async function formatRustEditorContent(
  editor: monaco.editor.IStandaloneCodeEditor
): Promise<void> {
  const model = editor.getModel()
  if (!model) return

  const formatted = await formatRustCode(model.getValue(), model.uri.fsPath)
  if (formatted === model.getValue()) return

  editor.pushUndoStop()
  model.pushEditOperations(
    [],
    [{ range: model.getFullModelRange(), text: formatted, forceMoveMarkers: true }],
    () => null
  )
  editor.pushUndoStop()
}

export function registerRustLanguageSupport(): void {
  if (registered) return
  registered = true

  monaco.languages.registerDocumentFormattingEditProvider('rust', {
    async provideDocumentFormattingEdits(model, _options, token) {
      if (token.isCancellationRequested || !isRustFileModel(model)) return []
      const result = await window.api.rustFormat(model.getValue(), model.uri.fsPath)
      if (token.isCancellationRequested || !result.ok || result.code === model.getValue()) return []
      return [{ range: model.getFullModelRange(), text: result.code }]
    }
  })

  monaco.languages.registerCompletionItemProvider('rust', {
    triggerCharacters: ['.', ':', '<', '"', "'", '/', '#'],
    async provideCompletionItems(model, position, _context, token) {
      if (!isRustFileModel(model)) return { suggestions: [] }
      const result = await window.api.rustCompletion(requestForModel(model, position))
      if (token.isCancellationRequested || !result.ok) return { suggestions: [] }
      const fallbackRange = defaultCompletionRange(model, position)
      return {
        incomplete: result.result.isIncomplete,
        suggestions: result.result.items.map((item) => toCompletionItem(item, fallbackRange))
      }
    }
  })

  monaco.languages.registerHoverProvider('rust', {
    async provideHover(model, position, token) {
      if (!isRustFileModel(model)) return null
      const result = await window.api.rustHover(requestForModel(model, position))
      if (token.isCancellationRequested || !result.ok) return null
      const contents = hoverContents(result.result)
      if (contents.length === 0) return null
      return {
        contents,
        range: result.result?.range ? toMonacoRange(result.result.range) : undefined
      }
    }
  })

  monaco.languages.registerDefinitionProvider('rust', {
    async provideDefinition(model, position, token) {
      if (!isRustFileModel(model)) return []
      const result = await window.api.rustDefinition(requestForModel(model, position))
      if (token.isCancellationRequested || !result.ok) return []
      return toLocations(result.result)
    }
  })

  monaco.languages.registerReferenceProvider('rust', {
    async provideReferences(model, position, _context, token) {
      if (!isRustFileModel(model)) return []
      const result = await window.api.rustReferences(requestForModel(model, position))
      if (token.isCancellationRequested || !result.ok) return []
      return toLocations(result.result)
    }
  })

  monaco.languages.registerDocumentSymbolProvider('rust', {
    async provideDocumentSymbols(model, token) {
      if (!isRustFileModel(model)) return []
      const result = await window.api.rustDocumentSymbols({ document: documentForModel(model) })
      if (token.isCancellationRequested || !result.ok) return []
      return result.result
        .map(toDocumentSymbol)
        .filter((symbol): symbol is monaco.languages.DocumentSymbol => symbol !== null)
    }
  })

  window.api.onRustDiagnostics(applyDiagnostics)
  monaco.editor.getModels().forEach(attachRustModel)
  monaco.editor.onDidCreateModel(attachRustModel)
}
