#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS script, no type annotations */
// Diagnostics coverage e2e: launches the built app under Playwright's `_electron`
// with isolated profiles and seeded corruption, then asserts the expected
// structured records land in diagnostics.jsonl (ids/counts in data, secrets absent).
//
//   npm run diagnostics:e2e                build, then run every scenario
//   npm run diagnostics:e2e -- --no-build  reuse the last build
//   npm run diagnostics:e2e -- --keep      keep sandbox profiles for inspection
import { spawnSync, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire as makeRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = makeRequire(join(repo, 'package.json'))
const VIEWPORT = { width: 1600, height: 1000 }
const SECRET_MARKER = 'SECRET-MARKER-9f3e-do-not-log'
const CORRUPT_CARD = '01KDIAGCORRUPT000000001-broken-card.md'
const VALID_CARD = '01KDIAGVALID00000000001-good-card.md'

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, '').split('=')
    return [key, value ?? true]
  })
)

const buildDir = join(repo, 'node_modules', '.cache', 'kleron-diag', 'build')

function build() {
  console.log('[diagnostics-e2e] building into node_modules/.cache/kleron-diag â€¦')
  try {
    execFileSync(
      process.execPath,
      [
        join(repo, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'),
        'build',
        '--outDir',
        buildDir
      ],
      { cwd: repo, stdio: 'pipe' }
    )
  } catch (err) {
    process.stderr.write(err.stderr ?? '')
    throw new Error('the build failed (output above)')
  }
}

function logPathFor(config) {
  return join(config, 'Electron-dev', 'logs', 'diagnostics.jsonl')
}

function readRecords(logPath) {
  if (!existsSync(logPath)) return []
  const records = []
  for (const line of readFileSync(logPath, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try {
      records.push(JSON.parse(line))
    } catch {
      records.push({ __unparseableLine: line })
    }
  }
  return records
}

async function waitForRecord(logPath, pred, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  let records = readRecords(logPath)
  while (Date.now() < deadline) {
    const hit = records.find(pred)
    if (hit) return { hit, records }
    await new Promise((r) => setTimeout(r, 500))
    records = readRecords(logPath)
  }
  return { hit: null, records }
}

function profileDir(root, settingsJson) {
  const config = join(root, 'config')
  const home = join(root, 'home')
  const userData = join(config, 'Electron-dev')
  for (const dir of [userData, home]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(userData, 'settings.json'), settingsJson)
  return { root, config, home, userData, logPath: logPathFor(config) }
}

function seededProject(root) {
  const project = join(root, 'diag-project')
  const board = join(project, '.kleron', 'board')
  mkdirSync(board, { recursive: true })
  writeFileSync(
    join(board, VALID_CARD),
    [
      '---',
      'taskId: 01KDIAGVALID00000000001',
      "title: 'Diagnostics e2e valid card'",
      'status: backlog',
      'priority: medium',
      'labels: []',
      '---',
      'A valid card the recovery path must keep.',
      ''
    ].join('\n')
  )
  writeFileSync(
    join(board, CORRUPT_CARD),
    '---\ntaskId: [unclosed\n  bad-indent: x\n   - y\n---\nBroken YAML the parser must reject.\n'
  )
  writeFileSync(join(project, 'package.json'), '{"name":"diag-project"}\n')
  const git = (...gitArgs) =>
    execFileSync(
      'git',
      ['-c', 'user.name=diag-e2e', '-c', 'user.email=diag@localhost', ...gitArgs],
      {
        cwd: project,
        stdio: 'ignore'
      }
    )
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'seed')
  return project
}

function inStores(page, fn, arg) {
  return page.evaluate(
    ({ body, arg }) => {
      const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia
      const stores = new Proxy({}, { get: (_, id) => pinia._s.get(id) })
      return new Function('stores', 'arg', `return (${body})(stores, arg)`)(stores, arg)
    },
    { body: fn.toString(), arg }
  )
}

async function launch(_electron, profile, cwd) {
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: profile.config,
    HOME: profile.home,
    APPDATA: profile.config
  }
  delete env.ELECTRON_RENDERER_URL
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: [
      join(buildDir, 'main', 'index.js'),
      '--password-store=basic',
      '--disable-gpu',
      '--no-sandbox',
      `--user-data-dir=${join(profile.config, 'Electron')}`
    ],
    chromiumSandbox: false,
    env,
    cwd,
    timeout: 60_000
  })
  const page = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setSize(size.width, size.height)
    win.center()
  }, VIEWPORT)
  await page.waitForLoadState('domcontentloaded')
  await page.locator('#app').waitFor({ timeout: 30_000 })
  await page.waitForTimeout(1500)
  return { app, page }
}

function cleanupDir(root) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 })
      return
    } catch {
      if (attempt === 2)
        console.log(`[diagnostics-e2e] warning: could not remove sandbox ${root} (left in place)`)
    }
  }
}

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok })
  console.log(`${ok ? 'âœ“' : 'âœ–'} ${name}${detail ? ` â€” ${detail}` : ''}`)
}

