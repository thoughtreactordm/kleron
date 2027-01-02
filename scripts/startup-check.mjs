#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS script, no type annotations */
// Times the startup of packaged builds on identical throwaway profiles and fails when the new one
// is slower. Builds take turns, so load on the machine hits both alike. Never compare numbers from
// two separate runs: the same build varies more between runs than most regressions.
//
//   npm run perf:startup -- --exe <new kleron.exe> [--baseline <old kleron.exe>] [--runs 5]
//        [--spaces 10] [--cards 200] [--threshold 15] [--keep]
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { compareStartup, median } from './startup-compare.mjs'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { _electron } = createRequire(path.join(repo, 'package.json'))('playwright')

const { values: args } = parseArgs({
  options: {
    exe: { type: 'string' },
    baseline: { type: 'string' },
    runs: { type: 'string', default: '5' },
    spaces: { type: 'string', default: '10' },
    cards: { type: 'string', default: '200' },
    threshold: { type: 'string', default: '15' },
    keep: { type: 'boolean', default: false }
  }
})
if (!args.exe) {
  console.error('Usage: npm run perf:startup -- --exe <kleron.exe> [--baseline <kleron.exe>]')
  process.exit(2)
}
for (const exe of [args.exe, args.baseline]) {
  if (exe && !fs.existsSync(exe)) {
    console.error(`No such build: ${exe}`)
    process.exit(2)
  }
}

const RUNS = Number(args.runs)
/** Long enough for the spaces that load after the window to finish. */
const SETTLE_MS = 9000
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-startup-check-')))
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

// A Kleron-hosted shell sets these, and ELECTRON_RUN_AS_NODE would start the app as plain Node.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^(ELECTRON|KLERON|CLAUDE)/i.test(key))
)

function writeProject(dir, { cards, files }) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  for (let i = 0; i < files; i++) {
    fs.writeFileSync(path.join(dir, 'src', `file-${i}.ts`), `export const value${i} = ${i}\n`)
  }
  const board = path.join(dir, '.kleron', 'board')
  const wiki = path.join(dir, '.kleron', 'wiki')
  fs.mkdirSync(board, { recursive: true })
  fs.mkdirSync(wiki, { recursive: true })
  const columns = ['backlog', 'todo', 'in-progress', 'in-review', 'done']
  for (let i = 0; i < cards; i++) {
    const id = `01KSTARTUPCHECK${String(i).padStart(11, '0')}`
    const at = new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()
    const head = [
      `taskId: ${id}`,
      `title: 'Startup check card ${i}'`,
      `status: ${columns[i % columns.length]}`,
      'priority: medium',
      'labels:\n  - perf\n  - fixture',
      `order: ${i}`,
      `created: '${at}'`,
      `updated: '${at}'`
    ].join('\n')
    const body = `Card body ${i}.\n\n- [ ] one\n- [ ] two\n\n`.repeat(8)
    fs.writeFileSync(path.join(board, `${id}-card-${i}.md`), `---\n${head}\n---\n\n${body}`)
  }
  for (let i = 0; i < Math.ceil(cards / 4); i++) {
    fs.writeFileSync(path.join(wiki, `doc-${i}.md`), `# Doc ${i}\n\nSee [[doc-${i + 1}]].\n`)
  }
  const git = (...argv) => execFileSync('git', ['-C', dir, ...argv], { stdio: 'ignore' })
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('-c', 'user.name=Check', '-c', 'user.email=check@localhost', 'commit', '-qm', 'init')
}

async function launch(build) {
  const app = await _electron.launch({
    executablePath: build.exe,
    args: [`--user-data-dir=${build.profile}`],
    cwd: build.project,
    env,
    timeout: 60_000
  })
  return { app, page: await app.firstWindow() }
}

async function quit(app) {
  const { pid } = app.process()
  await Promise.race([app.close(), sleep(8000)])
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    } else process.kill(pid, 'SIGKILL')
  } catch {
    // Already closed, which is the normal case.
  }
  await sleep(500)
}

