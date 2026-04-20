# feat: wire up xterm.js for terminal integration

**Branch:** `phase-1/terminal-integration` → `main`

## Summary

- Adds `xterm@5.3.0` as the terminal emulator renderer in the UI
- Adds `@xterm/addon-fit@0.11.0` to auto-resize the xterm viewport to its container

## What This Unlocks

Provides the renderer-side terminal emulator that pairs with the `node-pty` backend wired up in `phase1/node-pty-setup`. Together these two packages form the full PTY ↔ xterm.js pipeline needed to render interactive terminal sessions in `TerminalPanel.vue`.

## Notes

`xterm` (5.x) is the last release under the legacy package name; the project will migrate to `@xterm/xterm` in a follow-up once the IPC integration is stable.

## Test Plan

- [ ] `npm run dev` launches without errors
- [ ] xterm.js terminal panel renders and accepts input

## Changes

| File                | Change                                               |
| ------------------- | ---------------------------------------------------- |
| `package.json`      | Add `xterm@5.3.0` and `@xterm/addon-fit@0.11.0` deps |
| `package-lock.json` | Lockfile update                                      |
