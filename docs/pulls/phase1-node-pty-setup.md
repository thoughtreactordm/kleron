# feat: stand up node-pty native module for terminal integration

**Branch:** `phase1/node-pty-setup` → `main`

## Summary

- Installs `node-pty@1.1.0` and rebuilds the native addon against Electron 39's Node ABI using `@electron/rebuild`
- Externalizes `node-pty` from the electron-vite main process bundle (cannot be bundled — must remain as a native require)
- Adds `node-pty` to `asarUnpack` in `electron-builder.yml` so the `.node` binary is accessible at runtime outside the asar archive

## Windows Build Notes

Requires **VS 2019 Build Tools** with the **"Desktop development with C++"** workload **and** the **"MSVC v142 Spectre-mitigated libs"** individual component. Without the Spectre libs, MSBuild fails with `MSB8040`.

Rebuild command: `./node_modules/.bin/electron-rebuild -f -w node-pty`

## Smoke Test

PowerShell PTY spawned from the main process on app ready. stdout streamed back confirming the native module loads and operates correctly against Electron 39.

## What This Unlocks

Unblocks `phase1/terminal-integration` — the next branch wires up the full IPC layer (`terminal:spawn/input/resize/kill/data/exit`), `useTerminalStore`, `TerminalTab.vue`, and replaces the `TerminalPanel.vue` stub with a real xterm.js implementation.

## Test Plan

- [ ] `npm run dev` launches without native module errors
- [ ] No node-pty errors in main process console

## Changes

| File                      | Change                                                     |
| ------------------------- | ---------------------------------------------------------- |
| `package.json`            | Add `node-pty@1.1.0` dep, `@electron/rebuild@4.0.3` devDep |
| `electron.vite.config.ts` | Externalize `node-pty` in main process rollupOptions       |
| `electron-builder.yml`    | Add `**/node_modules/node-pty/**` to asarUnpack            |
| `package-lock.json`       | Lockfile update                                            |
