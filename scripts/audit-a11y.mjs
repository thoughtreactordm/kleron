#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS script, no type annotations */
// Runtime accessibility audit (WS49-6, spec-codebase-hardening D8).
//
// Builds the app, launches it under Playwright's `_electron` with an isolated
// profile and a scratch project seeded from this repo's own board and wiki,
// walks the surfaces below and runs axe-core with the WCAG 2.2 AA rule tags on
// each. Exits 1 when any surface has a critical or serious violation, or when
// reaching one raises the app's "Unexpected error" toast.
//
//   npm run audit:a11y                    build, then audit every surface
//   npm run audit:a11y -- --no-build      reuse the last build
//   npm run audit:a11y -- --only=kanban,settings
//   npm run audit:a11y -- --json=a11y.json   full axe results per surface
//   npm run audit:a11y -- --screenshots=dir  a PNG of each surface as scanned
//   npm run audit:a11y -- --verbose       list nodes for moderate/minor too
//   npm run audit:a11y -- --headed        on Linux, use your display instead of Xvfb
//
// Nothing touches your own profile, projects or `out/`: the build goes to
// node_modules/.cache/kleron-a11y and the profile to a temp dir (HOME and
// XDG_CONFIG_HOME both point into it). On Linux it runs under `xvfb-run` when
// that is installed, so no window opens on your desktop.
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(join(repo, 'package.json'))

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const BLOCKING = new Set(['critical', 'serious'])
const VIEWPORT = { width: 1600, height: 1000 }

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, '').split('=')
    return [key, value ?? true]
  })
)

// ── Setup ───────────────────────────────────────────────────────────────────

const buildDir = join(repo, 'node_modules', '.cache', 'kleron-a11y', 'build')

function build() {
  console.log('[audit-a11y] building into node_modules/.cache/kleron-a11y …')
  try {
    execFileSync(
      process.execPath,
      [
        join(repo, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'),
        'build',
        '--outDir',
        buildDir
      ],
      // Quiet unless it fails: the build's own warnings aren't this audit's business.
      { cwd: repo, stdio: 'pipe' }
    )
  } catch (err) {
    process.stderr.write(err.stderr ?? '')
    throw new Error('the build failed (output above)')
  }
}

/** A throwaway profile with onboarding done, plus a git project to open. */
function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'kleron-a11y-'))
  const config = join(root, 'config')
  const home = join(root, 'home')
  const project = join(root, 'a11y-project')
  // Launched as `electron <main.js>`, the app is named "Electron"; unpackaged
  // builds add `-dev` (src/main/index.ts).
  const userData = join(config, 'Electron-dev')
  for (const dir of [userData, home, project]) mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({
      'experience.mode': 'advanced',
      'onboarding.completed': true,
      'onboarding.tourShown': true
    })
  )

  for (const entry of [
    '.kleron/board',
    '.kleron/wiki',
    '.kleron/board.json',
    '.kleron/workstreams.json',
    'README.md',
    'package.json',
    'src/shared'
  ]) {
    const from = join(repo, entry)
    if (existsSync(from)) cpSync(from, join(project, entry), { recursive: true })
  }
  const git = (...gitArgs) =>
    execFileSync('git', ['-c', 'user.name=a11y', '-c', 'user.email=a11y@localhost', ...gitArgs], {
      cwd: project,
      stdio: 'ignore'
    })
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'seed')
  return { root, config, home, project }
}

// ── Renderer helpers (run in the page) ──────────────────────────────────────

/** Call `fn(stores)` in the renderer, with Pinia stores looked up by id. */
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

async function settle(page, ms = 600) {
  await page.waitForTimeout(ms)
}

async function axe(page, include) {
  if (!(await page.evaluate(() => 'axe' in window))) {
    await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
  }
  // A scoped scan of nothing would pass vacuously.
  if (include && !(await page.locator(include).count())) {
    throw new Error(`nothing on screen matches ${include}`)
  }
  return page.evaluate(
    ({ tags, include }) =>
      window.axe.run(include ? { include: [include] } : document, {
        runOnly: { type: 'tag', values: tags },
        resultTypes: ['violations']
      }),
    { tags: TAGS, include }
  )
}

// ── Surfaces ────────────────────────────────────────────────────────────────

/**
 * Each surface puts the app in a state, then names what axe scans (the whole
 * document unless `include` narrows it). Order matters: later surfaces build
 * on the space the earlier ones opened.
 */
