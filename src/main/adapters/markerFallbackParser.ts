import {
  KLERON_MARKER_ALIAS,
  KLERON_MARKER_GRAMMAR,
  isMarkerVerb,
  tryParseNativeJsonToolCall,
  type MarkerDirective,
  type MarkerScanResult,
  type MarkerScanState
} from '../../shared/adapters/markerGrammar'

/**
 * Streaming scanner for the Kleron marker-fallback grammar.
 *
 * Contract (see `src/shared/adapters/markerGrammar.ts`):
 * - Feed chunks as they stream; `state` carries fence/partial-marker state
 *   across calls, so a directive (or fence) split across chunks parses once.
 * - Returns parsed directives plus the chunk text with directives stripped
 *   (`cleanedText`) — what the chat should display.
 * - Directives inside fenced code blocks (``` ``` ```) are ignored, left as-is
 *   in the displayed text.
 * - Both the glyph form (`⟦KLERON:…⟧`) and the ASCII alias (`[[KLERON:…]]`) are
 *   accepted; a directive opened with one form must close with that form's
 *   closer.
 *
 * Robustness notes:
 * - The payload boundary is found by brace-matching the JSON object (string- and
 *   escape-aware), not by scanning for the closer — so a `]]` or `⟧` inside the
 *   JSON can't truncate an ASCII/glyph directive early.
 * - A malformed directive (no `{`, bad JSON, unknown verb, missing closer where
 *   one is required) is left verbatim in `cleanedText` so nothing is dropped.
 */

const FENCE = '```'
const OPEN_GLYPH = KLERON_MARKER_GRAMMAR.open
const CLOSE_GLYPH = KLERON_MARKER_GRAMMAR.close
const OPEN_ASCII = KLERON_MARKER_ALIAS.open
const CLOSE_ASCII = KLERON_MARKER_ALIAS.close

export function initialMarkerScanState(): MarkerScanState {
  return { inFence: false, carry: '' }
}

/** Walk a JSON object from its opening `{`, returning the index just past the
 * matching `}`, or -1 if it is not yet complete in `s`. String/escape-aware. */
function findJsonEnd(s: string, start: number): number {
  let depth = 0
  let inStr = false
  let esc = false
  for (let k = start; k < s.length; k++) {
    const ch = s[k]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') inStr = true
    else if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) return k + 1
  }
  return -1
}

function skipWs(s: string, from: number): number {
  let i = from
  while (i < s.length && /\s/.test(s[i])) i++
  return i
}

/**
 * Length of the trailing run of `buf` that is a non-empty proper prefix of a
 * sentinel we must not split (the fence, and — outside a fence — either opener).
 * That tail is carried to the next chunk rather than displayed, so a sentinel
 * straddling a chunk boundary still matches.
 */
function tailCarryLen(buf: string, inFence: boolean): number {
  const sentinels = inFence ? [FENCE] : [FENCE, OPEN_GLYPH, OPEN_ASCII]
  let best = 0
  for (const s of sentinels) {
    const maxK = Math.min(s.length - 1, buf.length)
    for (let k = maxK; k > best; k--) {
      if (buf.endsWith(s.slice(0, k))) {
        best = k
        break
      }
    }
  }
  return best
}

/** Earliest index of `needle` at/after `from`, or `Infinity` if absent. */
function nextIndex(buf: string, needle: string, from: number): number {
  const i = buf.indexOf(needle, from)
  return i === -1 ? Infinity : i
}

