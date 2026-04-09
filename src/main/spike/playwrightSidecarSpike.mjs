// =============================================================================
// Builder Mode — Playwright CDP Coexistence Spike — Sidecar
// =============================================================================
// Companion to playwrightCdpSpike.mjs. Runs as a Node child_process driven
// by the parent spike via line-delimited JSON over stdio.
//
// Protocol (one JSON object per line):
//
//   parent → child:                child → parent (event):
//   (auto-connect on launch)       { event: 'connected', ok, msg? }
//   { cmd: 'assert', selector }    { event: 'asserted', ok, msg? }
//   { cmd: 'disconnect' }          { event: 'disconnected', ok, msg? }
//   { cmd: 'reconnect' }           { event: 'reconnected', ok, msg? }
//   { cmd: 'exit' }                (process exits 0)
//
// Argv: --endpoint <http://...> --target-url <url-to-locate-on-CDP>
//
// This is throwaway spike code. No tests, no error-handling polish.
// =============================================================================

import { chromium } from '@playwright/test'

function arg(name) {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : null
}

const ENDPOINT = arg('--endpoint')
const TARGET_URL = arg('--target-url')
if (!ENDPOINT || !TARGET_URL) {
  process.stderr.write('sidecar: missing --endpoint or --target-url\n')
  process.exit(2)
}

function emit(event, fields = {}) {
  process.stdout.write(JSON.stringify({ event, ...fields }) + '\n')
}

let browser = null
let page = null

async function connect() {
  browser = await chromium.connectOverCDP(ENDPOINT)
  // Find the right page by title. The parent spike puts a unique title on
  // the WebContentsView's target page so we don't accidentally grab the
  // parent BrowserWindow's host page (which is also a data: URL).
  const contexts = browser.contexts()
  const allPages = []
  for (const ctx of contexts) {
    for (const p of ctx.pages()) allPages.push(p)
  }
  // Try exact URL match first
  for (const p of allPages) {
    if (p.url() === TARGET_URL) {
      page = p
      return
    }
  }
  // Then try title match
  for (const p of allPages) {
    try {
      const t = await p.title()
      if (t === 'AllUrBase Spike Page') {
        page = p
        return
      }
    } catch {
      /* ignore */
    }
  }
  throw new Error(
    `no matching page (${allPages.length} candidates: ${allPages.map((p) => p.url().slice(0, 40)).join(' | ')})`
  )
}

async function runAssertion(selector) {
  if (!page) throw new Error('no page (not connected)')
  // Use a tight timeout — verification path budget per charter §5.1
  const locator = page.locator(selector)
  await locator.waitFor({ state: 'visible', timeout: 1500 })
  // Sanity-check we can read text too
  const txt = await locator.textContent({ timeout: 1500 })
  return `visible, text=${JSON.stringify((txt || '').slice(0, 40))}`
}

async function disconnect() {
  if (browser) {
    await browser.close()
    browser = null
    page = null
  }
}

// -----------------------------------------------------------------------------
// Connect immediately on launch (assertion 1)
// -----------------------------------------------------------------------------
;(async () => {
  try {
    await connect()
    emit('connected', { ok: true, msg: `connectOverCDP OK; page url=${page.url().slice(0, 60)}` })
  } catch (e) {
    emit('connected', { ok: false, msg: String(e) })
    // Stay alive so the parent can read the failure event; exit on cmd:exit.
  }
})()

// -----------------------------------------------------------------------------
// Command loop over stdin
// -----------------------------------------------------------------------------
let buf = ''
process.stdin.on('data', async (chunk) => {
  buf += chunk.toString()
  let idx
  while ((idx = buf.indexOf('\n')) !== -1) {
    const line = buf.slice(0, idx)
    buf = buf.slice(idx + 1)
    if (!line.trim()) continue
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      process.stderr.write(`sidecar: bad json: ${line}\n`)
      continue
    }
    handle(msg).catch((e) => process.stderr.write(`sidecar: handler threw: ${e}\n`))
  }
})

async function handle(msg) {
  switch (msg.cmd) {
    case 'assert': {
      try {
        const detail = await runAssertion(msg.selector)
        emit('asserted', { ok: true, msg: detail })
      } catch (e) {
        emit('asserted', { ok: false, msg: String(e) })
      }
      return
    }
    case 'disconnect': {
      try {
        await disconnect()
        emit('disconnected', { ok: true })
      } catch (e) {
        emit('disconnected', { ok: false, msg: String(e) })
      }
      return
    }
    case 'reconnect': {
      try {
        await connect()
        emit('reconnected', { ok: true, msg: `re-connected; page url=${page.url().slice(0, 60)}` })
      } catch (e) {
        emit('reconnected', { ok: false, msg: String(e) })
      }
      return
    }
    case 'exit': {
      try {
        await disconnect()
      } catch {
        /* ignore */
      }
      process.exit(0)
    }
    default:
      process.stderr.write(`sidecar: unknown cmd: ${JSON.stringify(msg)}\n`)
  }
}

process.on('uncaughtException', (e) => {
  process.stderr.write(`sidecar: uncaughtException: ${e && e.stack ? e.stack : e}\n`)
})
process.on('unhandledRejection', (e) => {
  process.stderr.write(`sidecar: unhandledRejection: ${e}\n`)
})
