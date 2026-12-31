// The privileged `kleron-artifact://` scheme. The id is the URL host, which Chromium lowercases,
// so artifact ids must be lowercase.
import { protocol, type Session } from 'electron'
import { ARTIFACT_ID_PATTERN, ARTIFACT_SCHEME } from '../../../shared/artifacts'
import {
  artifactStoreService,
  parseVersionRef,
  type ArtifactStoreService
} from './ArtifactStoreService'
import { createRepeatCollapser, serializeError } from '../../../shared/diagnostics'
import { recordDiagnostic } from '../../diagnostics/record'
import { buildArtifactCsp } from './artifactNetworkPolicy'

export interface ArtifactProtocolOptions {
  /**
   * When set, HTML artifact responses carry a `Content-Security-Policy` built from this allowlist
   * on every request. Used on the default session (which cannot attach a second `webRequest`
   * listener alongside `widgetProtocol`); partitioned `artifact:<id>` sessions omit this so
   * `applyArtifactNetworkPolicy` remains the sole enforcer and keeps reporting `onBlocked`.
   */
  getHtmlCspAllowlist?: () => readonly string[]
}

const artifactReadFold = createRepeatCollapser(60_000)

function recordArtifactReadFailure(id: string, ref: string, err: unknown): void {
  const { report: first, repeats } = artifactReadFold(
    `artifact:read-failed\u0000${id}\u0000${ref}`,
    Date.now()
  )
  if (!first) return
  recordDiagnostic({
    level: 'debug',
    tag: 'artifact:read-failed',
    msg: 'artifact read failed',
    data: { id, ref, ...(repeats ? { repeats } : {}), error: serializeError(err) }
  })
}

const extraStoreProviders = new Map<string, () => ArtifactStoreService[]>()

export function registerExtraArtifactStoresProvider(
  key: string,
  provider: (() => ArtifactStoreService[]) | null
): void {
  if (provider) extraStoreProviders.set(key, provider)
  else extraStoreProviders.delete(key)
}

export function setExtraArtifactStoresProvider(
  provider: (() => ArtifactStoreService[]) | null
): void {
  registerExtraArtifactStoresProvider('default', provider)
}

export function getExtraArtifactStores(): ArtifactStoreService[] {
  const stores: ArtifactStoreService[] = []
  for (const [key, provider] of extraStoreProviders) {
    try {
      stores.push(...provider())
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'squad:artifact-stores',
        msg: 'resolving extra artifact stores failed',
        data: { key, error: serializeError(err) }
      })
    }
  }
  return stores
}

/**
 * Declare the scheme as privileged. MUST run before `app.whenReady()` — Chromium locks its
 * scheme registry at startup.
 */
export function registerArtifactScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: ARTIFACT_SCHEME,
      privileges: {
        standard: true,

        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true
      }
    }
  ])
}

/**
 * Called again per `artifact:<id>` partition: a partitioned session doesn't inherit the default
 * session's protocol handlers.
 */
export function registerArtifactProtocolHandler(
  session?: Session,
  store: ArtifactStoreService = artifactStoreService,
  options?: ArtifactProtocolOptions
): void {
  const target = session ? session.protocol : protocol
  if (target.isProtocolHandled(ARTIFACT_SCHEME)) return
  target.handle(ARTIFACT_SCHEME, (request) => serveArtifactRequest(request.url, store, options))
}

export function serveArtifactRequest(
  url: string,
  store: ArtifactStoreService = artifactStoreService,
  options?: ArtifactProtocolOptions
): Response {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return text(400, 'Malformed artifact URL')
  }

  const id = parsed.hostname
  if (!ARTIFACT_ID_PATTERN.test(id)) return text(400, 'Invalid artifact id')

  const segments = parsed.pathname.split('/').filter(Boolean)
  if (segments.length > 1) return text(404, 'Not found')

  const ref = parseVersionRef(segments[0])
  if (ref === null) return text(400, 'Malformed artifact version')

  let found: ReturnType<ArtifactStoreService['readVersionBytes']> = null
  try {
    found = store.readVersionBytes(id, ref)
  } catch (err) {
    recordArtifactReadFailure(id, segments[0] ?? '', err)
  }
  if (!found) {
    for (const extra of getExtraArtifactStores()) {
      try {
        found = extra.readVersionBytes(id, ref)
        if (found) break
      } catch (err) {
        recordArtifactReadFailure(id, segments[0] ?? '', err)
      }
    }
  }
  if (!found) return text(404, 'Not found')

  const headers: Record<string, string> = {
    'content-type': found.mime,
    'x-content-type-options': 'nosniff',

    // `latest` is mutable and versions are re-ingestable during authoring — never let a sandboxed
    // view hold a stale copy.
    'cache-control': 'no-store',
    'x-artifact-version': String(found.version.version)
  }

  if (found.meta.type === 'html' && options?.getHtmlCspAllowlist) {
    headers['content-security-policy'] = buildArtifactCsp(options.getHtmlCspAllowlist())
  }

  return new Response(new Uint8Array(found.bytes), {
    status: 200,
    headers
  })
}

function text(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'x-content-type-options': 'nosniff'
    }
  })
}
