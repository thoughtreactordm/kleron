import type { MarkerScanResult, MarkerScanState } from '../../shared/adapters/markerGrammar'

/**
 * Streaming scanner for the Kleron marker-fallback grammar.
 *
 * Contract (see `src/shared/adapters/markerGrammar.ts`):
 * - Feed chunks as they stream; `state` carries fence/partial-marker state
 *   across calls.
 * - Returns parsed directives plus the chunk text with directives stripped.
 * - Directives inside fenced code blocks are ignored.
 *
 * Implementation ships with the Ollama adapter phase.
 */
export function scanMarkers(chunk: string, state: MarkerScanState): MarkerScanResult {
  void chunk
  void state
  throw new Error('Marker fallback ships with the Ollama adapter phase')
}

export function initialMarkerScanState(): MarkerScanState {
  return { inFence: false, carry: '' }
}