function readLog(build) {
  const file = path.join(build.profile, 'logs', 'diagnostics.jsonl')
  if (!fs.existsSync(file)) return []
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)]
      } catch {
        return [] // a line the app was still writing
      }
    })
}

/** Open every space through the app, so each build saves them in its own format. */
async function prepare(build) {
  fs.mkdirSync(build.profile, { recursive: true })
  writeProject(build.project, { cards: Number(args.cards), files: 150 })
  const others = Array.from({ length: Number(args.spaces) }, (_, i) =>
    path.join(build.dir, `space-${i}`)
  )
  for (const dir of others) writeProject(dir, { cards: 20, files: 20 })
  fs.writeFileSync(
    path.join(build.profile, 'settings.json'),
    JSON.stringify({
      'onboarding.completed': true,
      'onboarding.tourShown': true,
      'experience.mode': 'advanced',
      'diagnostics.mode': 'on'
    })
  )
  const { app, page } = await launch(build)
  await sleep(5000)
  for (const dir of [...others, build.project]) {
    await page.evaluate(
      async ([dir, name]) => {
        const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia
        await pinia._s.get('app').openProject({ path: dir, name })
      },
      [dir, path.basename(dir)]
    )
    await sleep(500)
  }
  await sleep(3000)
  await quit(app)
}

async function measure(build) {
  const seen = readLog(build).length
  const { app, page } = await launch(build)
  await sleep(SETTLE_MS)
  const seenInPage = await page.evaluate(async () => {
    const tasks = await new Promise((done) => {
      const all = []
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) all.push(Math.round(entry.duration))
      }).observe({ type: 'longtask', buffered: true })
      setTimeout(() => done(all), 200)
    })
    return { tasks, live: (await window.api.spaceList()).length }
  })
  await quit(app)
  const records = readLog(build).slice(seen)
  const startup = records.find((r) => r.tag === 'perf:startup')?.data
  if (!startup) throw new Error(`${build.name}: no perf:startup record in the log`)
  const expected = Number(args.spaces) + 1
  if (seenInPage.live !== expected) {
    throw new Error(`${build.name}: ${seenInPage.live} of ${expected} spaces came back`)
  }
  return {
    mounted: startup.mountedMs,
    window: startup.shellMs,
    ready: startup.gridMs,
    busy: seenInPage.tasks.reduce((sum, ms) => sum + ms, 0),
    longest: Math.max(0, ...seenInPage.tasks)
  }
}

const build = (name, exe) => {
  const dir = path.join(root, name)
  return {
    name,
    exe: path.resolve(exe),
    dir,
    profile: path.join(dir, 'profile'),
    project: path.join(dir, 'main-project'),
    samples: []
  }
}
const builds = [build('new', args.exe)]
if (args.baseline) builds.unshift(build('baseline', args.baseline))

let failed = false
try {
  for (const b of builds) await prepare(b)
  // The first round warms the disk cache and is thrown away.
  for (let run = 0; run <= RUNS; run++) {
    for (const b of run % 2 ? [...builds].reverse() : builds) {
      const sample = await measure(b)
      if (run > 0) b.samples.push(sample)
      console.log(`${run === 0 ? 'warm-up' : `run ${run}`}  ${b.name}`, JSON.stringify(sample))
    }
  }
  console.log(`\nMedian of ${RUNS} starts, in ms`)
  for (const b of builds) {
    const row = Object.keys(b.samples[0]).map((k) => `${k} ${median(b.samples.map((s) => s[k]))}`)
    console.log(`  ${b.name.padEnd(9)} ${row.join('  ')}`)
  }
  if (args.baseline) {
    const slower = compareStartup(builds[0].samples, builds[1].samples, Number(args.threshold))
    for (const s of slower) {
      console.error(`SLOWER: ${s.metric} went from ${s.before} to ${s.after} ms (+${s.percent}%)`)
    }
    failed = slower.length > 0
    if (!failed) console.log(`OK: nothing is more than ${args.threshold}% slower.`)
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  failed = true
} finally {
  if (args.keep) console.log(`Kept ${root}`)
  else fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
}
process.exit(failed ? 1 : 0)
