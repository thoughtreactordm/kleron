---
taskId: 01M8FF95S6T4JAB9VZH9ST3MJH
title: Show edit permission cards for Antigravity chats on agy acp
status: in-progress
priority: medium
labels:
  - antigravity
  - acp
  - chat
  - permissions
workstream: WS40
workstreamId: WS40-11
dependsOn:
  - 01M8FF8Q0RCTEHFZWSERK7VFCP
order: 0
created: '2026-11-27T21:41:15.684Z'
updated: '2026-11-27T22:07:45.156Z'
---
## Why

In `default` mode, `agy acp` asks before edits only when the workspace is a trusted folder (`~/.gemini/trustedFolders.json`), which is a user setting Kleron can't change per run. In any other folder, chat's Default mode shows no card for edits (WS40-8, wiki `spike-agy-acp-probe`). A hook answering `force_ask` raises exactly one `session/request_permission` per write, with `rawInput` and a `diff` content block, whether the folder is trusted or not.

## What

- In `default` mode, the chat's hook answers `force_ask` for `write_file` and `edit_file` and `ask` for everything else. In `accept-edits` and `auto` it answers `ask` for everything (agy ignores `force_ask` on writes in accept-edits anyway).
- Decide where the chat's hook lives:
  - A `.agents/hooks.json` in the checkout, kept out of git with `.git/info/exclude`. It writes a file into the user's repo.
  - Or a Kleron-owned `--gemini-dir`. That keeps the Google sign-in (it lives in the keyring) but drops the user's global agy MCP servers, settings and customizations for the session.

  Record the choice in the card or the spec.
- Render agy edit requests with the existing permission and diff cards (`toolCall.content[].diff`).
- **A rejection ends the turn** (`end_turn`, no reply). Say so in the chat instead of leaving the turn looking stalled.
- Add Antigravity to `PERMISSION_HANDLER_BRANDS` once edits ask.

## Done when

- In Default mode, an Antigravity chat shows an approval card with a diff for every new file and every edit, in a trusted folder and in an untrusted one.
- Deny blocks the write and the chat shows that the turn ended. In Accept edits mode, edits go ahead without a card.

## Decision: where the chat's hook lives

**`.agents/hooks.json` in the checkout**, the WS40-9 transport. It is hidden through `.git/info/exclude`, never written over the user's own file, and removed when the process exits. A Kleron `--gemini-dir` was rejected because it drops the user's global agy MCP servers, settings and trusted folders for the whole chat.

Chats share one hook script (`userData/agy-chat-hook/shell-gate.cjs`), and each process's gate URL travels in its own env. So every agy chat in a checkout writes the same `hooks.json` and they share it, with reference counting in `util/workspaceFiles`. A file with different content (a Familiar's gate) is still refused. If the hook can't be placed (the user's own `.agents/hooks.json`, a live Familiar run), the chat runs without it and warns once that edits won't ask.

## Verified live (agy 1.5.18, Google sign-in, 2026-11-27)

`.claude/ws40-live/agyEdit.live.ts`:

- **Default mode, untrusted folder (`/tmp`) and trusted folder (`$HOME`):** one Write card and one Edit card, each showing the change, and nothing more. Shell was still agy's own ask.
- **Deny:** the write was blocked and agy ended the turn. The chat showed "“File new.txt” was declined, so Antigravity ended its turn."
- **Auto/Accept edits:** the hook answered `ask` and the edits landed with no card.
- **Hygiene:** `git status` stayed clean, and `.agents/` was gone after the session stopped.
