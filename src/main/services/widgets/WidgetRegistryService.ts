// =============================================================================
// WidgetRegistryService — main-process source of truth for discovered widgets.
// =============================================================================
// The renderer decides what to *instantiate*, but the privileged surfaces —
// the `kleron-widget://` protocol (CSP) and the capability dispatcher (grants) —
// run in main and need each widget's manifest keyed by id. Discovery
// (widgetHandlers.ts) populates this registry as it scans; the protocol and
// dispatcher read from it. Grants are deny-by-default and derived purely from
// `manifest.permissions`.
//
// It also keeps the user's approvals (W5): the permission grants each widget
// was approved with, in `<userData>/widget-approvals.json`. That file sits with
// the app's own state, never under `~/.kleron/widgets/`, so dropping a widget
// folder in can't approve it.
// =============================================================================

import { app } from 'electron'
import * as path from 'path'
import {
  WIDGET_API_VERSIONS,
  type WidgetCapability,
  type WidgetManifest,
  type WidgetPermissionGrant
} from '../../../shared/widgets'
import { buildWidgetCsp, deriveModelGrants, deriveWidgetGrants } from '../../../shared/widgetPolicy'
import { normalizeAllowlist } from '../../../shared/hostAllowlist'
import { JsonFileStore } from '../../store/JsonFileStore'
import { isValidWidgetId } from './widgetPaths'

type ApprovalMap = Record<string, WidgetPermissionGrant[]>

class WidgetRegistryService {
  private manifests = new Map<string, WidgetManifest>()
  private approvals: JsonFileStore<ApprovalMap> | null = null

  private approvalStore(): JsonFileStore<ApprovalMap> {
    this.approvals ??= new JsonFileStore<ApprovalMap>(
      path.join(app.getPath('userData'), 'widget-approvals.json'),
      {},
      {}
    )
    return this.approvals
  }

  /** The grants `id` was last approved with; undefined when never approved. */
  approvedPermissions(id: string): WidgetPermissionGrant[] | undefined {
    const value = this.approvalStore().get(id)
    return Array.isArray(value) && value.every((g) => typeof g === 'string')
      ? (value as WidgetPermissionGrant[])
      : undefined
  }

  /** Record the user's approval of `grants` for `id`. */
  approve(id: string, grants: readonly WidgetPermissionGrant[]): void {
    if (!isValidWidgetId(id)) throw new Error(`Invalid widget id: ${JSON.stringify(id)}`)
    this.approvalStore().set(id, [...grants])
  }

  /**
   * Replace the registry with the manifests from a discovery pass. Only widgets
   * with a valid id and the current apiVersion are retained — the protocol must
   * never serve, nor the dispatcher grant to, a widget the renderer skipped.
   * Callers pass approved widgets only (see scanWidgets).
   */
  setManifests(manifests: readonly WidgetManifest[]): void {
    this.manifests.clear()
    for (const manifest of manifests) {
      if (!isValidWidgetId(manifest?.id)) continue
      if (!(WIDGET_API_VERSIONS as readonly unknown[]).includes(manifest.apiVersion)) continue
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
    const manifest = this.manifests.get(id)
    return deriveWidgetGrants(manifest?.permissions, manifest?.apiVersion)
  }

  /** The model type ids `id` may read and write; empty for an unknown or v1 widget. */
  modelGrantsFor(id: string): { read: Set<string>; write: Set<string> } {
    const manifest = this.manifests.get(id)
    return deriveModelGrants(manifest?.permissions, manifest?.apiVersion)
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
