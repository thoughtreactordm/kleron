// Run from the repo root against an electron-vite build. No renderer changes ship.
import { _electron } from 'playwright'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'

const sample = [
  '# Release notes',
  '- Review the **new composer** and ~~remove this~~.',
  '+ Run `npm run dev` to try it.',
  '* Keep `**literal**` inside code.',
  '',
  '1. Check both themes.',
  '2. Verify wrapped lines.',
  '',
  '> The original Markdown is sent.'
].join('\n')
const drafts = [
  sample,
  '```md\n**literal**\n```\n',
  'A **long bold run with enough words to span more than one line when the window gets narrow** and *a slanted run that wraps across a few lines as well to test alignment*\n- `' +
    'abcdefghij'.repeat(12) +
    '`\n',
  '- **Launch notes** for *italic regular* with `npm run dev` and more text that wraps across several lines.\n'.repeat(
    15
  )
]

// Compare real textarea value ranges to the spans, including both edges of each character.
function measure(t) {
  const layer = t.nextElementSibling
  if (!layer?.classList.contains('composer-markdown')) throw Error('Missing composer formatting')
  if (layer.textContent !== t.value) throw Error('Draft changed')
  let caret = 0,
    selection = 0,
    lines = 0,
    i = 0
  const range = document.createRange()
  for (const span of layer.children) {
    const text = span.firstChild
    for (let j = 0; j < span.textContent.length; j++, i++) {
      if (t.value[i] === '\n') continue
      const native = t.createValueRange(i, i + 1).getBoundingClientRect()
      range.setStart(text, j)
      range.setEnd(text, j + 1)
      const rect = range.getBoundingClientRect()
      if (Math.abs(native.y - rect.y) > 1) lines++
      for (const key of ['left', 'right', 'top', 'bottom']) {
        selection = Math.max(selection, Math.abs(native[key] - rect[key]))
      }
      // Blink reports the upstream caret at a soft wrap between two spans.
      if (!j && i && t.value[i - 1] !== '\n') {
        const prev = span.previousSibling.firstChild
        range.setStart(prev, prev.length)
      }
      range.collapse(true)
      const c = t.createValueRange(i, i).getBoundingClientRect()
      const r = range.getBoundingClientRect()
      caret = Math.max(caret, Math.abs(c.x - r.x), Math.abs(c.y - r.y))
    }
  }
  return { caret, selection, lines, scroll: t.scrollTop }
}

