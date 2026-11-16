---
taskId: 01M7JEMBXB3M0JN2TXSPKYGE28
title: 'Spike: SSH helper channel for Detached Spaces, then cut P4'
status: todo
priority: high
labels:
  - p4
  - spike
workstream: WS35
workstreamId: WS35-27
order: 74
created: '2026-11-16T15:11:55.305Z'
updated: '2026-11-16T15:11:55.305Z'
---
Spec: [[spec-hub]], H38 to H48 and **P4 cards** (P4-0).

## Goal

Prove the helper-over-`ssh` design (H38, H39, H45) before any runtime card is cut. The output is a **P4 findings** section in spec-hub plus the cut P4 cards (P4-a onward), like WS35-5 did for P2.

## Build (throwaway, gitignored harness under `.claude/ws35-p4-spike/`)

- A single bundled JS helper, run with the host's `node` and started by the system `ssh` binary, speaking JSON-RPC over stdio.
- Upload it to `~/.kleron-server/<version>/` when missing, and time this.
- Enforce the H41 boundary: a fixed op set, with fs ops confined to the space root.

## Measure, against a LAN host and a Tailscale host

1. Connect, upload and first-op time.
2. Round trips for readdir, stat and readFile on a large repo (Kleron itself). Is batching needed for Explorer expansion?
3. Chokidar on the host, events relayed: latency, and burst behaviour (`git checkout` of a big branch).
4. Ripgrep streaming results over the channel.
5. A node-pty terminal over the channel: resize, Ctrl+C, signals, a full-screen TUI (vim/htop).
6. MCP reverse tunnel: Claude, Codex and Cursor on the host each call a Kleron tool through `127.0.0.1:<port>`.
7. Preview: a Vite dev server on the host, URL scraped, port forwarded, loaded in a WebContentsView. Does HMR's websocket survive?
8. Drop the channel (kill ssh, sleep the laptop). Do the helper's children die (H13, H43)?
9. Windows client: `ssh.exe` stdio framing and the same flows.
10. A language server (e.g. typescript-language-server) spawned on the host via the existing `createTransport` stdio shape.

## Done when

- spec-hub has a **P4 findings** section with the numbers and anything that changes H38 to H48.
- P4 cards are cut in WS35 with dependencies (the provisional list is in the spec).
