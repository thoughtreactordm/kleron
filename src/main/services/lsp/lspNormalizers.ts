// Pure LSP result shaping for LanguageServerManager / LanguageServerSession:
// read a server's capabilities, normalise completion / location answers into
// the shared shapes, and fold several servers' answers into one.

import type {
  LspCompletionList,
  LspHover,
  LspLocation,
  LspRange,
  LspRequestKind,
  LspServerCapabilities,
  LspSymbolInformation
} from '@shared/lsp'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** `true` and `{ … }` both mean "supported"; `false`/absent mean it is not. */
function supports(provider: unknown): boolean {
  return provider === true || isRecord(provider)
}

export function readCapabilities(result: unknown): LspServerCapabilities {
  const caps = isRecord(result) && isRecord(result.capabilities) ? result.capabilities : {}
  const completion = isRecord(caps.completionProvider) ? caps.completionProvider : null

  return {
    completion: supports(caps.completionProvider),
    completionTriggerCharacters: Array.isArray(completion?.triggerCharacters)
      ? (completion.triggerCharacters as unknown[]).filter(
          (char): char is string => typeof char === 'string'
        )
      : [],
    hover: supports(caps.hoverProvider),
    definition: supports(caps.definitionProvider),
    references: supports(caps.referencesProvider),
    documentSymbols: supports(caps.documentSymbolProvider)
  }
}

// Servers may answer the same question in several shapes, and the renderer should only ever see
// one, so each answer is reduced to a single shape here.

export function normalizeCompletion(result: unknown): LspCompletionList {
  if (Array.isArray(result)) {
    return { isIncomplete: false, items: result as LspCompletionList['items'] }
  }
  if (isRecord(result) && Array.isArray(result.items)) {
    return {
      isIncomplete: typeof result.isIncomplete === 'boolean' ? result.isIncomplete : false,
      items: result.items as LspCompletionList['items']
    }
  }
  return { isIncomplete: false, items: [] }
}

/**
 * `Location`, `LocationLink` and `null` all come back from `textDocument/
 * definition`. A `LocationLink` prefers `targetSelectionRange` — the symbol
 * itself — over `targetRange`, which spans the whole declaration body.
 */
function normalizeLocation(value: unknown): LspLocation | null {
  if (!isRecord(value)) return null

  if (typeof value.uri === 'string' && isRecord(value.range)) {
    return { uri: value.uri, range: value.range as unknown as LspLocation['range'] }
  }

  if (typeof value.targetUri === 'string') {
    const range = value.targetSelectionRange ?? value.targetRange
    if (isRecord(range)) {
      return { uri: value.targetUri, range: range as unknown as LspLocation['range'] }
    }
  }

  return null
}

export function normalizeLocations(result: unknown): LspLocation[] {
  const raw = Array.isArray(result) ? result : result ? [result] : []
  return raw.map(normalizeLocation).filter((loc): loc is LspLocation => loc !== null)
}

// A `.vue` file is open against Volar and typescript-language-server at once (see the hybrid-mode
// note on the manager), so a request can get two answers and the renderer is handed one. Identical
// entries from the overlap are collapsed rather than shown twice.

function dedupeBy<T>(items: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const item of items) {
    const id = key(item)
    if (seen.has(id)) continue
    seen.add(id)
    out.push(item)
  }
  return out
}

const rangeKey = (range: LspRange): string =>
  `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character}`

function mergeCompletions(results: readonly LspCompletionList[]): LspCompletionList {
  return {
    isIncomplete: results.some((list) => list.isIncomplete === true),
    items: dedupeBy(
      results.flatMap((list) => list.items),
      (item) =>
        [
          typeof item.label === 'string' ? item.label : item.label.label,
          item.kind ?? '',
          item.insertText ?? '',
          item.detail ?? ''
        ].join('\u0000')
    )
  }
}

function mergeLocations(results: readonly LspLocation[][]): LspLocation[] {
  return dedupeBy(results.flat(), (location) => `${location.uri}#${rangeKey(location.range)}`)
}

/**
 * Symbol trees are merged at the top level only: collapsing recursively would mean reconciling two
 * servers' views of a symbol's children, and the picker flattens the tree anyway, so a duplicated
 * root is what shows as a duplicate entry.
 */
function mergeSymbols(results: readonly LspSymbolInformation[][]): LspSymbolInformation[] {
  return dedupeBy(results.flat(), (symbol) => {
    const range = symbol.range ?? symbol.location?.range
    return `${symbol.name}\u0000${symbol.kind}\u0000${range ? rangeKey(range) : ''}`
  })
}

export type Answer = { ok: true; value: unknown } | { ok: false; error: string }

/**
 * Folds every server's answer into the one the renderer expects. Hover is first-wins, not merged:
 * the client renders one tooltip, and registry order sets the preference (Volar before tsserver
 * for Vue, since it knows which block the cursor is in).
 */
export function mergeAnswers(kind: LspRequestKind, answers: readonly unknown[]): unknown {
  switch (kind) {
    case 'completion':
      return mergeCompletions(answers as LspCompletionList[])
    case 'hover':
      return (answers as (LspHover | null)[]).find((hover) => hover !== null) ?? null
    case 'definition':
    case 'references':
      return mergeLocations(answers as LspLocation[][])
    case 'documentSymbols':
      return mergeSymbols(answers as LspSymbolInformation[][])
  }
}
