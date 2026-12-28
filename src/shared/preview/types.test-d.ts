// Type-level drift guard for SelectedElement in ./types.ts, checked by `tsc --noEmit` with no
// runtime output. If it fails, SelectedElement has drifted from the charter §3.4 reference below.
// Update the reference only in lockstep with a charter change, never to silence the error.

import type { A11ySnapshot, SelectedElement } from './types'

/**
 * Charter §3.4 reference shape. Hand-typed; do not import from ./types so
 * a typo or rename in types.ts cannot accidentally satisfy this assertion.
 */
interface SelectedElementReference {
  backendNodeId: number
  domPath: string
  source: {
    file: string
    line: number
    column: number
    componentName?: string
  } | null
  boundingBox: { x: number; y: number; width: number; height: number }
  screenshotDataUri?: string
  outerHTML?: string
  sourceSnippet?: string
  accessibilityNode?: A11ySnapshot
  computedStyles?: Record<string, string>
  matchedTokens?: string[]
  permissionTier: 'copy' | 'styles' | 'markup' | 'data' | 'logic' | 'architecture'
}

// Bidirectional structural-equality assertion. Standard ts-toolbelt-style
// trick: TypeScript reduces conditional types lazily, so wrapping both sides
// in identical generic functions exposes any structural divergence.
type AssertEqual<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

// If this constant fails to type-check, SelectedElement has drifted.
const _selectedElementShapeLock: AssertEqual<SelectedElement, SelectedElementReference> = true
void _selectedElementShapeLock
