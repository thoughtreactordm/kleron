/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
// Computes the runtime dependency closure of the bundled language servers. They run as child
// processes, which cannot read app.asar, so every module they require must exist as a real file.
// Shared by the after-pack check and the packaged-tree smoke test.
const fs = require('fs')
const path = require('path')

/**
 * Packages Kleron spawns directly; the rest of the closure is reached through these. `typescript`
 * is listed because both servers load it from a `--tsdk`/`tsserver.path` directory, so nothing in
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
 * Names a package needs at runtime: `dependencies` plus non-optional peers. `optionalDependencies`
 * and optional peers are left out because every real call site guards them with try/catch and they
 * may not be installed.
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
 * Returns each reachable package as `{ name, dir, relative }`, with `relative` under projectDir,
 * the layout the packaged app uses. Unresolvable names are reported, not thrown, since the servers
 * never load a dependency that is absent on this platform.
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