const SURFACES = [
  {
    id: 'hub',
    label: 'Hub',
    async enter(page) {
      await page.locator('#app').waitFor()
      await settle(page, 1500)
    }
  },
  {
    id: 'space',
    label: 'Space',
    async enter(page, ctx) {
      const result = await inStores(
        page,
        (s, project) => s.app.openProject({ path: project, name: 'a11y-project' }),
        ctx.project
      )
      if (!result?.ok)
        throw new Error(`couldn't open the scratch project: ${JSON.stringify(result)}`)
      await page.locator('.dv-dockview').first().waitFor({ timeout: 30_000 })
      await settle(page, 2500)
    }
  },
  {
    id: 'explorer',
    label: 'Explorer',
    include: '[data-panel-id="explorer"], .dv-groupview:has([role="tree"])',
    async enter(page) {
      await inStores(page, (s) => s.layout.ensurePanel('explorer'))
      await page.locator('[role="tree"]').first().waitFor({ timeout: 15_000 })
      await settle(page)
    }
  },
  {
    id: 'chat',
    label: 'Chat',
    async enter(page) {
      await inStores(page, (s) => s.layout.ensurePanel('chat'))
      await page.locator('textarea').first().waitFor({ timeout: 15_000 })
      await settle(page)
    }
  },
  {
    id: 'kanban',
    label: 'Kanban',
    async enter(page) {
      await inStores(page, (s) => s.layout.ensurePanel('kanban'))
      await page.locator('[data-kanban-card]').first().waitFor({ timeout: 15_000 })
      await settle(page)
    }
  },
  {
    id: 'wiki',
    label: 'Wiki',
    async enter(page) {
      await inStores(page, (s) => s.layout.ensurePanel('wiki'))
      // Open the most recent doc so rendered markdown is scanned, not just the
      // landing view. The seeded project carries this repo's wiki.
      const recent = page.getByRole('button', { name: /^Spec:/ }).first()
      await recent.waitFor({ timeout: 15_000 })
      await recent.click()
      await page.locator('.wiki-prose, .ProseMirror').first().waitFor({ timeout: 15_000 })
      await settle(page, 1000)
    }
  },
  {
    id: 'palette',
    label: 'Command Palette',
    include: '[role="dialog"]',
    async enter(page) {
      await inStores(page, (s) => s.commandPalette.open('command'))
      await page.locator('[role="dialog"] [role="listbox"]').waitFor({ timeout: 10_000 })
      await settle(page)
    },
    async leave(page) {
      await page.keyboard.press('Escape')
      await settle(page)
    }
  },
  {
    id: 'add-panel',
    label: 'Add Panel',
    include: '[role="dialog"]',
    async enter(page) {
      await page.getByRole('button', { name: 'Add panel' }).first().click()
      await page.getByPlaceholder('Search panels…').waitFor({ timeout: 10_000 })
      await settle(page)
    },
    async leave(page) {
      await page.keyboard.press('Escape')
      await settle(page)
    }
  },
  {
    id: 'settings',
    label: 'Settings',
    async enter(page) {
      await inStores(page, (s) => s.layout.ensurePanel('settings'))
      await settle(page, 1500)
    }
  },
  {
    id: 'editor',
    label: 'Editor',
    async enter(page) {
      // Opened the way a user does: a click on a file in the Explorer.
      await page
        .getByRole('treeitem', { name: /package\.json/ })
        .first()
        .click()
      await page.locator('.cm-editor').first().waitFor({ timeout: 15_000 })
      await settle(page, 1000)
    }
  },
  {
    id: 'terminal',
    label: 'Terminal',
    async enter(page) {
      await inStores(page, (s) => s.layout.ensurePanel('terminal'))
      // A fresh panel may open empty; start a (pending) terminal so the strip shows.
      const strip = page.locator('#terminal-panel [role="tab"]').first()
      await settle(page, 1000)
      if (!(await strip.isVisible())) {
        await page
          .getByRole('button', { name: 'New terminal', exact: true })
          .first()
          .click({ timeout: 15_000 })
      }
      await strip.waitFor({ timeout: 15_000 })
      await settle(page, 1000)
    }
  }
]

// ── Run ─────────────────────────────────────────────────────────────────────

function summarize(violations) {
  const counts = { critical: 0, serious: 0, moderate: 0, minor: 0 }
  for (const v of violations) counts[v.impact] = (counts[v.impact] ?? 0) + 1
  return counts
}

