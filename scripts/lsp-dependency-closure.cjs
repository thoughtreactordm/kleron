/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
// =============================================================================
// The runtime dependency closure of the bundled language servers
// =============================================================================
// The servers are spawned as child processes, so every module they `require`
// has to exist as a real file on disk — `app.asar` is readable only by
// Electron's own patched `fs`, which a child process does not have.
//
// `electron-builder.yml` unpacks the server packages themselves, but a package
// is useless without its dependencies, and enumerating ~80 transitive globs by
// hand rots on the next `npm update`. So the list is computed instead: walk
// `dependencies` + non-optional `peerDependencies` from the server roots,
// against the same `node_modules` the build is packing from.
//
// Consumed by `electron-builder-after-pack.cjs` (copies what the asar kept) and
// by the packaged-tree smoke test.
// =============================================================================
const fs = require('fs')
const path = require('path')

/**
 * The packages Kleron spawns directly. Everything else in the closure is here
 * because one of these reaches it.
 *
 * `typescript` is an entry in its own right: both servers load it from a
 * `--tsdk`/`tsserver.path` directory rather than by `require`, so nothing in
 * the graph points at it.
 */
const SERVER_ROOTS = [
  '@vue/language-server',
  '@vue/typescript-plugin',
  'typescript-language-server',
  'typescript'
]

/** The `<pkg>` directory in the nearest `node_modules` at or above `fromDir`. */
function resolvePackageDir(name, fromDir) {
  let current = path.resolve(fromDir)

  for (;;) {
    // Skip `node_modules/node_modules` — the walk passes through package dirs.
    if (path.basename(current) !== 'node_modules') {
      const candidate = path.join(current, 'node_modules', name)
      if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate
    }

    const parent = path.dirname(current)
    if (parent === current) return null
    current = parent
  }
}

function readManifest(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  } catch {
    return null
  }
}

/**
 * The dependency names a package needs at runtime.
 *
 * `optionalDependencies` are excluded — they are guarded by a try/catch at
 * every real call site and may not be installed at all. Optional
 * `peerDependencies` likewise; a non-optional peer is a hard require.
 */
function runtimeDependencyNames(manifest) {
  const names = new Set(Object.keys(manifest.dependencies ?? {}))
  const optionalPeers = manifest.peerDependenciesMeta ?? {}

  for (const name of Object.keys(manifest.peerDependencies ?? {})) {
    if (!optionalPeers[name]?.optional) names.add(name)
  }

  for (const name of Object.keys(manifest.optionalDependencies ?? {})) names.delete(name)

  return [...names]
}

/**
 * Every package the servers can reach, as `{ name, dir, relative }` where
 * `relative` is the path under `projectDir` — the same layout the packaged app
 * has, so a copy into `app.asar.unpacked` lands where `require` will look.
 *
 * Unresolvable names are reported rather than thrown on: a dependency that is
 * genuinely absent from `node_modules` is one the servers never load on this
 * platform, and failing the build over it would be worse than shipping without
 * it. The caller decides how loud to be.
 */
function lspDependencyClosure(projectDir, roots = SERVER_ROOTS) {
  const packages = new Map()
  const missing = []
  const queue = roots.map((name) => ({ name, fromDir: projectDir }))

  while (queue.length > 0) {
    const { name, fromDir } = queue.shift()
    const dir = resolvePackageDir(name, fromDir)

    if (!dir) {
      missing.push(name)
      continue
    }
    if (packages.has(dir)) continue

    packages.set(dir, { name, dir, relative: path.relative(projectDir, dir) })

    const manifest = readManifest(dir)
    if (!manifest) continue

    for (const dependency of runtimeDependencyNames(manifest)) {
      queue.push({ name: dependency, fromDir: dir })
    }
  }

  return { packages: [...packages.values()], missing: [...new Set(missing)] }
}

module.exports = { SERVER_ROOTS, lspDependencyClosure, resolvePackageDir }
