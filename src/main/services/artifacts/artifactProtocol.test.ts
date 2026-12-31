import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { ARTIFACT_SCHEME, DEFAULT_ARTIFACT_NETWORK_ALLOWLIST } from '../../../shared/artifacts'
import { ArtifactStoreService } from './ArtifactStoreService'
import { buildArtifactCsp } from './artifactNetworkPolicy'
import { registerArtifactProtocolHandler, serveArtifactRequest } from './artifactProtocol'

describe('artifactProtocol', () => {
  let tmp: string
  let store: ArtifactStoreService

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-artifact-protocol-'))
    store = new ArtifactStoreService(() => tmp)
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('sends Content-Security-Policy for HTML artifacts when getHtmlCspAllowlist is provided', async () => {
    const saved = store.ingestContent({
      type: 'html',
      title: 'Demo',
      content: '<!doctype html><html><body>hi</body></html>'
    })

    const res = serveArtifactRequest(`kleron-artifact://${saved.id}/v1`, store, {
      getHtmlCspAllowlist: () => DEFAULT_ARTIFACT_NETWORK_ALLOWLIST
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('x-artifact-version')).toBe('1')
    expect(res.headers.get('content-security-policy')).toBe(
      buildArtifactCsp(DEFAULT_ARTIFACT_NETWORK_ALLOWLIST)
    )
    expect(await res.text()).toContain('<body>hi</body>')
  })

  it('reads getHtmlCspAllowlist on every request so allowlist edits apply on the next open', () => {
    const saved = store.ingestContent({
      type: 'html',
      title: 'Live Edit',
      content: '<html><body>ok</body></html>'
    })

    let allowlist: string[] = [...DEFAULT_ARTIFACT_NETWORK_ALLOWLIST]
    const options = { getHtmlCspAllowlist: () => allowlist }

    const first = serveArtifactRequest(`kleron-artifact://${saved.id}/latest`, store, options)
    expect(first.headers.get('content-security-policy')).toContain('https://unpkg.com:*')
    expect(first.headers.get('content-security-policy')).not.toContain('cdn.acme.test')

    allowlist = ['cdn.acme.test', 'localhost', '127.0.0.1']
    const second = serveArtifactRequest(`kleron-artifact://${saved.id}/latest`, store, options)
    const secondCsp = second.headers.get('content-security-policy') ?? ''
    expect(secondCsp).toContain('https://cdn.acme.test:*')
    expect(secondCsp).not.toContain('unpkg.com')
    expect(secondCsp).not.toContain('localhost')
    expect(secondCsp).not.toContain('127.0.0.1')

    allowlist = []
    const third = serveArtifactRequest(`kleron-artifact://${saved.id}/latest`, store, options)
    const thirdCsp = third.headers.get('content-security-policy') ?? ''
    expect(thirdCsp).toBe(buildArtifactCsp([]))
    expect(thirdCsp).not.toContain('http://')
    expect(thirdCsp).not.toContain('https://')
  })

  it('omits Content-Security-Policy when getHtmlCspAllowlist is omitted (partitioned sessions)', () => {
    const saved = store.ingestContent({
      type: 'html',
      title: 'Panel Artifact',
      content: '<html><body>panel</body></html>'
    })

    const res = serveArtifactRequest(`kleron-artifact://${saved.id}/v1`, store)

    expect(res.status).toBe(200)
    expect(res.headers.get('content-security-policy')).toBeNull()
  })

  it('omits Content-Security-Policy for non-HTML artifacts even when getHtmlCspAllowlist is set', () => {
    const saved = store.ingestContent({
      type: 'markdown',
      title: 'Notes',
      content: '# Hello'
    })

    const res = serveArtifactRequest(`kleron-artifact://${saved.id}/v1`, store, {
      getHtmlCspAllowlist: () => DEFAULT_ARTIFACT_NETWORK_ALLOWLIST
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(res.headers.get('content-security-policy')).toBeNull()
  })

  it('rejects invalid artifact URLs, ids, paths and missing versions', () => {
    expect(serveArtifactRequest('not a url', store).status).toBe(400)
    expect(serveArtifactRequest('kleron-artifact://bad_id/v1', store).status).toBe(400)
    expect(serveArtifactRequest('kleron-artifact://valid-id/v1/extra', store).status).toBe(404)
    expect(serveArtifactRequest('kleron-artifact://valid-id/notaversion', store).status).toBe(400)
    expect(serveArtifactRequest('kleron-artifact://missing-id/v1', store).status).toBe(404)
  })

  it('passes options through registerArtifactProtocolHandler and skips duplicate registrations', () => {
    const saved = store.ingestContent({
      type: 'html',
      title: 'Registered',
      content: '<html><body>ok</body></html>'
    })
    let handler: ((req: { url: string }) => Response) | undefined
    let handled = false
    const fakeSession = {
      protocol: {
        isProtocolHandled: vi.fn(() => handled),
        handle: vi.fn((scheme: string, fn: (req: { url: string }) => Response) => {
          expect(scheme).toBe(ARTIFACT_SCHEME)
          handled = true
          handler = fn
        })
      }
    } as unknown as Session

    registerArtifactProtocolHandler(fakeSession, store, {
      getHtmlCspAllowlist: () => ['cdn.example.test']
    })
    registerArtifactProtocolHandler(fakeSession, store, {
      getHtmlCspAllowlist: () => []
    })

    expect(fakeSession.protocol.handle).toHaveBeenCalledTimes(1)
    const res = handler!({ url: `kleron-artifact://${saved.id}/v1` })
    expect(res.headers.get('content-security-policy')).toContain('https://cdn.example.test:*')
  })
})