export function scanMarkers(chunk: string, state: MarkerScanState): MarkerScanResult {
  const buf = state.carry + chunk
  let inFence = state.inFence
  let cleaned = ''
  let carry = ''
  const directives: MarkerDirective[] = []
  const n = buf.length
  let i = 0

  while (i < n) {
    const fenceAt = nextIndex(buf, FENCE, i)
    const glyphAt = inFence ? Infinity : nextIndex(buf, OPEN_GLYPH, i)
    const asciiAt = inFence ? Infinity : nextIndex(buf, OPEN_ASCII, i)
    const openAt = Math.min(glyphAt, asciiAt)
    const next = Math.min(fenceAt, openAt)

    if (next === Infinity) {
      // No further sentinel — flush, but hold back a partial-sentinel tail.
      const hold = tailCarryLen(buf.slice(i), inFence)
      cleaned += buf.slice(i, n - hold)
      carry = buf.slice(n - hold)
      i = n
      break
    }

    if (fenceAt <= openAt) {
      // Fence toggle wins — fences stay in the displayed text.
      cleaned += buf.slice(i, fenceAt + FENCE.length)
      inFence = !inFence
      i = fenceAt + FENCE.length
      continue
    }

    // An opener is next. Emit the text before it, then try to parse a directive.
    const ascii = asciiAt < glyphAt
    const openTok = ascii ? OPEN_ASCII : OPEN_GLYPH
    const closeTok = ascii ? CLOSE_ASCII : CLOSE_GLYPH
    cleaned += buf.slice(i, openAt)

    const contentStart = openAt + openTok.length
    const braceAt = buf.indexOf('{', contentStart)
    const jsonEnd = braceAt === -1 ? -1 : findJsonEnd(buf, braceAt)
    const afterJson = jsonEnd === -1 ? -1 : skipWs(buf, jsonEnd)
    const closes = afterJson !== -1 && buf.startsWith(closeTok, afterJson)

    if (!closes) {
      // Not yet a complete directive. If the rest of `buf` could still be the
      // head of one (no later opener/fence has appeared because this branch only
      // runs when an opener is next), carry from the opener for the next chunk.
      // Otherwise it is malformed — keep the opener verbatim and move past it.
      const incomplete = braceAt === -1 || jsonEnd === -1 || afterJson >= n
      if (incomplete) {
        carry = buf.slice(openAt)
        i = n
        break
      }
      cleaned += openTok
      i = contentStart
      continue
    }

    const verb = buf.slice(contentStart, braceAt).trim()
    const raw = buf.slice(openAt, afterJson + closeTok.length)
    let payload: unknown
    try {
      payload = JSON.parse(buf.slice(braceAt, jsonEnd))
    } catch {
      // the model wrote malformed marker JSON; the marker is passed through as text below
      payload = undefined
    }

    if (payload === undefined || payload === null || !isMarkerVerb(verb)) {
      cleaned += raw // malformed — surface it rather than swallow it
    } else {
      directives.push({
        verb,
        payload: payload as MarkerDirective['payload'],
        raw,
        start: cleaned.length,
        end: cleaned.length
      })
    }
    i = afterJson + closeTok.length
  }

  return { directives, cleanedText: cleaned, state: { inFence, carry } }
}

/**
 * Flush residual carry at end of stream. An unterminated marker or a dangling
 * partial-sentinel tail is just text once no more chunks are coming, so the
 * caller should append this to the displayed output. Resets the carry.
 */
export function flushMarkerScan(state: MarkerScanState): string {
  const rest = state.carry
  state.carry = ''
  return rest
}

// ---------------------------------------------------------------------------
// Native JSON tool-call fallback
// ---------------------------------------------------------------------------

/**
 * Post-stream fallback: scan the full response text for JSON objects that match
 * native tool-call shapes (OpenAI-style function calls). Called only when the
 * streaming marker scanner found no `⟦KLERON:…⟧` directives — "meets small
 * models where they are" by recognizing the JSON format they're trained on.
 *
 * Handles both bare inline JSON and JSON inside fenced code blocks.
 * Not streaming-aware — operates on the complete response text.
 */
export function scanNativeJsonToolCalls(text: string): {
  directives: MarkerDirective[]
  cleanedText: string
} {
  const directives: MarkerDirective[] = []
  const strips: [number, number][] = []
  let i = 0

  while (i < text.length) {
    if (text[i] !== '{') {
      i++
      continue
    }

    const end = findJsonEnd(text, i)
    if (end === -1) {
      i++
      continue
    }

    let obj: unknown
    try {
      obj = JSON.parse(text.slice(i, end))
    } catch {
      // a brace span in prose that isn't JSON; scanning every `{`, so no log
      i++
      continue
    }

    const result = tryParseNativeJsonToolCall(obj)
    if (!result) {
      i = end
      continue
    }

    directives.push({
      verb: result.verb,
      payload: result.payload as MarkerDirective['payload'],
      raw: text.slice(i, end),
      start: i,
      end
    })
    strips.push([i, end])
    i = end
  }

  let cleaned = text
  for (let j = strips.length - 1; j >= 0; j--) {
    cleaned = cleaned.slice(0, strips[j][0]) + cleaned.slice(strips[j][1])
  }

  return { directives, cleanedText: cleaned }
}
