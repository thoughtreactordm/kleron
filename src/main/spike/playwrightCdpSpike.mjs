// =============================================================================
// Builder Mode — Playwright CDP Coexistence Spike (Phase X §V8 verification)
// =============================================================================
// Goal: validate the unverified assumption flagged in the Phase X charter §V8
// before WS-F (Playwright Sidecar) starts implementation.
//
// The four assertions:
//   1. Connect       — chromium.connectOverCDP succeeds against a
//                      WebContentsView whose webContents.debugger is already
//                      attached via the Spike 1 pattern.
//   2. Coexist       — both consumers can sendCommand simultaneously without
//                      errors. Main runs Page.captureScreenshot while
//                      Playwright runs expect(locator).toBeVisible() against
//                      the same page. Both must succeed.
//   3. Clean detach  — after Playwright calls browser.close(), the V1
//                      webContents.debugger session is still alive; main
//                      can still sendCommand afterward.
//   4. Triple attach — open Chrome DevTools detached on the same webContents
//                      via webContents.openDevTools({ mode: 'detach' }).
//                      All three CDP consumers active. Repeat the screenshot
//                      + Playwright assertion. Should still work.
//
// Path A (preferred): launch Electron with --remote-debugging-port=0,
//   discover the assigned port via the user-data-dir DevToolsActivePort file,
//   point Playwright at http://localhost:<port>. Single Chromium serves both.
// Path B (fallback):  Playwright launches its own headless Chromium via
//   playwright.chromium.launch(). Spike does NOT do this fallback inline —
//   if Path A fails, the report's "WS-F design implications" section is the
//   deliverable.
//
// HOW TO RUN
//   npx electron src/main/spike/playwrightCdpSpike.mjs
//
// The spike is a self-contained Electron main entry point — it does not
// touch src/main/index.ts or any production code. It writes results to
//   <temp>/allurbase-spike/playwright-cdp-coexistence.json
// and exits cleanly.
//
// Lifecycle invariants (from charter §V1, non-negotiable):
//   - Cleanup is idempotent.
//   - isDestroyed() guards on every step.
//   - Detach DevTools window first, then Playwright CDP, then debugger,
//     then removeChildView, then webContents.close.
//   - Both mainWindow.on('close') and app.on('before-quit') call unmount.
// =============================================================================

import { app, BrowserWindow, WebContentsView } from 'electron'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as http from 'node:http'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// -----------------------------------------------------------------------------
// Bootstrap: enable remote debugging on a free port BEFORE app ready
// -----------------------------------------------------------------------------
// Use an isolated user data dir so the DevToolsActivePort file is easy to find
// and we don't pollute the user's normal allUrBase profile.
const SPIKE_USER_DATA = path.join(app.getPath('temp'), 'allurbase-spike-cdp-userdata')
fs.mkdirSync(SPIKE_USER_DATA, { recursive: true })
app.setPath('userData', SPIKE_USER_DATA)
app.commandLine.appendSwitch('remote-debugging-port', '0')

const RESULT_DIR = path.join(app.getPath('temp'), 'allurbase-spike')
fs.mkdirSync(RESULT_DIR, { recursive: true })
const RESULT_FILE = path.join(RESULT_DIR, 'playwright-cdp-coexistence.json')

