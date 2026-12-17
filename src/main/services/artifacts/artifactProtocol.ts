// =============================================================================
// artifactProtocol — the privileged `kleron-artifact://` scheme.
// =============================================================================
// Serves artifact bytes to sandboxed views without ever handing them a
// `file://` origin:
//
//   kleron-artifact://<id>/v2       a specific version
//   kleron-artifact://<id>/latest   the newest version (also the bare `/` form)
//
// The id is the URL *host*, which Chromium lowercases for standard schemes —
// artifact ids are minted lowercase for exactly that reason (see
// shared/artifacts.ts). Everything the handler resolves goes through
// ArtifactStoreService, which confines reads to the artifacts root.
// =============================================================================

import { protocol, type Session } from 'electron'
import { ARTIFACT_ID_PATTERN, ARTIFACT_SCHEME } from '../../../shared/artifacts'
import {
  artifactStoreService,
  parseVersionRef,
  type ArtifactStoreService
} from './ArtifactStoreService'

/** Additional artifact stores consulted when the primary store misses (e.g. Familiar personal libraries). */
let extraStoresProvider: (() => ArtifactStoreService[]) | null = null

export function setExtraArtifactStoresProvider(
  provider: (() => ArtifactStoreService[]) | null
): void {
  extraStoresProvider = provider
}

export function getExtraArtifactStores(): ArtifactStoreService[] {
  if (!extraStoresProvider) return []
  try {
    return extraStoresProvider()
  } catch (err) {
    console.warn('[squad] resolving personal artifact stores failed:', err)
    return []
  }
}

/**
 * Declare the scheme as privileged. MUST run before `app.whenReady()` —
 * Chromium locks its scheme registry at startup.
 */
export function registerArtifactScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: ARTIFACT_SCHEME,
      privileges: {
        // `standard` gives artifacts a real origin (so each id is its own
        // security origin) and makes `<id>` parse as the host.
        standard: true,
        // Treated as a secure context, so artifacts may use fetch, modules and
        // the APIs Chromium gates behind HTTPS.
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true
      }
    }
  ])
}

/**
 * Install the handler. Called once for the default session after app-ready;
 * WS14-5 calls it again per `artifact:<id>` partition, since a partitioned
 * session does not inherit the default session's protocol handlers.
 */
export function registerArtifactProtocolHandler(
  session?: Session,
  store: ArtifactStoreService = artifactStoreService
): void {
  const target = session ? session.protocol : protocol
  if (target.isProtocolHandled(ARTIFACT_SCHEME)) return
  target.handle(ARTIFACT_SCHEME, (request) => serveArtifactRequest(request.url, store))
}

/** Resolve an artifact URL to a Response. Exported for tests. */
export function serveArtifactRequest(
  url: string,
  store: ArtifactStoreService = artifactStoreService
): Response {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    // surfaced: answered to the requesting view as an HTTP 400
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
  } catch {
    // No project open in the primary store: fall through to extra stores (e.g. personal library).
  }
  if (!found) {
    for (const extra of getExtraArtifactStores()) {
      try {
        found = extra.readVersionBytes(id, ref)
        if (found) break
      } catch {
        // Unreadable extra store: keep checking remaining candidates.
      }
    }
  }
  if (!found) return text(404, 'Not found')

  return new Response(new Uint8Array(found.bytes), {
    status: 200,
    headers: {
      'content-type': found.mime,
      // `latest` is mutable and versions are re-ingestable during authoring —
      // never let a sandboxed view hold a stale copy.
      'cache-control': 'no-store',
      'x-artifact-version': String(found.version.version)
    }
  })
}

function text(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8' }
  })
}
