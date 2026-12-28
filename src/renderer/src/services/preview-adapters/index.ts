// Framework adapter seam: keep the store, composable and IPC framework-agnostic, so framework
// logic lives only in adapters. Adapters register explicitly via initPreviewAdapters(), not module
// side effects, because bundlers may tree-shake unused modules.

import type { SelectedElement } from '@shared/preview/types'
import { vuePreviewAdapter } from './vue'

/**
 * A source binding's non-null shape — the `| null` is peeled at the seam
 * boundary because `null` source means "no editable target anywhere in this
 * subtree", and no adapter can usefully speak to that case.
 */
export type SourceBinding = NonNullable<SelectedElement['source']>

/**
 * Adapter contract: resolveComponentName is async so future adapters can read SFC or JSX files off
 * disk without a contract bump. Astro and React adapters are added at v1.5 as additive
 * registrations.
 */
export interface PreviewFrameworkAdapter {
  /** Stable identifier. Used only for logging and adapter-registry debugging. */
  readonly framework: 'vue' | 'astro' | 'react'

  /**
   * Cheap predicate. Non-exclusive: several adapters may return true for one source, and the
   * registry tries them in registration order and takes the first non-null name.
   */
  canHandle(source: SourceBinding): boolean

  /**
   * Derive a human-readable component name for the binding. Return null to
   * defer to the next adapter (or, if no adapter resolves, to the bare
   * file-path fallback in the UI).
   */
  resolveComponentName(source: SourceBinding): Promise<string | null>
}

// Module-scoped registry, not a Pinia store: adapters have no reactive state, and this keeps the
// seam free of Vue coupling.

const adapters: PreviewFrameworkAdapter[] = []

/**
 * Register an adapter. Safe to call multiple times with the same adapter —
 * duplicate entries are deduped by reference so hot-reload re-runs don't
 * multiply the registry.
 */
export function registerPreviewAdapter(adapter: PreviewFrameworkAdapter): void {
  if (adapters.includes(adapter)) return
  adapters.push(adapter)
}

/**
 * Clear the registry. Exposed for tests and HMR; production code should
 * never call this.
 */
export function clearPreviewAdapters(): void {
  adapters.length = 0
}

/**
 * Returns the registered adapters as a read-only type over the live array, not a copy. Useful for
 * diagnostics and the 'no adapter claimed this source' UI state.
 */
export function listPreviewAdapters(): readonly PreviewFrameworkAdapter[] {
  return adapters
}

/**
 * Resolves a component name: source.componentName wins if the plugin set it, then the first
 * adapter whose canHandle() is true and returns a non-null name. Returns null when none does, and
 * the UI falls back to the bare file path.
 */
export async function resolveComponentName(source: SourceBinding): Promise<string | null> {
  if (source.componentName) return source.componentName
  for (const adapter of adapters) {
    if (!adapter.canHandle(source)) continue
    const name = await adapter.resolveComponentName(source)
    if (name) return name
  }
  return null
}

/**
 * Returns the element with source.componentName filled in by the adapter seam, for the
 * usePreview.ts store bridge. Returns the same element unchanged when source is null or
 * componentName is already set.
 */
export async function enrichSelectedElement(element: SelectedElement): Promise<SelectedElement> {
  if (!element.source) return element
  if (element.source.componentName) return element
  const name = await resolveComponentName(element.source)
  if (!name) return element
  return {
    ...element,
    source: { ...element.source, componentName: name }
  }
}

/**
 * Registers the v1.0 adapter set (Vue only). Call once during renderer bootstrap; repeat calls are
 * no-ops because registerPreviewAdapter dedupes. Astro and React adapters are added here at v1.5.
 */
export function initPreviewAdapters(): void {
  registerPreviewAdapter(vuePreviewAdapter)
}
