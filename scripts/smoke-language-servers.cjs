#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
// =============================================================================
// Do the packaged language servers actually boot?
// =============================================================================
// `afterPack` proves the dependency closure is on disk. This proves the servers
// run: each one is started from the packaged tree and has to answer a real LSP
// `initialize`. A missing module shows up as `Cannot find module` on stderr
// instead of as a silent "no IntelliSense" bug report weeks later.
//
// The tree is copied to a temp directory first, and that is not a detail —
// running it in place under `dist/` FALSE-PASSES. `dist/` sits inside the repo,
// so Node's upward `node_modules` walk from
// `…/app.asar.unpacked/node_modules/@vue/typescript-plugin` escapes into the
// repo's own `node_modules` and resolves everything the package was missing.
// A copy under /tmp is what an installed app actually looks like.
//
//   npm run smoke:lsp                      # newest build for this platform
//   npm run smoke:lsp -- <path>            # a specific build or app.asar.unpacked
//   npm run smoke:lsp -- --keep            # leave the temp tree for poking at
// =============================================================================
const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { pathToFileURL } = require('url')

const PROJECT_DIR = path.join(__dirname, '..')
const REQUEST_TIMEOUT_MS = 60_000

// ---------------------------------------------------------------------------
// Finding the packaged tree
// ---------------------------------------------------------------------------

/** Every `app.asar.unpacked` under `root`, breadth-first, bounded in depth. */
function findUnpackedTrees(root, maxDepth = 6) {
  const found = []
  let level = [root]

  for (let depth = 0; depth <= maxDepth && level.length > 0; depth++) {
    const next = []

    for (const dir of level) {
      let entries
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        continue
      }

      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const fullPath = path.join(dir, entry.name)
        if (entry.name === 'app.asar.unpacked') found.push(fullPath)
        else if (entry.name !== 'node_modules') next.push(fullPath)
      }
    }

    level = next
  }

  return found
}

/** The build directory matching the host platform, preferred over any other. */
function preferHostPlatform(trees) {
  const marker =
    process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux'
  return trees.find((tree) => tree.includes(`${path.sep}${marker}`)) ?? trees[0]
}

function resolveUnpackedTree(target) {
  if (target) {
    const absolute = path.resolve(target)
    if (path.basename(absolute) === 'app.asar.unpacked') return absolute
    const trees = findUnpackedTrees(absolute)
    if (trees.length === 0) throw new Error(`No app.asar.unpacked found under ${absolute}`)
    return preferHostPlatform(trees)
  }

  const { version } = JSON.parse(fs.readFileSync(path.join(PROJECT_DIR, 'package.json'), 'utf8'))
  const outDir = path.join(PROJECT_DIR, 'dist', version)
  const trees = findUnpackedTrees(outDir)
  if (trees.length === 0) {
    throw new Error(
      `No packaged build found under ${outDir}. Run \`npm run build:unpack\` first, ` +
        'or pass the path to an existing build.'
    )
  }
  return preferHostPlatform(trees)
}

// ---------------------------------------------------------------------------
// Isolating it
// ---------------------------------------------------------------------------

/**
 * A `node_modules` above the staging directory would resolve everything the
 * packaged tree is missing, which is precisely the failure this test exists to
 * catch. Refuse to report a pass we cannot trust.
 */
function assertNoAncestorNodeModules(dir) {
  let current = path.resolve(dir)

  for (;;) {
    const modules = path.join(current, 'node_modules')
    if (fs.existsSync(modules)) {
      throw new Error(
        `${modules} sits above the staging directory — module resolution would escape into it ` +
          'and every check would false-pass. Set KLERON_SMOKE_TMPDIR, TEMP, or TMPDIR to a directory outside any package.'
      )
    }
    const parent = path.dirname(current)
    if (parent === current) return
    current = parent
  }
}

function stagePackagedTree(unpackedTree) {
  // Windows Node ignores TMPDIR (os.tmpdir() reads TEMP/TMP there), so honor an
  // explicit TMPDIR first — otherwise a home-directory node_modules above TEMP
  // trips the guard below even when the user pointed TMPDIR elsewhere. Guard
  // TMPDIR with existsSync: POSIX shells on Windows export TMPDIR=/tmp even
  // when C:\tmp does not exist. KLERON_SMOKE_TMPDIR wins over everything.
  const tmpBase =
    process.env.KLERON_SMOKE_TMPDIR ||
    (process.env.TMPDIR && fs.existsSync(process.env.TMPDIR) ? process.env.TMPDIR : os.tmpdir())
  assertNoAncestorNodeModules(tmpBase)

  const stagingRoot = fs.mkdtempSync(path.join(tmpBase, 'kleron-lsp-smoke-'))

  const destination = path.join(stagingRoot, 'app.asar.unpacked')
  fs.cpSync(unpackedTree, destination, { recursive: true, verbatimSymlinks: true })
  return { stagingRoot, modulesDir: path.join(destination, 'node_modules') }
}

// ---------------------------------------------------------------------------
// Talking LSP
// ---------------------------------------------------------------------------

function encode(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8')
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body])
}

/** Pulls whole `Content-Length`-framed messages out of a growing buffer. */
function createDecoder(onMessage) {
  let buffer = Buffer.alloc(0)

  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk])

    for (;;) {
      const headerEnd = buffer.indexOf('\r\n\r\n')
      if (headerEnd < 0) return

      const header = buffer.subarray(0, headerEnd).toString('ascii')
      const length = /content-length:\s*(\d+)/i.exec(header)
      if (!length) {
        buffer = buffer.subarray(headerEnd + 4)
        continue
      }

      const start = headerEnd + 4
      const end = start + Number(length[1])
      if (buffer.length < end) return

      const body = buffer.subarray(start, end).toString('utf8')
      buffer = buffer.subarray(end)
      onMessage(JSON.parse(body))
    }
  }
}

