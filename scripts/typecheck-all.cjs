/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const { spawn } = require('child_process')

// The tsconfig checks are independent; run them concurrently. Resolving the
// local compiler entrypoints directly (no `npm run`, no shell) avoids the
// wrapper overhead and keeps Node 24+ from emitting DEP0190.
const tsc = require.resolve('typescript/bin/tsc')
const vueTsc = require.resolve('vue-tsc/bin/vue-tsc.js')

const CHECKS = [
  {
    name: 'typecheck:node',
    script: tsc,
    args: ['--noEmit', '-p', 'tsconfig.node.json', '--composite', 'false']
  },
  {
    name: 'typecheck:web',
    script: vueTsc,
    args: ['--noEmit', '-p', 'tsconfig.web.json', '--composite', 'false']
  },
  {
    // The remote client (spec-kleron-remote D12): its own tsconfig, because it
    // builds for an Android WebView rather than the Electron renderer.
    name: 'typecheck:remote',
    script: vueTsc,
    args: ['--noEmit', '-p', 'tsconfig.remote.json', '--composite', 'false']
  },
  {
    name: 'typecheck:packages (vite-plugin-source-map)',
    script: tsc,
    args: ['--noEmit', '-p', 'packages/vite-plugin-source-map/tsconfig.json']
  },
  {
    name: 'typecheck:packages (widget-testing)',
    script: tsc,
    args: ['--noEmit', '-p', 'packages/widget-testing/tsconfig.json']
  }
]

async function runAll() {
  const results = await Promise.all(
    CHECKS.map(
      (check) =>
        new Promise((resolve) => {
          let stdout = ''
          let stderr = ''

          const child = spawn(process.execPath, [check.script, ...check.args], {
            stdio: ['ignore', 'pipe', 'pipe']
          })

          // Buffer per check so concurrent errors never interleave.
          child.stdout.on('data', (chunk) => {
            stdout += chunk
          })
          child.stderr.on('data', (chunk) => {
            stderr += chunk
          })

          child.on('error', (err) => {
            stderr += err.message
            resolve({ name: check.name, code: 1, stdout, stderr })
          })

          child.on('close', (code) => {
            resolve({ name: check.name, code: code ?? 1, stdout, stderr })
          })
        })
    )
  )

  // Replay captured output in check order.
  for (const r of results) {
    if (r.stdout.trim() || r.stderr.trim()) {
      console.error(`\n--- ${r.name} ---\n`)
      process.stdout.write(r.stdout)
      process.stderr.write(r.stderr)
    }
  }

  const failed = results.filter((r) => r.code !== 0).map((r) => r.name)
  if (failed.length > 0) {
    console.error(`\ntypecheck failed: ${failed.join(', ')}`)
    process.exit(1)
  }
}

runAll()
