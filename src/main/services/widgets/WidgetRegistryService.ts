// =============================================================================
// WidgetRegistryService — main-process source of truth for discovered widgets.
// =============================================================================
// The renderer decides what to *instantiate*, but the privileged surfaces —
// the `kleron-widget://` protocol (CSP) and the capability dispatcher (grants) —
// run in main and need each widget's manifest keyed by id. Discovery
// (widgetHandlers.ts) populates this registry as it scans; the protocol and
// dispatcher read from it. Grants are deny-by-default and derived purely from
// `manifest.permissions`.
// =============================================================================

import {
  WIDGET_API_VERSION,
  type WidgetCapability,
  type WidgetManifest
} from '../../../shared/widgets'
import { buildWidgetCsp, deriveWidgetGrants } from '../../../shared/widgetPolicy'
import { normalizeAllowlist } from '../artifacts/artifactNetworkPolicy'
import { isValidWidgetId } from './widgetPaths'

class WidgetRegistryService {
  private manifests = new Map<string, WidgetManifest>()

  /**
   * Replace the registry with the manifests from a discovery pass. Only widgets
   * with a valid id and the current apiVersion are retained — the protocol must
   * never serve, nor the dispatcher grant to, a widget the renderer skipped.
   */
  setManifests(manifests: readonly WidgetManifest[]): void {
    this.manifests.clear()
    for (const manifest of manifests) {
      if (!isValidWidgetId(manifest?.id)) continue
      if (manifest.apiVersion !== WIDGET_API_VERSION) continue
      this.manifests.set(manifest.id, manifest)
    }
  }

  get(id: string): WidgetManifest | undefined {
    return this.manifests.get(id)
  }

  has(id: string): boolean {
    return this.manifests.has(id)
  }

  /**
   * The capabilities `id` may invoke through the dispatcher. Derived from
   * permissions; an unknown widget grants nothing.
   */
  grantsFor(id: string): Set<WidgetCapability> {
    return deriveWidgetGrants(this.manifests.get(id)?.permissions)
  }

  /**
   * Content-Security-Policy for the widget's served responses. Deny-by-default:
   * everything comes from the widget's own origin; remote egress is limited to
   * the hosts the manifest declares in `permissions.network`.
   */
  cspFor(id: string): string {
    const hosts = normalizeAllowlist(this.manifests.get(id)?.permissions?.network ?? [])
    return buildWidgetCsp(hosts)
  }
}

export const widgetRegistry = new WidgetRegistryService()
