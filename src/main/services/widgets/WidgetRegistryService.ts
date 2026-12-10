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
//
// Project-local widgets (W4, WS3-20) come from a live space's
// `.kleron/widgets/<folder>/`. Their entries carry `{ spaceId, trustedHash }`,
// and their trust (`<userData>/widget-trust.json`, never the repo) pins the
// folder's content hash. `verify` re-checks the hash before the protocol serves
// a byte or the dispatcher grants a call; a mismatch revokes the entry, and
// the `onRevoked` listener tells the renderer to ask again.
// =============================================================================

import { app } from 'electron'
import * as path from 'path'
import {
  WIDGET_API_VERSIONS,
  WIDGET_ID_PATTERN,
  type WidgetBackendConfig,
  type WidgetCapability,
  type WidgetManifest,
  type WidgetPermissionGrant
} from '../../../shared/widgets'
import type { SpaceId } from '../../../shared/spaces'
import {
  buildWidgetCsp,
  deriveModelGrants,
  deriveWidgetGrants,
  type WidgetTrustRecord
} from '../../../shared/widgetPolicy'
import { normalizeAllowlist } from '../../../shared/hostAllowlist'
import { JsonFileStore } from '../../store/JsonFileStore'
import { TrustedFolder } from './widgetHash'

type ApprovalMap = Record<string, WidgetPermissionGrant[]>
type TrustMap = Record<string, WidgetTrustRecord>

/** A trusted project-local widget's registry entry (W4). */
export interface ProjectWidgetEntry {
  manifest: WidgetManifest
  spaceId: SpaceId
  /** The real path of its `.kleron/widgets/<folder>/`. */
  dir: string
  trustedHash: string
}

// Not widgetPaths.isValidWidgetId: widgetPaths reads this registry, so the
// registry can't import it back.
function isValidId(id: unknown): id is string {
  return typeof id === 'string' && WIDGET_ID_PATTERN.test(id)
}

class WidgetRegistryService {
  private manifests = new Map<string, WidgetManifest>()
  private projects = new Map<string, { spaceId: SpaceId; folder: TrustedFolder }>()
  private approvals: JsonFileStore<ApprovalMap> | null = null
  private trust: JsonFileStore<TrustMap> | null = null
  private revokedListener: ((id: string) => void) | null = null
  private revokedListeners = new Set<(id: string) => void>()
  private unloadedListeners = new Set<(id: string) => void>()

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
    if (!isValidId(id)) throw new Error(`Invalid widget id: ${JSON.stringify(id)}`)
    this.approvalStore().set(id, [...grants])
  }

  private trustStore(): JsonFileStore<TrustMap> {
    this.trust ??= new JsonFileStore<TrustMap>(
      path.join(app.getPath('userData'), 'widget-trust.json'),
      {},
      {}
    )
    return this.trust
  }

  /** What project widget `id` was trusted with; undefined when never trusted. */
  trustRecord(id: string): WidgetTrustRecord | undefined {
    const value = this.trustStore().get(id) as unknown
    if (!value || typeof value !== 'object') return undefined
    const { hash, grants } = value as Partial<WidgetTrustRecord>
    if (typeof hash !== 'string' || !Array.isArray(grants)) return undefined
    if (!grants.every((g) => typeof g === 'string')) return undefined
    return { hash, grants }
  }

  /** Trust project widget `id`'s folder content `hash` with `grants`. */
  trustProject(id: string, hash: string, grants: readonly WidgetPermissionGrant[]): void {
    if (!isValidId(id)) throw new Error(`Invalid widget id: ${JSON.stringify(id)}`)
    this.trustStore().set(id, { hash, grants: [...grants] })
  }

  /**
   * Replace the registry with the manifests from a discovery pass. Only widgets
   * with a valid id and the current apiVersion are retained — the protocol must
   * never serve, nor the dispatcher grant to, a widget the renderer skipped.
   * Callers pass approved global widgets and trusted project widgets only (see
   * scanWidgets).
   */
  setManifests(
    manifests: readonly WidgetManifest[],
    projects: readonly ProjectWidgetEntry[] = []
  ): void {
    const previousIds = new Set(this.manifests.keys())
    this.manifests.clear()
    this.projects.clear()
    for (const manifest of manifests) {
      if (this.accepts(manifest)) this.manifests.set(manifest.id, manifest)
    }
    for (const entry of projects) {
      if (!this.accepts(entry.manifest)) continue
      this.manifests.set(entry.manifest.id, entry.manifest)
      this.projects.set(entry.manifest.id, {
        spaceId: entry.spaceId,
        folder: new TrustedFolder(entry.dir, entry.trustedHash)
      })
    }
    for (const id of previousIds) {
      if (!this.manifests.has(id)) {
        for (const listener of this.unloadedListeners) listener(id)
      }
    }
  }

  private accepts(manifest: WidgetManifest): boolean {
    if (!isValidId(manifest?.id)) return false
    return (WIDGET_API_VERSIONS as readonly unknown[]).includes(manifest.apiVersion)
  }

  /** A project widget's space and folder; undefined for a global or unknown one. */
  projectOf(id: string): { spaceId: SpaceId; dir: string; trustedHash: string } | undefined {
    const entry = this.projects.get(id)
    return entry
      ? { spaceId: entry.spaceId, dir: entry.folder.dir, trustedHash: entry.folder.trustedHash }
      : undefined
  }

  /**
   * Whether `id` may still be served and granted. Global widgets: whether
   * registered. Project widgets: whether the folder still hashes to what the
   * user trusted. A mismatch revokes the entry and reports it.
   */
  verify(id: string): boolean {
    if (!this.manifests.has(id)) return false
    const project = this.projects.get(id)
    if (!project || project.folder.matches()) return true
    this.manifests.delete(id)
    this.projects.delete(id)
    console.warn('[widgets] project widget changed since it was trusted; revoked', { widgetId: id })
    this.revokedListener?.(id)
    for (const listener of this.revokedListeners) listener(id)
    return false
  }

  /** Called with a project widget's id when `verify` revokes it. */
  onRevoked(listener: ((id: string) => void) | null): void {
    this.revokedListener = listener
  }

  /** Subscribe an additional listener invoked when `verify` revokes a widget. */
  addRevokedListener(listener: (id: string) => void): () => void {
    this.revokedListeners.add(listener)
    return () => this.revokedListeners.delete(listener)
  }

  /** Subscribe a listener invoked when a widget is removed by `setManifests`. */
  addUnloadedListener(listener: (id: string) => void): () => void {
    this.unloadedListeners.add(listener)
    return () => this.unloadedListeners.delete(listener)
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

  /** The built-in model types `id` may read; empty for an unknown or v1 widget. */
  modelGrantsFor(id: string): Set<string> {
    const manifest = this.manifests.get(id)
    return deriveModelGrants(manifest?.permissions, manifest?.apiVersion)
  }

  /**
   * The companion backend config for `id`, only when apiVersion >= 3 and
   * `permissions['backend.process'] === true`.
   */
  backendFor(id: string): WidgetBackendConfig | undefined {
    const manifest = this.manifests.get(id)
    if (!manifest || (manifest.apiVersion ?? 0) < 3) return undefined
    if (manifest.permissions?.['backend.process'] !== true) return undefined
    return manifest.backend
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
