/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS script, no type annotations */
/**
 * End-to-end smoke for the remote client (spec-kleron-remote §10).
 *
 *   npm run build:remote && npm run smoke:remote
 *
 * The unit tests cover the shim against a fake gateway. This covers the one
 * thing they cannot: that the *built bundle* assembles `window.api` from the
 * real `src/preload` over the shim and that a renderer call round-trips. If
 * finding 1 ever stops being true — a preload module reaches for an Electron
 * API the stub doesn't have, a build define drifts — this is what says so.
 *
 * It stubs the gateway rather than running one: the gateway needs Electron,
 * and its own behaviour is covered by `src/main/remote/__tests__`.
 */
import { createServer } from 'http'
import { readFile } from 'fs/promises'
import { createRequire } from 'module'
import { dirname, extname, join, normalize, resolve } from 'path'
import { fileURLToPath } from 'url'

const require = createRequire(import.meta.url)
// Resolved rather than imported: this script is ESM and playwright is CJS, and
// it is a devDependency the rest of the repo reaches the same way.
const { chromium } = require('playwright')

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'out/remote')

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml'
}

const calls = []
let pushFrame = null

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  // The client runs on its own origin in the shipped app (D4), so the stub has
  // to answer preflights the way `tailscale serve` in front of the gateway
  // would. Wide open here because the only client is this script.
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': '*'
  }
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end()

  if (url.pathname === '/pair') {
    res.writeHead(200, { 'Content-Type': 'application/json', ...cors })
    return res.end(JSON.stringify({ token: 'smoke', device: { id: 'd1', name: 'Pixel' } }))
  }

  if (url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', ...cors })
    res.write(': connected\n\n')
    pushFrame = (frame) => res.write(`id: ${frame.seq}\ndata: ${JSON.stringify(frame)}\n\n`)
    return
  }

  if (url.pathname === '/rpc') {
    const body = await new Promise((done) => {
      let text = ''
      req.on('data', (chunk) => (text += chunk))
      req.on('end', () => done(JSON.parse(text)))
    })
    calls.push(`${body.kind}:${body.channel}`)
    const result =
      body.channel === 'chat:listConversations'
        ? [{ id: 'c1', title: 'Hello from the desktop', updatedAt: Date.now() }]
        : body.channel === 'settings:getAll'
          ? { 'appearance.colorMode': 'dark' }
          : null
    res.writeHead(200, { 'Content-Type': 'application/json', ...cors })
    return res.end(JSON.stringify({ ok: true, result }))
  }

  const rel = url.pathname === '/' ? '/index.html' : url.pathname
  try {
    const file = await readFile(join(OUT, normalize(rel).replace(/^(\.\.[/\\])+/, '')))
    res.writeHead(200, { 'Content-Type': MIME[extname(rel)] ?? 'application/octet-stream' })
    res.end(file)
  } catch {
    // favicon.ico and nothing else, in practice.
    res.writeHead(404).end('not found')
  }
})

const failures = []
function check(label, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures.push(label)
}

await new Promise((done) => server.listen(0, '127.0.0.1', done))
const base = `http://127.0.0.1:${server.address().port}`

// `executablePath` because this container's Chromium build may not match the
// one the pinned playwright expects; the env provides exactly one.
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium',
  args: ['--no-sandbox']
})
const page = await browser.newPage({ viewport: { width: 412, height: 915 } })
const pageErrors = []
page.on('pageerror', (err) => pageErrors.push(err.message))

try {
  await page.goto(base, { waitUntil: 'networkidle' })
  await page.waitForSelector('text=Pair with your desktop', { timeout: 20_000 })
  check('the pairing screen renders', true)

  await page.getByPlaceholder('https://desktop.tailnet.ts.net').fill(base)
  await page.getByPlaceholder('Paste or type the code').fill('0'.repeat(32))
  await page.getByRole('button', { name: 'Pair' }).click()

  await page.waitForSelector('text=Hello from the desktop', { timeout: 20_000 })
  check('a conversation loads over /rpc', true)

  const api = await page.evaluate(() =>
    window.api
      ? {
          methods: Object.keys(window.api).length,
          chat: typeof window.api.chatListConversations === 'function',
          platform: window.api.platform
        }
      : null
  )
  // The number only has to be large: it is the real preload's surface, and
  // pinning it exactly would make every new preload method fail this script.
  check(
    'window.api is the real preload surface',
    Boolean(api && api.chat && api.methods > 100),
    api ? `${api.methods} methods, platform ${api.platform}` : 'missing'
  )

  const heard = page.evaluate(
    () =>
      new Promise((done) => {
        const off = window.api.onKanbanChanged((tag) => {
          off()
          done(`heard:${tag}`)
        })
        setTimeout(() => done('timeout'), 8000)
      })
  )
  await page.waitForTimeout(250)
  pushFrame?.({ seq: 1, channel: 'kanban:changed', args: ['hub'] })
  const frame = await heard
  check('an SSE frame reaches a renderer subscription', frame === 'heard:hub', frame)

  check('the theme was read from the desktop', calls.includes('invoke:settings:getAll'))
  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join('; '))
} finally {
  await browser.close()
  server.close()
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`)
  process.exit(1)
}
console.log('\nall checks passed')