/**
 * Boot a server and wait for its `initialize` result.
 *
 * Run through plain Node rather than the packaged Electron binary: what is
 * under test is module resolution inside the copied tree, and production's
 * `ELECTRON_RUN_AS_NODE` launch resolves modules identically.
 */
function initializeServer({ args, cwd, initializationOptions }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    const stderr = []
    let settled = false

    const finish = (error, result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      // `shutdown`/`exit` is the polite path; the timer is for a server that is
      // too broken to honour it. tsserver children go with the parent.
      try {
        child.stdin.write(encode({ jsonrpc: '2.0', id: 2, method: 'shutdown' }))
        child.stdin.write(encode({ jsonrpc: '2.0', method: 'exit' }))
      } catch {
        // Already dead — nothing to shut down.
      }
      setTimeout(() => child.kill('SIGKILL'), 2000).unref()
      if (error) reject(error)
      else resolve(result)
    }

    const timer = setTimeout(() => {
      finish(
        new Error(`No initialize response within ${REQUEST_TIMEOUT_MS}ms.${formatStderr(stderr)}`)
      )
    }, REQUEST_TIMEOUT_MS)

    child.stdout.on(
      'data',
      createDecoder((message) => {
        if (message.id !== 1) return
        if (message.error) finish(new Error(`initialize failed: ${JSON.stringify(message.error)}`))
        else finish(null, message.result)
      })
    )

    child.stderr.on('data', (chunk) => stderr.push(chunk.toString()))
    child.on('error', (error) => finish(error))
    child.on('exit', (code, signal) => {
      finish(new Error(`Server exited (code ${code}, signal ${signal}).${formatStderr(stderr)}`))
    })

    const rootUri = pathToFileURL(cwd).href
    child.stdin.write(
      encode({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          processId: process.pid,
          rootUri,
          workspaceFolders: [{ uri: rootUri, name: 'smoke' }],
          capabilities: {},
          initializationOptions
        }
      })
    )
  })
}

function formatStderr(chunks) {
  const text = chunks.join('').trim()
  return text ? `\n--- stderr ---\n${text.split('\n').slice(-20).join('\n')}` : ''
}

/** `require` the tsserver plugin the way tsserver's plugin loader does. */
function loadTypescriptPlugin(modulesDir, cwd) {
  return new Promise((resolve, reject) => {
    const source = `
      const entry = require.resolve('@vue/typescript-plugin', { paths: [${JSON.stringify(modulesDir)}] })
      const plugin = require(entry)
      if (plugin == null) throw new Error('@vue/typescript-plugin loaded as ' + plugin)
      process.stdout.write(entry)
    `
    const child = spawn(process.execPath, ['-e', source], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const stdout = []
    const stderr = []

    child.stdout.on('data', (chunk) => stdout.push(chunk.toString()))
    child.stderr.on('data', (chunk) => stderr.push(chunk.toString()))
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code === 0) resolve(stdout.join('').trim())
      else reject(new Error(`Plugin failed to load (exit ${code}).${formatStderr(stderr)}`))
    })
  })
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

function describeCapabilities(result) {
  const count = Object.keys(result?.capabilities ?? {}).length
  if (count === 0) throw new Error('initialize returned no capabilities')
  return `${count} capabilities`
}

async function run() {
  const args = process.argv.slice(2)
  const keep = args.includes('--keep')
  const target = args.find((arg) => !arg.startsWith('--'))

  const unpackedTree = resolveUnpackedTree(target)
  console.log(`smoke: ${unpackedTree}`)

  const { stagingRoot, modulesDir } = stagePackagedTree(unpackedTree)
  console.log(`       isolated at ${stagingRoot}\n`)

  const tsdk = path.join(modulesDir, 'typescript', 'lib')
  const checks = [
    {
      name: '@vue/language-server',
      run: async () =>
        describeCapabilities(
          await initializeServer({
            args: [
              path.join(modulesDir, '@vue', 'language-server', 'bin', 'vue-language-server.js'),
              '--stdio',
              `--tsdk=${tsdk}`
            ],
            cwd: stagingRoot,
            initializationOptions: { typescript: { tsdk } }
          })
        )
    },
    {
      name: 'typescript-language-server',
      run: async () =>
        describeCapabilities(
          await initializeServer({
            args: [
              path.join(modulesDir, 'typescript-language-server', 'lib', 'cli.mjs'),
              '--stdio'
            ],
            cwd: stagingRoot,
            initializationOptions: {
              hostInfo: 'kleron-smoke',
              tsserver: { path: path.join(tsdk, 'tsserver.js') }
            }
          })
        )
    },
    {
      name: '@vue/typescript-plugin',
      run: async () => {
        const entry = await loadTypescriptPlugin(modulesDir, stagingRoot)
        return path.relative(modulesDir, entry)
      }
    }
  ]

  let failures = 0
  for (const check of checks) {
    try {
      console.log(`  ✓ ${check.name} — ${await check.run()}`)
    } catch (error) {
      failures++
      console.error(`  ✗ ${check.name} — ${error.message}`)
    }
  }

  if (keep) console.log(`\nstaging kept at ${stagingRoot}`)
  else fs.rmSync(stagingRoot, { recursive: true, force: true })

  if (failures > 0) {
    console.error(`\n${failures} of ${checks.length} language servers are broken in this build.`)
    process.exitCode = 1
  } else {
    console.log(`\nAll ${checks.length} checks passed.`)
  }
}

run().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