async function scenarioMainProfile(_electron) {
  const root = mkdtempSync(join(tmpdir(), 'kleron-diag-'))
  const profile = profileDir(
    root,
    JSON.stringify({
      'experience.mode': 'advanced',
      'onboarding.completed': true,
      'onboarding.tourShown': true
    })
  )
  const project = seededProject(root)
  const { app, page } = await launch(_electron, profile, project)
  try {
    await page.evaluate(() =>
      window.api.lspAddUserServer({ name: 'diag-probe' }, { scope: 'project' }).catch(() => null)
    )
    await page.evaluate(() =>
      window.api.lspAddUserServer({ name: 'diag-probe' }, { scope: 'project' }).catch(() => null)
    )
    const refusals = await waitForRecord(profile.logPath, (r) => r.tag === 'lsp:refused', 20_000)
    await page.waitForTimeout(1500)
    const afterRefusals = readRecords(profile.logPath).filter((r) => r.tag === 'lsp:refused')
    check(
      'ipc refusal recorded once (folded)',
      !!refusals.hit && afterRefusals.length === 1,
      `lsp:refused records=${afterRefusals.length}, msg=${JSON.stringify(refusals.hit?.msg ?? null)}`
    )
    check(
      'refusal carries channel in data, not interpolated ids in msg',
      !!refusals.hit && refusals.hit.data?.channel === 'lsp:addUserServer',
      `data=${JSON.stringify(refusals.hit?.data ?? null)}`
    )

    const opened = await inStores(
      page,
      (s, p) => s.app.openProject({ path: p, name: 'diag-project' }),
      project
    )
    check('scratch project opens', !!opened?.ok, JSON.stringify(opened)?.slice(0, 160))
    await page.locator('.dv-dockview').first().waitFor({ timeout: 30_000 })
    await inStores(page, (s) => s.layout.ensurePanel('kanban'))
    await page.locator('[data-kanban-card]').first().waitFor({ timeout: 30_000 })
    const renderedCards = await page.locator('[data-kanban-card]').count()
    check(
      'valid cards still render beside the corrupt one',
      renderedCards >= 1,
      `${renderedCards} cards`
    )

    const recovery = await waitForRecord(
      profile.logPath,
      (r) => r.tag === 'kanban:recovery' && r.data?.unparseableCount >= 1,
      30_000
    )
    const rec = recovery.hit
    check(
      'kanban recovery warns with counts in data',
      !!rec && rec.level === 'warn' && rec.data.unparseableCount === 1 && rec.data.cardCount >= 1,
      rec ? `level=${rec.level} data=${JSON.stringify(rec.data)}` : 'no record'
    )
    check(
      'corrupt filename in data.files, absent from msg',
      !!rec &&
        Array.isArray(rec.data?.files) &&
        rec.data.files.includes(CORRUPT_CARD) &&
        !rec.msg.includes(CORRUPT_CARD),
      rec?.msg ?? 'no record'
    )

    const all = readRecords(profile.logPath)
    check(
      'every log line is a structured record',
      all.length > 0 &&
        all.every((r) => r.ts && r.src && r.level && r.tag && typeof r.msg === 'string'),
      `${all.length} records`
    )
    check(
      'boot records present (page load / space)',
      all.some((r) => r.tag === 'page:load') && all.some((r) => String(r.tag).startsWith('space:')),
      [...new Set(all.map((r) => r.tag))].slice(0, 12).join(', ')
    )
  } finally {
    await app.close().catch(() => {})
    if (!args.has('keep')) cleanupDir(root)
    else console.log(`[diagnostics-e2e] kept main profile at ${root}`)
  }
}

async function scenarioCorruptSettings(_electron) {
  const root = mkdtempSync(join(tmpdir(), 'kleron-diag-cfg-'))
  const profile = profileDir(
    root,
    `{"experience.mode":"advanced","onboarding.completed":true,"x":"${SECRET_MARKER}" BROKEN`
  )
  const { app, page } = await launch(_electron, profile, root)
  try {
    check('app boots on corrupt settings', await page.locator('#app').isVisible())
    const found = await waitForRecord(
      profile.logPath,
      (r) =>
        ['settings:load', 'settings:migrate', 'store:recover'].includes(r.tag) &&
        (r.level === 'warn' || r.level === 'error'),
      20_000
    )
    check(
      'corrupt settings recorded at warn/error',
      !!found.hit,
      found.hit ? `${found.hit.tag} ${found.hit.level}: ${found.hit.msg}` : 'no matching record'
    )
    const raw = existsSync(profile.logPath) ? readFileSync(profile.logPath, 'utf8') : ''
    check(
      'seeded secret marker never reaches the log',
      !raw.includes(SECRET_MARKER),
      `${raw.length} bytes scanned`
    )
  } finally {
    await app.close().catch(() => {})
    if (!args.has('keep')) cleanupDir(root)
    else console.log(`[diagnostics-e2e] kept corrupt-settings profile at ${root}`)
  }
}

async function main() {
  if (!args.has('no-build') || !existsSync(join(buildDir, 'main', 'index.js'))) build()
  const { _electron } = require('playwright')
  await scenarioMainProfile(_electron)
  await scenarioCorruptSettings(_electron)
  const failed = results.filter((r) => !r.ok)
  console.log(
    failed.length
      ? `\n[diagnostics-e2e] failed: ${failed.length}/${results.length} checks (${failed.map((r) => r.name).join('; ')})`
      : `\n[diagnostics-e2e] all ${results.length} checks passed`
  )
  process.exit(failed.length ? 1 : 0)
}

if (
  process.platform === 'linux' &&
  !process.env.KLERON_DIAG_XVFB &&
  spawnSync('which', ['xvfb-run']).status === 0
) {
  const child = spawnSync(
    'xvfb-run',
    [
      '-a',
      '-s',
      `${VIEWPORT.width}x${VIEWPORT.height}x24`,
      process.execPath,
      ...process.argv.slice(1)
    ],
    { stdio: 'inherit', env: { ...process.env, KLERON_DIAG_XVFB: '1' } }
  )
  process.exit(child.status ?? 1)
} else {
  main().catch((err) => {
    console.error(`[diagnostics-e2e] ${err?.stack ?? err}`)
    const failed = results.filter((r) => !r.ok)
    process.exit(failed.length || results.length === 0 ? 1 : 0)
  })
}
