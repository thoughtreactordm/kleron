/* eslint-disable @typescript-eslint/no-require-imports */
// =============================================================================
// asarUnpack — computed, not hand-listed
// =============================================================================
// `electron-builder.yml` pulls this in with `extends:`. It owns the *whole*
// `asarUnpack` list, because the merge replaces arrays rather than concatenating
// them: whichever config declares the key last wins outright.
//
// The language-server half of the list is derived from the real dependency
// graph. Listing the server packages by name and stopping there is what shipped
// 0.15.0 with both Vue servers dead — the packages were unpacked, the ~80
// modules they `require` were not, and a spawned child process cannot read
// `app.asar`. `scripts/lsp-dependency-closure.cjs` walks the closure against the
// same `node_modules` the build is packing from, so a dependency bump cannot
// leave the list stale. `electron-builder-after-pack.cjs` re-checks the result
// against the packed output and fails the build if anything is still inside the
// archive.
// =============================================================================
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
    // The language servers run as child processes, which cannot read an asar —
    // only Electron's own patched `fs` can, and a spawned process does not have
    // it. `serverPaths.ts` looks for the unpacked copy these produce.
    //
    // Matched by name at any depth rather than by the path they have here:
    // electron-builder rebuilds `node_modules` from the *production* dependency
    // graph and hoists what no longer conflicts, so a package nested on this
    // machine can land at the root of the app (and vice versa). `@vue/
    // language-core` is the live example — four nested copies here, one at the
    // root there.
    ...[...new Set(packages.map((pkg) => pkg.name))].map((name) => `**/node_modules/${name}/**`)
  ]
}
