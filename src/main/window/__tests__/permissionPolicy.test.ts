import { describe, expect, it } from 'vitest'
import {
  decidePermission,
  decideWindowNavigation,
  isRendererOrigin,
  originLabel,
  shouldOpenPopupExternally,
  type PermissionAsk
} from '../permissionPolicy'

const PROD = 'file://'
const DEV = 'http://kleron.localhost:5173'

function ask(over: Partial<PermissionAsk>): PermissionAsk {
  return {
    permission: 'media',
    kind: 'kleron',
    requestingUrl: 'file:///opt/Kleron/resources/app.asar/out/renderer/index.html',
    isMainFrame: true,
    rendererOrigin: PROD,
    ...over
  }
}

describe('decidePermission', () => {
  it("grants mic and clipboard write to Kleron's renderer in production", () => {
    expect(decidePermission(ask({}))).toBe(true)
    expect(decidePermission(ask({ permission: 'clipboard-sanitized-write' }))).toBe(true)
  })

  it('grants on the dev renderer origin, including a popout route', () => {
    expect(
      decidePermission(ask({ rendererOrigin: DEV, requestingUrl: `${DEV}/#/popout?panel=chat` }))
    ).toBe(true)
    // The check handler passes a bare origin.
    expect(decidePermission(ask({ rendererOrigin: DEV, requestingUrl: DEV }))).toBe(true)
  })

  it('denies a Preview page even when it sits on a localhost dev server', () => {
    expect(
      decidePermission(
        ask({ kind: 'other', rendererOrigin: DEV, requestingUrl: 'http://localhost:3000/' })
      )
    ).toBe(false)
  })

  it('denies a Preview view that reaches the renderer origin (webContents is not Kleron)', () => {
    expect(decidePermission(ask({ kind: 'other', rendererOrigin: DEV, requestingUrl: DEV }))).toBe(
      false
    )
  })

  it('denies a widget iframe inside the main window', () => {
    expect(
      decidePermission(
        ask({ requestingUrl: 'kleron-widget://clock/index.html', isMainFrame: false })
      )
    ).toBe(false)
    // Same-scheme iframe still refused for being a sub frame.
    expect(decidePermission(ask({ isMainFrame: false }))).toBe(false)
  })

  it('denies a foreign origin in a Kleron window (navigated away)', () => {
    expect(decidePermission(ask({ requestingUrl: 'https://example.com/' }))).toBe(false)
  })

  it('denies permissions Kleron never grants', () => {
    for (const permission of ['clipboard-read', 'geolocation', 'notifications', 'openExternal']) {
      expect(decidePermission(ask({ permission }))).toBe(false)
    }
  })

  it('denies when the requesting URL is missing or junk', () => {
    expect(decidePermission(ask({ requestingUrl: undefined }))).toBe(false)
    expect(decidePermission(ask({ requestingUrl: 'not a url' }))).toBe(false)
  })

  it('treats an unspecified isMainFrame as the main frame', () => {
    expect(decidePermission(ask({ isMainFrame: undefined }))).toBe(true)
  })
})

describe('isRendererOrigin', () => {
  it('matches file: only in production', () => {
    expect(isRendererOrigin('file:///x/index.html', PROD)).toBe(true)
    expect(isRendererOrigin('file:///x/index.html', DEV)).toBe(false)
  })

  it('matches the dev origin exactly, port included', () => {
    expect(isRendererOrigin(`${DEV}/index.html`, DEV)).toBe(true)
    expect(isRendererOrigin('http://kleron.localhost:5174/', DEV)).toBe(false)
    expect(isRendererOrigin('http://localhost:5173/', DEV)).toBe(false)
  })
})

describe('originLabel', () => {
  it('labels http and opaque origins', () => {
    expect(originLabel('http://localhost:3000/a?b')).toBe('http://localhost:3000')
    expect(originLabel('file:///etc/x')).toBe('file://')
    expect(originLabel(undefined)).toBe('(unknown)')
  })
})

describe('shouldOpenPopupExternally', () => {
  it('sends http(s) to the browser and drops everything else', () => {
    expect(shouldOpenPopupExternally('https://example.com')).toBe(true)
    expect(shouldOpenPopupExternally('http://localhost:3000/x')).toBe(true)
    expect(shouldOpenPopupExternally('about:blank')).toBe(false)
    expect(shouldOpenPopupExternally('')).toBe(false)
    expect(shouldOpenPopupExternally('javascript:alert(1)')).toBe(false)
    expect(shouldOpenPopupExternally('file:///etc/passwd')).toBe(false)
  })
})

describe('decideWindowNavigation', () => {
  const PROD_PAGE = 'file:///opt/Kleron/resources/app.asar/out/renderer/index.html'

  it('blocks file:// navigations in both production and dev windows', () => {
    expect(decideWindowNavigation('file:///etc/passwd', PROD_PAGE)).toBe('block')
    expect(decideWindowNavigation(PROD_PAGE, PROD_PAGE)).toBe('block')
    expect(decideWindowNavigation('file:///etc/passwd', `${DEV}/`)).toBe('block')
  })

  it('allows same-origin http(s) navigations in dev', () => {
    expect(decideWindowNavigation(`${DEV}/#/popout?panel=chat`, `${DEV}/`)).toBe('allow')
  })

  it('routes cross-origin http(s) navigations to the system browser', () => {
    expect(decideWindowNavigation('https://example.com/docs', PROD_PAGE)).toBe('open-external')
    expect(decideWindowNavigation('https://example.com/docs', `${DEV}/`)).toBe('open-external')
    expect(decideWindowNavigation('http://localhost:3000/', `${DEV}/`)).toBe('open-external')
  })

  it('blocks non-web schemes and malformed URLs', () => {
    for (const url of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'blob:https://example.com/123',
      'chrome://settings',
      'not a url',
      ''
    ]) {
      expect(decideWindowNavigation(url, PROD_PAGE)).toBe('block')
      expect(decideWindowNavigation(url, `${DEV}/`)).toBe('block')
    }
  })
})
