/* eslint-disable @typescript-eslint/no-require-imports */
// This file owns the whole asarUnpack list, because the extends merge replaces arrays: the config
// declaring the key last wins. Language-server packages come from
// scripts/lsp-dependency-closure.cjs; listing names alone shipped 0.15.0 with both Vue servers
// dead.
const { SERVER_ROOTS, lspDependencyClosure } = require('./scripts/lsp-dependency-closure.cjs')

const { packages, missing } = lspDependencyClosure(__dirname)

const missingRoots = missing.filter((name) => SERVER_ROOTS.includes(name))
if (missingRoots.length > 0) {
  throw new Error(
    `Cannot resolve language server package(s) ${missingRoots.join(', ')} from ${__dirname}. ` +
      'Run `npm install` before building — packaging without them ships an app with no IntelliSense.'
  )
}

// A dependency that is declared but not installed is not fatal: it is one the
// servers do not load on this platform. Say so rather than failing the build.
if (missing.length > 0) {
  console.warn(
    `asarUnpack: skipping ${missing.length} unresolved dependencies: ${missing.join(', ')}`
  )
}

module.exports = {
  asarUnpack: [
    'resources/**',
    '**/node_modules/node-pty/**',
    '**/node_modules/better-sqlite3/**',
    // rg is spawned as a child process and cannot run from inside app.asar; each platform installs only its own optional binary package.
    '**/node_modules/@vscode/ripgrep-*/**',
    // Language servers run as child processes, which cannot read app.asar; serverPaths.ts looks
    // for the unpacked copies. Match by package name at any depth: electron-builder hoists from
    // the production graph, so nested packages can land at the app root.
    ...[...new Set(packages.map((pkg) => pkg.name))].map((name) => `**/node_modules/${name}/**`)
  ]
}