// Test page — a self-contained data URL with a unique title and a stable
// element the Playwright sidecar can target.
const TARGET_TITLE = 'AllUrBase Spike Page'
const TARGET_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>${TARGET_TITLE}</title></head><body style="font-family:sans-serif;background:#222;color:#eee;padding:40px;"><h1 id="spike-heading">Hello Spike</h1><p id="spike-body">If Playwright can see this, assertion 2 passes.</p></body></html>`
const TARGET_URL = `data:text/html;charset=utf-8,${encodeURIComponent(TARGET_HTML)}`

// -----------------------------------------------------------------------------
// State
// -----------------------------------------------------------------------------
/** @type {BrowserWindow | null} */
let mainWindow = null
/** @type {WebContentsView | null} */
let view = null
/** @type {import('node:child_process').ChildProcessWithoutNullStreams | null} */
let sidecar = null

const results = {
  path: 'A',
  startedAt: new Date().toISOString(),
  finishedAt: null,
  cdpEndpoint: null,
  targetUrl: null,
  assertions: {
    connect: { ran: false, ok: false, detail: '' },
    coexist: { ran: false, ok: false, detail: '' },
    cleanDetach: { ran: false, ok: false, detail: '' },
    tripleAttach: { ran: false, ok: false, detail: '' }
  },
  notes: []
}

function note(msg) {
  const line = `[cdp-spike] ${msg}`
  // eslint-disable-next-line no-console
  console.log(line)
  results.notes.push(msg)
}

function writeResults() {
  results.finishedAt = new Date().toISOString()
  try {
    fs.writeFileSync(RESULT_FILE, JSON.stringify(results, null, 2))
    note(`results written to ${RESULT_FILE}`)
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[cdp-spike] failed to write results file:', e)
  }
}

// -----------------------------------------------------------------------------
// Cleanup — ordered per charter §V1
// -----------------------------------------------------------------------------
let cleanedUp = false
function cleanup() {
  if (cleanedUp) return
  cleanedUp = true
  note('cleanup: begin')

  // 1. Close detached DevTools first
  try {
    if (view && !view.webContents.isDestroyed() && view.webContents.isDevToolsOpened()) {
      view.webContents.closeDevTools()
      note('cleanup: closed devtools')
    }
  } catch (e) {
    note(`cleanup: closeDevTools error ${e}`)
  }

  // 2. Kill sidecar (which detaches its connectOverCDP session on its way out)
  try {
    if (sidecar && !sidecar.killed) {
      sidecar.kill()
      note('cleanup: killed sidecar')
    }
  } catch (e) {
    note(`cleanup: kill sidecar error ${e}`)
  }

  // 3. Detach the in-process debugger
  try {
    if (view && !view.webContents.isDestroyed() && view.webContents.debugger.isAttached()) {
      view.webContents.debugger.detach()
      note('cleanup: detached webContents.debugger')
    }
  } catch (e) {
    note(`cleanup: debugger.detach error ${e}`)
  }

  // 4. removeChildView
  try {
    if (mainWindow && !mainWindow.isDestroyed() && view) {
      mainWindow.contentView.removeChildView(view)
      note('cleanup: removeChildView')
    }
  } catch (e) {
    note(`cleanup: removeChildView error ${e}`)
  }

  // 5. webContents.close
  try {
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.close()
      note('cleanup: webContents.close')
    }
  } catch (e) {
    note(`cleanup: webContents.close error ${e}`)
  }

  view = null
}

// -----------------------------------------------------------------------------
// Port discovery — read DevToolsActivePort from the user-data-dir
// -----------------------------------------------------------------------------
async function discoverCdpPort() {
  // Chromium writes <userDataDir>/DevToolsActivePort once the remote debugging
  // server is up. The first line is the port; the second is the browser ID.
  // It can take a moment after app.ready before the file appears, so poll.
  const portFile = path.join(SPIKE_USER_DATA, 'DevToolsActivePort')
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    if (fs.existsSync(portFile)) {
      const raw = fs.readFileSync(portFile, 'utf8').trim()
      const lines = raw.split(/\r?\n/)
      const port = parseInt(lines[0], 10)
      if (!Number.isNaN(port) && port > 0) {
        note(`discovered DevToolsActivePort: port=${port} target=${lines[1] || '(none)'}`)
        return port
      }
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`DevToolsActivePort file not found at ${portFile} after 5s`)
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let body = ''
        res.on('data', (chunk) => (body += chunk))
        res.on('end', () => {
          try {
            resolve(JSON.parse(body))
          } catch (e) {
            reject(e)
          }
        })
      })
      .on('error', reject)
  })
}

// -----------------------------------------------------------------------------
// Sidecar protocol — line-delimited JSON over stdio
// -----------------------------------------------------------------------------
function startSidecar(cdpEndpoint, targetUrl) {
  const sidecarPath = path.join(__dirname, 'playwrightSidecarSpike.mjs')
  // Use the system node, not Electron, for the sidecar — Playwright is
  // a Node-side library and doesn't need Electron's Chromium. Modeling
  // the eventual WS-F deployment shape (Node child_process).
  const child = spawn(
    process.execPath.includes('electron') ? 'node' : process.execPath,
    [sidecarPath, '--endpoint', cdpEndpoint, '--target-url', targetUrl],
    {
      cwd: path.resolve(__dirname, '../../..'),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    }
  )

  child.stderr.on('data', (chunk) => {
    process.stderr.write(`[sidecar:err] ${chunk}`)
  })

  return child
}

function sendToSidecar(child, msg) {
  child.stdin.write(JSON.stringify(msg) + '\n')
}

function nextSidecarEvent(child, eventName) {
  return new Promise((resolve, reject) => {
    let buf = ''
    const onData = (chunk) => {
      buf += chunk.toString()
      let idx
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx)
        buf = buf.slice(idx + 1)
        if (!line.trim()) continue
        let parsed
        try {
          parsed = JSON.parse(line)
        } catch {
          process.stderr.write(`[sidecar:bad-json] ${line}\n`)
          continue
        }
        if (parsed.event === eventName) {
          child.stdout.off('data', onData)
          resolve(parsed)
          return
        }
        // Other events: log and continue waiting
        process.stderr.write(`[sidecar:evt] ${line}\n`)
      }
    }
    child.stdout.on('data', onData)
    child.once('exit', () => reject(new Error(`sidecar exited before '${eventName}'`)))
  })
}

// -----------------------------------------------------------------------------
// Main flow
// -----------------------------------------------------------------------------
async function runSpike() {
  // Build a tiny BrowserWindow as the parent for the WebContentsView
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 800,
    show: true,
    title: 'allUrBase CDP Spike',
    webPreferences: { sandbox: true, contextIsolation: true }
  })
  // Empty parent page — we never load anything in mainWindow itself
  await mainWindow.loadURL('data:text/html,<h1>Spike host window</h1>')

  view = new WebContentsView({
    webPreferences: { sandbox: true, contextIsolation: true }
  })
  mainWindow.contentView.addChildView(view)
  view.setBounds({ x: 50, y: 80, width: 1000, height: 700 })

  await view.webContents.loadURL(TARGET_URL)
  results.targetUrl = view.webContents.getURL()
  note(`loaded target page: ${results.targetUrl.slice(0, 80)}...`)

  // Attach the V1 in-process debugger (Spike 1 pattern)
  view.webContents.debugger.attach('1.3')
  note('webContents.debugger.attach 1.3 OK')

  // ---------------------------------------------------------------------------
  // Discover the CDP endpoint
  // ---------------------------------------------------------------------------
  const port = await discoverCdpPort()
  const httpEndpoint = `http://127.0.0.1:${port}`
  results.cdpEndpoint = httpEndpoint

  // Sanity-probe /json/version
  let versionInfo
  try {
    versionInfo = await httpGetJson(`${httpEndpoint}/json/version`)
    note(`/json/version: Browser=${versionInfo.Browser} webSocketDebuggerUrl=${versionInfo.webSocketDebuggerUrl}`)
  } catch (e) {
    note(`/json/version probe FAILED: ${e}`)
    throw e
  }

  // List targets to confirm our WebContentsView page is visible from outside
  let targets
  try {
    targets = await httpGetJson(`${httpEndpoint}/json/list`)
    note(`/json/list returned ${targets.length} targets`)
    for (const t of targets) {
      note(`  target: type=${t.type} title=${(t.title || '').slice(0, 40)} url=${(t.url || '').slice(0, 60)}`)
    }
  } catch (e) {
    note(`/json/list probe FAILED: ${e}`)
  }

  // ---------------------------------------------------------------------------
  // Spawn sidecar and run assertion 1: Connect
  // ---------------------------------------------------------------------------
  sidecar = startSidecar(httpEndpoint, results.targetUrl)
  const ready = await nextSidecarEvent(sidecar, 'connected').catch((e) => ({
    ok: false,
    msg: String(e)
  }))
  results.assertions.connect.ran = true
  results.assertions.connect.ok = !!ready.ok
  results.assertions.connect.detail = ready.msg || (ready.ok ? 'connectOverCDP returned a Browser handle' : '')
  note(`assertion 1 (connect): ${ready.ok ? 'PASS' : 'FAIL'} — ${results.assertions.connect.detail}`)

  if (!ready.ok) {
    // No point continuing the rest of the assertions — bail.
    return
  }

  // ---------------------------------------------------------------------------
  // Assertion 2: Coexist — main captureScreenshot in parallel with sidecar
  // expect(locator).toBeVisible
  // ---------------------------------------------------------------------------
  sendToSidecar(sidecar, { cmd: 'assert', selector: '#spike-heading' })
  const mainScreenshotPromise = view.webContents.debugger
    .sendCommand('Page.captureScreenshot', { format: 'png' })
    .then((r) => ({ ok: true, bytes: r.data.length }))
    .catch((e) => ({ ok: false, error: String(e) }))
  const [sidecarResult, mainResult] = await Promise.all([
    nextSidecarEvent(sidecar, 'asserted').catch((e) => ({ ok: false, msg: String(e) })),
    mainScreenshotPromise
  ])
  results.assertions.coexist.ran = true
  results.assertions.coexist.ok = !!(sidecarResult.ok && mainResult.ok)
  results.assertions.coexist.detail = `sidecar=${sidecarResult.ok ? 'PASS' : 'FAIL'}(${sidecarResult.msg || ''}) main=${mainResult.ok ? `PASS(${mainResult.bytes}ch)` : `FAIL(${mainResult.error})`}`
  note(`assertion 2 (coexist): ${results.assertions.coexist.ok ? 'PASS' : 'FAIL'} — ${results.assertions.coexist.detail}`)

  // ---------------------------------------------------------------------------
  // Assertion 3: Clean detach — sidecar disconnects, main debugger still alive
  // ---------------------------------------------------------------------------
  sendToSidecar(sidecar, { cmd: 'disconnect' })
  const disconnected = await nextSidecarEvent(sidecar, 'disconnected').catch((e) => ({
    ok: false,
    msg: String(e)
  }))
  // Now try main debugger sendCommand
  let postDetach
  try {
    const r = await view.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png' })
    postDetach = { ok: true, bytes: r.data.length }
  } catch (e) {
    postDetach = { ok: false, error: String(e) }
  }
  results.assertions.cleanDetach.ran = true
  results.assertions.cleanDetach.ok = !!(disconnected.ok && postDetach.ok)
  results.assertions.cleanDetach.detail = `sidecar.disconnect=${disconnected.ok ? 'PASS' : `FAIL(${disconnected.msg})`} main.afterDetach=${postDetach.ok ? `PASS(${postDetach.bytes}ch)` : `FAIL(${postDetach.error})`}`
  note(`assertion 3 (clean detach): ${results.assertions.cleanDetach.ok ? 'PASS' : 'FAIL'} — ${results.assertions.cleanDetach.detail}`)

  // ---------------------------------------------------------------------------
  // Assertion 4: Triple attach — open detached DevTools, sidecar reconnects,
  // run main screenshot + sidecar assertion together. All three CDP consumers.
  // ---------------------------------------------------------------------------
  try {
    view.webContents.openDevTools({ mode: 'detach' })
    note('opened detached DevTools on the WebContentsView')
    // Give DevTools a moment to actually attach its CDP session
    await new Promise((r) => setTimeout(r, 500))
  } catch (e) {
    note(`openDevTools failed: ${e}`)
  }

  sendToSidecar(sidecar, { cmd: 'reconnect' })
  const reconnected = await nextSidecarEvent(sidecar, 'reconnected').catch((e) => ({
    ok: false,
    msg: String(e)
  }))

  let triplePass = reconnected.ok
  let tripleDetail = `reconnect=${reconnected.ok ? 'OK' : `FAIL(${reconnected.msg})`}`
  if (reconnected.ok) {
    sendToSidecar(sidecar, { cmd: 'assert', selector: '#spike-heading' })
    const mainShot2 = view.webContents.debugger
      .sendCommand('Page.captureScreenshot', { format: 'png' })
      .then((r) => ({ ok: true, bytes: r.data.length }))
      .catch((e) => ({ ok: false, error: String(e) }))
    const [sidecar2, main2] = await Promise.all([
      nextSidecarEvent(sidecar, 'asserted').catch((e) => ({ ok: false, msg: String(e) })),
      mainShot2
    ])
    triplePass = sidecar2.ok && main2.ok
    tripleDetail += ` sidecar.assert=${sidecar2.ok ? 'PASS' : `FAIL(${sidecar2.msg})`} main.shot=${main2.ok ? `PASS(${main2.bytes}ch)` : `FAIL(${main2.error})`}`
    // Note: DevTools window is the third consumer; just having it open while
    // both other CDP commands succeed is the proof. We don't drive DevTools
    // programmatically.
  }
  results.assertions.tripleAttach.ran = true
  results.assertions.tripleAttach.ok = !!triplePass
  results.assertions.tripleAttach.detail = tripleDetail
  note(`assertion 4 (triple attach): ${triplePass ? 'PASS' : 'FAIL'} — ${tripleDetail}`)

  // Tell sidecar to exit
  sendToSidecar(sidecar, { cmd: 'exit' })
}

// -----------------------------------------------------------------------------
// Wire it up
// -----------------------------------------------------------------------------
app.whenReady().then(async () => {
  try {
    await runSpike()
  } catch (e) {
    note(`runSpike threw: ${e && e.stack ? e.stack : e}`)
  } finally {
    writeResults()
    cleanup()
    // Small grace period for graceful exit
    setTimeout(() => app.quit(), 250)
  }
})

app.on('window-all-closed', () => {
  cleanup()
  app.quit()
})

app.on('before-quit', () => {
  cleanup()
})