async function main() {
  if (!args.has('no-build') || !existsSync(join(buildDir, 'main', 'index.js'))) build()
  const only = typeof args.get('only') === 'string' ? new Set(args.get('only').split(',')) : null

  const box = sandbox()
  const { _electron } = require('playwright')
  const env = { ...process.env, XDG_CONFIG_HOME: box.config, HOME: box.home }
  delete env.ELECTRON_RENDERER_URL
  const launchArgs = [join(buildDir, 'main', 'index.js'), '--password-store=basic']
  if (env.KLERON_A11Y_XVFB) {
    // Xvfb is an X server: keep Electron off a Wayland session it may inherit.
    delete env.WAYLAND_DISPLAY
    launchArgs.push('--ozone-platform=x11')
  }

  const app = await _electron.launch({
    executablePath: require('electron'),
    args: launchArgs,
    env,
    cwd: box.project,
    timeout: 60_000
  })
  const report = []
  let failed = false
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setSize(size.width, size.height)
      win.center()
    }, VIEWPORT)
    await page.waitForLoadState('domcontentloaded')
    const onboarding = await page.getByText('Choose your experience mode').count()
    if (onboarding)
      throw new Error('the seeded profile still opened onboarding; check sandbox() settings')

    for (const surface of SURFACES) {
      if (only && !only.has(surface.id)) {
        // Still enter skipped surfaces that later ones depend on: the Hub waits
        // for the app to boot, the Space opens the project.
        if (surface.id === 'hub' || surface.id === 'space') await surface.enter(page, box)
        continue
      }
      await surface.enter(page, box)
      // An uncaught renderer error surfaces as this toast; reaching a surface
      // must not raise one (the Add panel trigger once threw on open).
      const crashToast = page.locator('li', { hasText: 'Unexpected error' }).first()
      const crashed = (await crashToast.count()) > 0
      if (crashed) {
        failed = true
        const detail = (await crashToast.innerText()).replace(/\s+/g, ' ').replace(/ Open log$/, '')
        console.log(`✖ ${surface.label.padEnd(16)} entering it raised: ${detail}`)
        // Dismiss it so the next surface starts clean.
        await crashToast
          .getByRole('button', { name: /close/i })
          .click()
          .catch(() => {
            // Already gone (toasts time out); nothing to dismiss.
          })
      }
      const result = await axe(page, surface.include)
      if (typeof args.get('screenshots') === 'string') {
        mkdirSync(resolve(args.get('screenshots')), { recursive: true })
        await page.screenshot({ path: join(resolve(args.get('screenshots')), `${surface.id}.png`) })
      }
      await surface.leave?.(page)
      const counts = summarize(result.violations)
      const blocking = result.violations.filter((v) => BLOCKING.has(v.impact))
      if (blocking.length) failed = true
      report.push({ surface: surface.label, counts, violations: result.violations })

      const tally = Object.entries(counts)
        .map(([impact, n]) => `${n} ${impact}`)
        .join(', ')
      console.log(`${blocking.length ? '✖' : '✓'} ${surface.label.padEnd(16)} ${tally}`)
      for (const v of result.violations) {
        const mark = BLOCKING.has(v.impact) ? '  ✖' : '   '
        console.log(`${mark} [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length})`)
        if (!BLOCKING.has(v.impact) && !args.has('verbose')) continue
        for (const node of v.nodes.slice(0, 5)) {
          console.log(`        ${node.target.join(' ')}`)
          const why = node.failureSummary?.split('\n').slice(1, 3).join(' ').trim()
          if (why) console.log(`          ${why.slice(0, 200)}`)
        }
        if (v.nodes.length > 5) console.log(`        … ${v.nodes.length - 5} more`)
      }
    }
  } finally {
    await app.close().catch(() => {
      // The app may already be gone after a crash; the sandbox is removed either way.
    })
    if (!args.has('keep')) rmSync(box.root, { recursive: true, force: true })
  }

  if (typeof args.get('json') === 'string') {
    writeFileSync(resolve(args.get('json')), JSON.stringify(report, null, 2))
  }
  console.log(
    failed
      ? '\n[audit-a11y] failed: critical/serious WCAG 2.2 AA violations or a renderer error (above)'
      : '\n[audit-a11y] no critical/serious WCAG 2.2 AA violations'
  )
  process.exit(failed ? 1 : 0)
}

// ── Entry: re-run under Xvfb on Linux, else audit ────────────────────────────────────────────────────────────────────

if (
  process.platform === 'linux' &&
  !args.has('headed') &&
  !process.env.KLERON_A11Y_XVFB &&
  spawnSync('which', ['xvfb-run']).status === 0
) {
  const child = spawn(
    'xvfb-run',
    [
      '-a',
      '-s',
      `-screen 0 ${VIEWPORT.width}x${VIEWPORT.height}x24`,
      process.execPath,
      ...process.argv.slice(1)
    ],
    { stdio: 'inherit', env: { ...process.env, KLERON_A11Y_XVFB: '1' } }
  )
  child.on('exit', (code) => process.exit(code ?? 1))
} else {
  main().catch((err) => {
    console.error(`[audit-a11y] ${err?.stack ?? err}`)
    process.exit(1)
  })
}
