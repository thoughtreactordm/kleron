import { describe, expect, it } from 'vitest'
import {
  convertArtifactPage,
  scaffoldCompanionBackendSource,
  scaffoldManifest,
  scaffoldV3WidgetTemplate,
  widgetFolderName
} from '../widgetScaffold'
import { buildWidgetCsp, validateWidgetManifest, widgetPermissionList } from '../widgetPolicy'

const CDN = ['unpkg.com', 'cdn.jsdelivr.net', 'cdn.tailwindcss.com', 'fonts.googleapis.com']
const allowed = (url: string): boolean => {
  const host = new URL(url).hostname
  return CDN.some((h) => host === h || host.endsWith(`.${h}`))
}

describe('widgetFolderName', () => {
  it('slugs a display name into a valid widget id', () => {
    expect(widgetFolderName('Sales Dashboard!')).toBe('sales-dashboard')
    expect(widgetFolderName('  Café — Menu  ')).toBe('cafe-menu')
    expect(widgetFolderName('2024 Report')).toBe('report')
  })

  it('falls back when nothing usable is left, and avoids built-in ids', () => {
    expect(widgetFolderName('!!!')).toBe('widget')
    expect(widgetFolderName('123')).toBe('widget')
    expect(widgetFolderName('Clock')).toBe('clock-widget')
  })

  it('stays short enough for a project widget id', () => {
    const folder = widgetFolderName('a'.repeat(200))
    expect(folder.length).toBeLessThanOrEqual(40)
    expect(`${folder}--0123abcd`.length).toBeLessThanOrEqual(63)
  })

  it('never ends on a hyphen after truncation', () => {
    expect(widgetFolderName(`${'a'.repeat(39)} b`)).not.toMatch(/-$/)
  })
})

describe('scaffoldManifest', () => {
  it('passes manifest validation for its own folder', () => {
    const manifest = scaffoldManifest({
      folder: 'notes-view',
      name: 'Notes view',
      icon: 'i-lucide-table-2',
      permissions: { 'model.read': ['kleron.doc'] }
    })
    const result = validateWidgetManifest(JSON.parse(JSON.stringify(manifest)), 'notes-view')
    expect(result.ok).toBe(true)
    expect(widgetPermissionList(manifest.permissions)).toEqual([
      'model.read:kleron.doc',
      'contextCards'
    ])
  })

  it('supports v3 commands and companion backend boilerplate', () => {
    const tpl = scaffoldV3WidgetTemplate({
      name: 'Pulse Monitor',
      includeBackend: true,
      includeMcp: true,
      commands: [{ id: 'refresh-now', title: 'Refresh Now' }],
      permissions: { 'usage.read': true, 'chat.draft': true }
    })
    expect(tpl.folder).toBe('pulse-monitor')
    expect(tpl.manifest.apiVersion).toBe(3)
    expect(tpl.manifest.backend).toEqual({
      entry: 'backend.cjs',
      runtime: 'node',
      mcp: true,
      restartPolicy: 'on-failure'
    })
    expect(tpl.manifest.permissions?.['backend.process']).toBe(true)

    const result = validateWidgetManifest(JSON.parse(tpl.files['manifest.json']), tpl.folder)
    expect(result.ok).toBe(true)
    expect(widgetPermissionList(tpl.manifest.permissions, tpl.manifest.backend)).toContain(
      'backend.process:backend.cjs:node:mcp'
    )
    expect(tpl.files['backend.cjs']).toContain("process.argv.includes('--mcp')")
    expect(tpl.files['backend.cjs']).toContain('pulse_monitor_ping')

    const rpcOnly = scaffoldCompanionBackendSource({ id: 'simple', name: 'Simple', mcp: false })
    expect(rpcOnly).not.toContain('runMcp')
  })
})

