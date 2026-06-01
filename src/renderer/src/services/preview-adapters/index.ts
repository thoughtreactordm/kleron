// =============================================================================
// Phase X — Builder Mode — Framework adapter seam (WS-C)
// =============================================================================
// The only place Vue-specific (or Astro-specific, or React-specific) logic
// is permitted to live on the renderer side of WS-C. The store, the
// composable, and the IPC layer MUST remain framework-agnostic — reviewers
// should block any PR that threads a framework import into those files.
//
// # Why this seam exists
//
// Charter §6.4 and §8c lock in framework-agnostic from day one. Phase X v1.0
// ships the Vue/Vite adapter only, but the seam must be shaped so Astro and
// React adapters can land at v1.5 as additive registrations — not by
// rewriting the picker path.
//
// # What an adapter does
//
// Given a `SelectedElement.source` emitted by the vite-plugin-source-map
// plugin, an adapter fills in the human-readable `componentName` that the
// picker HUD and downstream handoff payloads want to show. The plugin may
// already populate `componentName` in its emitted attribute (Vue SFC
// parsing case) — when it does, the adapter is a no-op passthrough. When it
// doesn't (plain path-based lookup), the adapter derives the name from the
// file path using framework conventions.
//
// Adapter resolution is **additive** — `resolveComponentName()` returns the
// first non-null answer from the registered adapters, or `null` if nothing
// claims the source. A null result is not an error; the UI just falls back
// to showing the bare file path.
//
// # Registration
//
// Adapters register themselves via `registerBuilderAdapter()`. The Vue
// adapter in `./vue.ts` is registered explicitly by `initBuilderAdapters()`
// — we don't rely on module-side-effect registration because bundlers may
// tree-shake unused modules and we want registration to be a deliberate,
// greppable call site.
//
// References:
//   - WS-C — CDP Bridge & Selection Store §Framework-agnostic from day one
//   - Phase X Charter §6.4, §8c (framework-agnostic plugin contract)
// =============================================================================

import type { SelectedElement } from '@shared/builder/types'
import { vueBuilderAdapter } from './vue'

/**
 * A source binding's non-null shape — the `| null` is peeled at the seam
 * boundary because `null` source means "no editable target anywhere in this
 * subtree", and no adapter can usefully speak to that case.
 */
export type SourceBinding = NonNullable<SelectedElement['source']>

/**
 * Framework adapter contract. Ships with `framework: 'vue'` at v1.0; the
 * shape is stable for Astro and React adapters to slot in at v1.5 without
 * touching the core seam.
 *
 * `resolveComponentName` is async even for the trivial path-based lookup
 * so future adapters that need to read an SFC / JSX file off disk can
 * slot in without a contract bump.
 */
export interface BuilderFrameworkAdapter {
  /** Stable identifier. Used only for logging and adapter-registry debugging. */
  readonly framework: 'vue' | 'astro' | 'react'

  /**
   * Cheap predicate — should return true when this adapter wants a chance
   * to resolve the given binding. Non-exclusive: multiple adapters may
   * return true for the same source; the registry tries them in
   * registration order and takes the first non-null answer.
   */
  canHandle(source: SourceBinding): boolean

  /**
   * Derive a human-readable component name for the binding. Return null to
   * defer to the next adapter (or, if no adapter resolves, to the bare
   * file-path fallback in the UI).
   */
  resolveComponentName(source: SourceBinding): Promise<string | null>
}

// -----------------------------------------------------------------------------
// Registry — module-scoped; intentionally not a Pinia store because adapters
// have no reactive state and this avoids coupling the seam to Vue.
// -----------------------------------------------------------------------------

const adapters: BuilderFrameworkAdapter[] = []

/**
 * Register an adapter. Safe to call multiple times with the same adapter —
 * duplicate entries are deduped by reference so hot-reload re-runs don't
 * multiply the registry.
 */
export function registerBuilderAdapter(adapter: BuilderFrameworkAdapter): void {
  if (adapters.includes(adapter)) return
  adapters.push(adapter)
}

/**
 * Clear the registry. Exposed for tests and HMR; production code should
 * never call this.
 */
export function clearBuilderAdapters(): void {
  adapters.length = 0
}

/**
 * Snapshot of currently registered adapters. Useful for diagnostics /
 * the "no adapter claimed this source" UI state.
 */
export function listBuilderAdapters(): readonly BuilderFrameworkAdapter[] {
  return adapters
}

// -----------------------------------------------------------------------------
// Resolution
// -----------------------------------------------------------------------------

/**
 * Resolve a component name for a source binding via the registered adapters.
 *
 * Order of precedence:
 *   1. `source.componentName` if the plugin already populated it — the
 *      plugin is always more authoritative than any post-hoc path lookup.
 *   2. First adapter whose `canHandle()` returns true and `resolveComponentName()`
 *      returns a non-null string.
 *   3. `null` — the UI falls back to showing the bare file path.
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
 * Convenience: clone a `SelectedElement` with its `source.componentName`
 * filled in by the adapter seam. Used by the store bridge in
 * `useBuilder.ts` so the rest of the renderer never has to think about
 * adapter lookup.
 *
 * Returns the original element unchanged if `source` is null or the
 * existing `componentName` is already populated.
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

// -----------------------------------------------------------------------------
// Initialisation
// -----------------------------------------------------------------------------

/**
 * Register the v1.0 adapter set (Vue only). Call once during renderer
 * bootstrap — `main.ts` or the `useBuilder()` composable are the natural
 * spots. Calling multiple times is a no-op thanks to the dedupe in
 * `registerBuilderAdapter`.
 *
 * Astro / React adapters at v1.5 land here as additional registrations;
 * the rest of this file does not change.
 */
export function initBuilderAdapters(): void {
  registerBuilderAdapter(vueBuilderAdapter)
}
