---
taskId: 01KYSSCFW4JBBNZM7H6E8PC5C2
title: Packaged builds ship the Vue language servers without their dependency closure
status: in-review
priority: high
labels: []
triageKind: bug
workstream: WS15
workstreamId: WS15-18
order: 19
created: '2026-07-30T15:13:16.163Z'
updated: '2026-07-30T15:31:01.996Z'
---
`electron-builder.yml` `asarUnpack` (~line 22) enumerates the language-server packages **by name** but never their transitive runtime deps. Those deps stay inside `app.asar`, which a spawned child process cannot read — the exact reason the comment above that list gives for unpacking anything. Both Vue servers are dead in every packaged build.

Reproduced against the real artifact: `dist/0.15.0/linux-unpacked/resources/app.asar.unpacked/`.

## Verified

Closure walked from the actual dep graph (`dependencies` + non-optional `peerDependencies`) of `@vue/language-server`, `@vue/typescript-plugin`, `typescript-language-server`:

- **82 packages in the closure. 13 unpacked. 71 missing.**
- Volar boots → `Error: Cannot find module 'vscode-uri'`
- `require('@vue/typescript-plugin')` from its packaged location → `Error: Cannot find module '@vue/compiler-dom'`
- All 71 missing packages **are already inside `app.asar`** — none are dev-only, so unpacking alone is a sufficient fix. No `package.json` changes needed.

Missing set includes, beyond the reported seven: every `volar-service-*`, the whole `vscode-languageserver*` / `vscode-{css,html,json}-languageservice` stack, `emmet` + `@emmetio/*` + `@vscode/emmet-helper`, `@vscode/l10n`, `@babel/parser` + `@babel/types` (+2 helpers), the pug chain (`@vue/language-plugin-pug`, `pug-{error,lexer,parser}`, `character-parser`, `token-stream`, `is-expression`, `@johnsoncodehk/pug-beautify`), `typescript-auto-import-cache`, `vue-component-meta`, `request-light`, `jsonc-parser`, `semver`, `acorn`, `picomatch`, `entities`, `estree-walker`, `source-map-js`, `vscode-nls`, `object-assign`, and the `get-intrinsic`/`hasown`/`call-bound` chain.

## Corrections to the report

1. **The proposed fix is not sufficient.** `@vue/**` + `@volar/**` + the four named packages leaves **63 of 71 still missing** — the whole `volar-service-*` / `vscode-*-languageservice` / emmet half of Volar. Volar would trade `Cannot find module 'vscode-uri'` for `Cannot find module 'volar-service-typescript'`.
2. **`@volar/**` is already unpacked** — it landed with the rest of the block in `320bddce` (WS15-8). It is `@volar/*`'s own deps that are missing, not the scope.
3. **`typescript-language-server` has no gap.** v5.3.0 is an esbuild bundle whose only bare imports are Node builtins; it boots clean from the isolated tree. Its `typescript` comes from `--tsdk`/workspace, and `typescript/**` is unpacked. Leave it alone.
4. **The version is off.** v0.12.5 (2026-07-19) predates the LSP work entirely — at that commit `asarUnpack` had no language-server entries at all, and no 0.12.5 AppImage exists in `dist/`. The tested binary was almost certainly 0.15.0, which is what this reproduces against.
5. **`--allowLocalPluginLoads` appears nowhere** — not in Kleron's source, not in the `typescript-language-server` bundle. tsls passes the plugin via `globalPlugins` + `pluginProbeLocations`, and `serverRegistry.ts:271` sets `location: vuePluginDir`, which `resolvePackageDir(..., appDir)` resolves to the broken unpacked copy. So the "workspace fallback rescues this repo" story is unconfirmed; if there is no rescue, tsserver-backed `.vue` is broken in packaged builds for *every* project, this one included. Doesn't change the fix — worth settling only to know whether the .vue symptom is one bug or two.

The Volar half is confirmed broken everywhere regardless: `serverRegistry.ts:219-223` resolves `vueServerEntry` from `appDir` only, never the workspace, so no workspace install can substitute.

## Trap for whoever fixes this

Testing the unpacked tree **in place under `dist/` silently false-passes.** `dist/` sits inside the repo, so Node's upward `node_modules` walk from `…/dist/0.15.0/linux-unpacked/resources/app.asar.unpacked/node_modules/@vue/typescript-plugin` escapes into the repo's own `node_modules` and resolves everything. Copy the tree to `/tmp` first — that flips all 13 probe packages from OK to FAIL and is what an installed AppImage actually looks like.

