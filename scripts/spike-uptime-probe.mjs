// WS31-3 spike — probe OS wake-from-sleep timers, login start and Electron's
// power APIs on the machine it runs on (Linux, macOS, Windows). Throwaway: not
// shipped, not imported by the app. Runs as an Electron main process:
//
//   npx electron scripts/spike-uptime-probe.mjs report
//   npx electron scripts/spike-uptime-probe.mjs wake [seconds]   (default 120)
//
// `report` dumps power state, what each powerSaveBlocker type actually holds
// at the OS level, and a setLoginItemSettings round trip (set, read, revert).
//
// `wake` arms an OS wake timer `seconds` from now with no admin rights first,
// then with them where the OS needs it (macOS asks for your sudo password in
// the terminal). Put the machine to sleep right after it says so and don't
// touch it. It logs powerMonitor events and JS timer drift, then reports
// whether the machine woke itself near the scheduled time. Run it again with
// the lid closed and on battery.
//
// Everything is logged to <tmpdir>/ws31-uptime-<mode>.log. Paste that file back.

import { app, powerMonitor, powerSaveBlocker } from 'electron'
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir, release, arch } from 'node:os'
import { join } from 'node:path'

const [mode = 'report', secondsArg] = process.argv.slice(2).filter((a) => !a.startsWith('-'))
const WAKE_AFTER_S = Number(secondsArg ?? 120)
const LOG = join(tmpdir(), `ws31-uptime-${mode}.log`)
const MARKER = join(tmpdir(), 'ws31-wake-fired.log')
const TASK = 'KleronWakeProbe'
const t0 = Date.now()
const m0 = performance.now()

function log(...parts) {
  const wall = ((Date.now() - t0) / 1000).toFixed(1)
  const mono = ((performance.now() - m0) / 1000).toFixed(1)
  const line = `${new Date().toISOString()} wall+${wall}s mono+${mono}s ${parts.join(' ')}`
  console.log(line)
  appendFileSync(LOG, line + '\n')
}

/** Run a command, capture everything, never throw. `interactive` lets sudo prompt. */
function run(cmd, args, { interactive = false } = {}) {
  const r = spawnSync(cmd, args, {
    encoding: 'utf8',
    stdio: interactive ? 'inherit' : 'pipe',
    windowsHide: true
  })
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim()
  return { ok: r.status === 0, status: r.status, out: r.error ? String(r.error) : out }
}

function section(title, { ok, status, out }) {
  log(`[${title}] exit=${status}${ok ? '' : ' FAILED'}\n${out}`)
}

// -EncodedCommand (UTF-16LE base64) sidesteps Windows argv quoting entirely.
const ps = (script) =>
  run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')
  ])
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms))

// --- per-OS hooks --------------------------------------------------------

function platformInfo() {
  log(
    `platform=${process.platform} release=${release()} arch=${arch()} electron=${process.versions.electron}`
  )
  log(`onBattery=${powerMonitor.isOnBatteryPower()} idle=${powerMonitor.getSystemIdleState(60)}`)
  if (process.platform === 'darwin') {
    section('sw_vers', run('sw_vers', []))
    section('pmset -g', run('pmset', ['-g']))
    section('pmset -g batt', run('pmset', ['-g', 'batt']))
    section('pmset -g sched', run('pmset', ['-g', 'sched']))
  } else if (process.platform === 'win32') {
    section('powercfg /a (sleep states; S0 = Modern Standby)', run('powercfg', ['/a']))
    section(
      'allow wake timers (RTCWAKE, AC/DC index)',
      run('powercfg', ['/query', 'SCHEME_CURRENT', 'SUB_SLEEP', 'RTCWAKE'])
    )
  } else {
    section('mem_sleep', run('cat', ['/sys/power/mem_sleep']))
    section(
      'user manager CAP_WAKE_ALARM (bit 35 of CapEff)',
      run('sh', ['-c', 'grep CapEff /proc/$(pgrep -u "$USER" -x systemd | head -1)/status'])
    )
  }
}

function osAssertions() {
  if (process.platform === 'darwin') return run('pmset', ['-g', 'assertions'])
  // Needs an elevated prompt; a FAILED here is itself a finding.
  if (process.platform === 'win32') return run('powercfg', ['/requests'])
  return run('systemd-inhibit', ['--list', '--no-legend'])
}