async function run(page) {
  const ta = page.locator('textarea[aria-label="Message"]:visible').first()
  await ta.waitFor()
  const set = async (key, value) => {
    await page.evaluate(([k, v]) => window.stores.get('settings').set(k, v), [key, value])
    await wait(400)
  }
  await ta.fill(sample)
  await page.locator('.composer-markdown').first().waitFor()
  await set('chat.composerFormatting', false)
  assert.equal(await page.locator('.composer-markdown').count(), 0)
  assert.equal(await ta.inputValue(), sample)
  await set('chat.composerFormatting', true)
  await ta.evaluate((t) => t.dispatchEvent(new CompositionEvent('compositionstart')))
  assert.equal(await page.locator('.composer-markdown').count(), 0)
  await ta.evaluate((t) => t.dispatchEvent(new CompositionEvent('compositionend')))
  await page.locator('.composer-markdown').first().waitFor()
  const mono = await ta.evaluate((t) =>
    getComputedStyle(t).getPropertyValue('--kleron-type-mono-family')
  )
  for (const font of ['Nunito Sans Variable', 'Space Mono']) {
    await set('theme.overrides', font === 'Space Mono' ? { 'type.body.family': mono } : {})
    for (const zoom of [1, 1.25, 1.5]) {
      await set('appearance.uiScale', zoom)
      assert.equal(await page.evaluate(() => devicePixelRatio), zoom)
      assert.ok((await ta.evaluate((t) => getComputedStyle(t).fontFamily)).includes(font))
      const results = []
      for (const draft of drafts) {
        await ta.fill(draft)
        await page.evaluate(() => document.fonts.ready)
        await wait(100)
        const scrollable = await ta.evaluate((t) => t.scrollHeight > t.clientHeight)
        for (const fraction of scrollable ? [0, 0.5, 1] : [0]) {
          await ta.evaluate((t, f) => {
            t.scrollTop = (t.scrollHeight - t.clientHeight) * f
          }, fraction)
          await wait(80)
          const result = await ta.evaluate(measure)
          if (fraction) assert.ok(result.scroll > 0)
          results.push(result)
        }
      }
      const caret = Math.max(...results.map((r) => r.caret))
      const selection = Math.max(...results.map((r) => r.selection))
      const lines = results.reduce((n, r) => n + r.lines, 0)
      console.log(font, zoom, { caret, selection, lines })
      assert.ok(caret <= 1 && selection <= 1 && lines === 0)
    }
  }
  await set('appearance.uiScale', 1)
  await set('theme.overrides', {})
  const captures = resolve('out/ws71')
  mkdirSync(captures, { recursive: true })
  for (const mode of ['light', 'dark']) {
    await set('appearance.colorMode', mode)
    await ta.fill(sample)
    const form = ta.locator('xpath=ancestor::form')
    await form.screenshot({ path: join(captures, mode + '.png'), caret: 'initial' })
    await ta.evaluate((t) =>
      t.setSelectionRange(t.value.indexOf('Review'), t.value.indexOf(' to try'))
    )
    await form.screenshot({ path: join(captures, mode + '-selection.png') })
  }
  const draft = drafts.at(-1).repeat(3).slice(0, 3900)
  for (const enabled of [false, true, true, false]) {
    await ta.fill(draft)
    await set('chat.composerFormatting', enabled)
    await wait(200)
    const times = []
    const start = performance.now()
    for (let i = 0; i < 100; i++) {
      const before = performance.now()
      await page.keyboard.down('x')
      times.push(performance.now() - before)
      await wait(Math.max(0, start + ((i + 1) * 1000) / 30 - performance.now()))
    }
    const elapsed = performance.now() - start
    await page.keyboard.up('x')
    assert.equal(await ta.inputValue(), draft + 'x'.repeat(100))
    if (enabled) {
      await ta.evaluate(measure)
      await page.keyboard.press('x')
      assert.equal(await page.locator('.composer-markdown').count(), 0)
    }
    times.sort((a, b) => a - b)
    console.log({ enabled, keysPerSec: 100000 / elapsed, medianMs: times[49], p95Ms: times[94] })
  }
}

const root = mkdtempSync(join(tmpdir(), 'composer-'))
const config = join(root, 'config'),
  project = join(root, 'composer')
const profile = join(config, 'Electron-dev')
for (const dir of [profile, project, join(root, 'home')]) mkdirSync(dir, { recursive: true })
writeFileSync(
  join(profile, 'settings.json'),
  JSON.stringify({
    'experience.mode': 'advanced',
    'onboarding.completed': true,
    'onboarding.tourShown': true
  })
)
const env = { ...process.env, HOME: join(root, 'home'), XDG_CONFIG_HOME: config, APPDATA: config }
delete env.ELECTRON_RUN_AS_NODE
delete env.ELECTRON_RENDERER_URL
const app = await _electron.launch({
  env,
  cwd: project,
  args: [
    resolve(process.argv[2] ?? 'out', 'main/index.js'),
    '--password-store=basic',
    '--ozone-platform=x11',
    '--disable-gpu',
    '--no-sandbox',
    '--user-data-dir=' + join(config, 'Electron')
  ]
})
try {
  const page = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1050))
  await page.locator('#app').waitFor()
  await wait(1600)
  const opened = await page.evaluate((p) => {
    window.stores = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s
    return window.stores.get('app').openProject({ path: p, name: 'composer' })
  }, project)
  assert.ok(opened.ok)
  await run(page)
} finally {
  await app.close()
  rmSync(root, { recursive: true, force: true })
}