describe('convertArtifactPage', () => {
  it('moves inline scripts into files and loads the SDK first', () => {
    const page = convertArtifactPage(
      '<html><head><title>x</title></head><body><script>\nconsole.log(1)\n</script><script type="module">import "./a.js"</script></body></html>',
      allowed
    )
    expect(page.scripts).toEqual({
      'script-1.js': 'console.log(1)\n',
      'script-2.js': 'import "./a.js"'
    })
    expect(page.html).toContain('<script src="script-1.js"></script>')
    expect(page.html).toContain('<script type="module" src="script-2.js"></script>')
    expect(page.html.indexOf('/__kleron.js')).toBeLessThan(page.html.indexOf('script-1.js'))
    expect(page.html).not.toContain('console.log')
  })

  it('leaves data blocks inline, since they never run', () => {
    const page = convertArtifactPage(
      '<head></head><script type="application/json">{"a":1}</script>',
      allowed
    )
    expect(page.scripts).toEqual({})
    expect(page.html).toContain('<script type="application/json">{"a":1}</script>')
  })

  it('vendors allowed CDN scripts and stylesheets, and asks for no host for them', () => {
    const page = convertArtifactPage(
      [
        '<head>',
        '<script src="https://cdn.tailwindcss.com"></script>',
        '<script src="https://unpkg.com/react@18/umd/react.production.min.js" crossorigin></script>',
        '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/x@1/dist/x.css">',
        '</head>'
      ].join('\n'),
      allowed
    )
    expect(page.vendor).toEqual([
      { url: 'https://cdn.tailwindcss.com/', file: 'vendor/1-file.js', kind: 'script' },
      {
        url: 'https://unpkg.com/react@18/umd/react.production.min.js',
        file: 'vendor/2-react.production.min.js',
        kind: 'script'
      },
      { url: 'https://cdn.jsdelivr.net/npm/x@1/dist/x.css', file: 'vendor/3-x.css', kind: 'style' }
    ])
    expect(page.html).toContain('<script src="vendor/1-file.js"></script>')
    expect(page.html).toContain('src="vendor/2-react.production.min.js"></script>')
    expect(page.html).toContain('href="vendor/3-x.css"')
    expect(page.network).toEqual([])
    expect(page.warnings).toEqual([])
  })

  it("keeps a script from a host the artifact can't reach, and says so", () => {
    const page = convertArtifactPage('<script src="https://evil.example/x.js"></script>', allowed)
    expect(page.vendor).toEqual([])
    expect(page.html).toContain('https://evil.example/x.js')
    expect(page.network).toEqual([])
    expect(page.warnings.join(' ')).toContain("evil.example isn't allowed")
  })

  it('asks for the hosts the page still reaches, plus meta.network', () => {
    const page = convertArtifactPage(
      '<script>fetch("https://cdn.jsdelivr.net/data.json"); fetch("https://w3.org/x")</script>',
      allowed,
      ['https://api.example.com/v1']
    )
    expect(page.network).toEqual(['api.example.com', 'cdn.jsdelivr.net'])
    // The CSP these grants build lets fetch reach them.
    expect(buildWidgetCsp(page.network)).toContain('connect-src')
  })

  it('warns about what the widget CSP blocks', () => {
    const page = convertArtifactPage(
      '<button onclick="go()">Go</button><script type="module">import x from "https://unpkg.com/x?module"; eval("1")</script>',
      allowed
    )
    const text = page.warnings.join(' ')
    expect(text).toContain('Inline event handlers')
    expect(text).toContain('imported from a URL')
    expect(text).toContain('eval')
  })

  it('warns that web fonts fall back', () => {
    const page = convertArtifactPage(
      '<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">',
      allowed
    )
    expect(page.vendor[0].kind).toBe('style')
    expect(page.warnings.join(' ')).toContain('Web fonts')
  })

  it('adds a head for the SDK when the page has none', () => {
    expect(convertArtifactPage('<html><body>x</body></html>', allowed).html).toMatch(
      /^<html>\n<head><script src="\/__kleron.js"><\/script><\/head>/
    )
    expect(convertArtifactPage('<p>x</p>', allowed).html).toMatch(/^<script src="\/__kleron.js">/)
  })

  it('drops a relative script the single-file artifact has no copy of', () => {
    const page = convertArtifactPage('<script src="app.js"></script>', allowed)
    expect(page.html).not.toContain('app.js')
    expect(page.warnings.join(' ')).toContain('"app.js"')
  })
})