```
cp -r dist/<v>/linux-unpacked/resources/app.asar.unpacked /tmp/iso/
M=/tmp/iso/app.asar.unpacked/node_modules
node $M/@vue/language-server/bin/vue-language-server.js --stdio --tsdk=$M/typescript/lib </dev/null
node -e "require(require.resolve('@vue/typescript-plugin',{paths:['$M']}))"
```

## Fix

Hand-maintaining 82 globs will drift on the next `npm update`. Two options that don't:

- **Generate the list.** A script walks the closure from the three server roots and rewrites the `asarUnpack` block; CI fails on drift. Keeps `electron-builder.yml` declarative and reviewable.
- **Close it in `afterPack`.** `scripts/electron-builder-after-pack.cjs` already exists and already post-processes the unpacked tree (`chmodNodePtySpawnHelpers`). Walk the closure against the build machine's `node_modules` and copy anything not already unpacked. Self-maintaining, no generated artifact to review.

Either way, add the smoke test — it is what turns this from "will regress" into "cannot regress": boot each server from an **isolated copy** of the packaged tree and assert a real LSP `initialize` response. It would have caught this, and it catches the next dep bump too.

## Implemented — branch `ws15/asar-lsp-closure` (`9cc83371`)

Neither option as written, but the first one's spirit without the generated artifact: the closure is computed at *build* time and fed to electron-builder through its own `extends` mechanism, so there is no list to review and nothing to drift.

- **`scripts/lsp-dependency-closure.cjs`** — walks `dependencies` + non-optional `peerDependencies` from the four roots (`typescript` is a root in its own right: both servers load it via `--tsdk`/`tsserver.path`, so nothing in the graph points at it). 90 packages.
- **`electron-builder.asar-unpack.cjs`** — owns the whole `asarUnpack` list. `electron-builder.yml` pulls it in with `extends: file:…` and no longer declares `asarUnpack` at all, because the merge *replaces* arrays rather than concatenating.
- **`afterPack` verification** — re-checks the closure against the packed output, fails the build with the exact missing list. It earned its keep immediately (see below).
- **`npm run smoke:lsp`** (`scripts/smoke-language-servers.cjs`) — copies the packaged tree to a temp dir, refuses to run if any ancestor `node_modules` exists (the false-pass trap, asserted rather than documented), then boots each server and asserts a real `initialize` response. Wired into all four `build:*` scripts.

### What the card did not know: electron-builder rewrites the layout

Path-based globs computed from this machine's `node_modules` **do not work**. electron-builder rebuilds `node_modules` from the *production* dependency graph and hoists whatever no longer conflicts, so the packed layout differs from the build machine's:

- 4 nested copies of `@vue/language-core@3.3.8` here → 1 at the app root there (the dev-only root `3.2.5` is dropped, not shipped).
- `is-expression/node_modules/acorn@7.4.1` here → root `acorn` there, and it *is* 7.4.1 — the dev-only root `8.16.0` loses.

The first packaged build with path globs failed `afterPack` on exactly those 5 packages. Globs are now matched by package **name** at any depth (`**/node_modules/<name>/**`), which is layout-independent.

### Verification

- Fresh `electron-builder --dir` on 0.15.0: **63 top-level entries** in `app.asar.unpacked/node_modules`, 58M, `afterPack` clean.
- `npm run smoke:lsp` → 3/3: `@vue/language-server` 21 capabilities, `typescript-language-server` 23 capabilities, `@vue/typescript-plugin` loads.
- Negative control, the card's exact symptom: delete `vscode-uri` from the fixed tree → **only** the Vue server fails, other two still pass.
- Negative control, pre-fix artifact: 0.14.0 → 3/3 fail.
- `npm run lint` clean (7 pre-existing warnings), `typecheck:node` clean.

Correction #5 resolves itself: `location: vuePluginDir` now points at a plugin that can actually load, so the tsserver-backed `.vue` path is fixed whether or not a workspace fallback ever rescued it.

**Unrelated blocker in the working tree:** `src/preload/index.d.ts` is gutted to `export {}` (667 lines deleted, uncommitted, not from this work). It fails `typecheck:web`, so `npm run build:*` cannot get past its typecheck gate until it is restored — the build above was run through `electron-vite build && electron-builder --dir` directly.