function armWake(at) {
  const results = []
  if (process.platform === 'darwin') {
    // pmset wants local time as "MM/dd/yy HH:mm:ss".
    const p = (n) => String(n).padStart(2, '0')
    const stamp = `${p(at.getMonth() + 1)}/${p(at.getDate())}/${String(at.getFullYear()).slice(2)} ${p(at.getHours())}:${p(at.getMinutes())}:${p(at.getSeconds())}`
    results.push(['pmset schedule wake (no sudo)', run('pmset', ['schedule', 'wake', stamp])])
    log(
      `macOS needs root for pmset schedule; enter your sudo password if asked (wake at ${stamp}).`
    )
    results.push([
      'sudo pmset schedule wake',
      run('sudo', ['pmset', 'schedule', 'wake', stamp], { interactive: true })
    ])
    results.push(['pmset -g sched', run('pmset', ['-g', 'sched'])])
    return {
      results,
      cleanup: () => run('sudo', ['-n', 'pmset', 'schedule', 'cancel', 'wake', stamp])
    }
  }
  if (process.platform === 'win32') {
    // Per-user task, limited run level, interactive logon: everything a non-admin may create.
    const iso = at.toISOString()
    const action = `Add-Content -Path '${MARKER}' -Value (Get-Date -Format o)`
    results.push([
      'Register-ScheduledTask -WakeToRun (no admin)',
      ps(
        [
          `$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -Command ${action.replace(/"/g, '\\"')}"`,
          `$t = New-ScheduledTaskTrigger -Once -At ([datetime]::Parse('${iso}').ToLocalTime())`,
          `$s = New-ScheduledTaskSettingsSet -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable`,
          `$p = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\\$env:USERNAME" -LogonType Interactive -RunLevel Limited`,
          `Register-ScheduledTask -TaskName '${TASK}' -Action $a -Trigger $t -Settings $s -Principal $p -Force | Out-String`
        ].join('; ')
      )
    ])
    results.push(['schtasks /query', run('schtasks', ['/query', '/tn', TASK, '/v', '/fo', 'list'])])
    results.push(['powercfg /waketimers', run('powercfg', ['/waketimers'])])
    return { results, cleanup: () => run('schtasks', ['/delete', '/tn', TASK, '/f']) }
  }
  const stamp = at.toLocaleString('sv-SE') // "YYYY-MM-DD HH:mm:ss", local
  results.push([
    'systemd-run --user WakeSystem=true',
    run('systemd-run', [
      '--user',
      '--unit=kleron-wake-probe',
      `--on-calendar=${stamp}`,
      '--timer-property=WakeSystem=true',
      '--timer-property=AccuracySec=1s',
      'sh',
      '-c',
      `date -Is >> ${MARKER}`
    ])
  ])
  return { results, cleanup: () => run('systemctl', ['--user', 'stop', 'kleron-wake-probe.timer']) }
}

// --- modes ---------------------------------------------------------------

async function report() {
  platformInfo()
  section('assertions: none', osAssertions())
  for (const type of ['prevent-app-suspension', 'prevent-display-sleep']) {
    const id = powerSaveBlocker.start(type)
    await sleepMs(1500)
    log(`powerSaveBlocker ${type} started=${powerSaveBlocker.isStarted(id)}`)
    section(`assertions: ${type}`, osAssertions())
    powerSaveBlocker.stop(id)
    await sleepMs(500)
  }

  if (process.platform === 'linux') {
    log('setLoginItemSettings is macOS/Windows only; Linux uses an XDG autostart .desktop file.')
    return
  }
  // Windows gets args so a login start can come up hidden; macOS can't pass args.
  const opts = process.platform === 'win32' ? { args: ['--hidden'] } : {}
  log('login item before: ' + JSON.stringify(app.getLoginItemSettings(opts)))
  try {
    app.setLoginItemSettings({ openAtLogin: true, ...opts })
    log('login item after set: ' + JSON.stringify(app.getLoginItemSettings(opts)))
  } catch (err) {
    log(`setLoginItemSettings threw: ${err}`)
  }
  app.setLoginItemSettings({ openAtLogin: false, ...opts })
  log('login item after revert: ' + JSON.stringify(app.getLoginItemSettings(opts)))
}

async function wake() {
  platformInfo()
  rmSync(MARKER, { force: true })
  let suspendedAt = null
  let resumedAt = null
  for (const ev of [
    'suspend',
    'resume',
    'lock-screen',
    'unlock-screen',
    'shutdown',
    'on-ac',
    'on-battery'
  ]) {
    powerMonitor.on(ev, () => {
      if (ev === 'suspend') suspendedAt = new Date()
      if (ev === 'resume') resumedAt = new Date()
      log(`powerMonitor ${ev} onBattery=${powerMonitor.isOnBatteryPower()}`)
    })
  }

  const at = new Date(Date.now() + WAKE_AFTER_S * 1000)
  const { results, cleanup } = armWake(at)
  for (const [title, r] of results) section(title, r)
  log(
    `>>> Wake armed for ${at.toISOString()}. PUT THE MACHINE TO SLEEP NOW (or close the lid) and don't touch it until well after that.`
  )

  // Timer drift: a one-shot due after the wake time, and a 10 s interval that reports gaps.
  const dueMs = (WAKE_AFTER_S + 30) * 1000
  setTimeout(
    () =>
      log(
        `setTimeout(${dueMs / 1000}s) fired; wall drift ${((Date.now() - t0 - dueMs) / 1000).toFixed(1)}s`
      ),
    dueMs
  )
  let last = Date.now()
  setInterval(() => {
    const now = Date.now()
    if (now - last > 15_000) log(`interval gap ${((now - last) / 1000).toFixed(1)}s (expected 10s)`)
    last = now
  }, 10_000)

  // Finish on wall-clock time, checked every 5 s, so sleep can't stretch it.
  const endAt = at.getTime() + 120_000
  while (Date.now() < endAt) await sleepMs(5000)

  const marker = existsSync(MARKER) ? readFileSync(MARKER, 'utf8').trim() : null
  const lateBy = resumedAt ? ((resumedAt - at) / 1000).toFixed(1) : null
  log('--- summary ---')
  log(`scheduled wake ${at.toISOString()}`)
  log(
    `suspend ${suspendedAt?.toISOString() ?? 'never seen'}, resume ${resumedAt?.toISOString() ?? 'never seen'}`
  )
  log(
    `resume minus scheduled: ${lateBy ?? 'n/a'}s (within ~60s means the timer woke it; much later means you did)`
  )
  log(`OS task/timer marker: ${marker ?? 'did not run'}`)
  section('cleanup', cleanup())
}

app.whenReady().then(async () => {
  rmSync(LOG, { force: true })
  log(`ws31 uptime probe mode=${mode}; log at ${LOG}`)
  try {
    if (mode === 'wake') await wake()
    else await report()
  } catch (err) {
    log(`probe crashed: ${err?.stack ?? err}`)
  }
  log(`done; paste ${LOG} back`)
  app.quit()
})
app.on('window-all-closed', () => {})
