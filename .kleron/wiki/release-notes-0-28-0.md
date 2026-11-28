---
title: 'Release notes draft: 0.28.0'
created: '2026-11-27T15:00:00.000Z'
updated: '2026-11-27T15:00:00.000Z'
---
# Release notes draft: 0.28.0

Draft, kept by the weekly docs pass. Version from `package.json` on `0-28-0/integration` (0.28.0-rc.6). Release date: not set.

Covers pull requests merged into `0-28-0/integration` since 0.27.5 shipped (#198, 2026-11-13), up to #222. Test-only and internal changes are left out (#221, #222). Much of 0.28.0 landed as direct commits with no pull request; those are summarised at the end.

## Added

- **Tool Round Limit for delegates.** Settings → Delegation sets how many tool rounds a delegate on an HTTP model (such as Ollama) may take, from 1 to 50 (default 10). At the limit the model gets one last turn to wrap up. (#212)
- **Ollama keep-alive.** Settings → Agent Runtimes → Local Agent Loop sets how long Ollama keeps a model loaded after a chat or delegate request. The default leaves it to Ollama. (#212)
- **Ollama thinking levels and cached tokens.** Ollama chats send a think level where the model supports one, show thinking live, and count cached prompt tokens. (#212)
- **Switch for reading Claude Code and Codex logins.** Settings → Chat → "Read Claude Code and Codex Logins" (on by default). Turned off, Kleron reads none of those CLIs' credential files and makes no usage requests for them; the usage HUD says "usage reading off". The setting explains what is read and where it goes. (#216)
- **Delegate cards show progress.** A running delegate's card shows its last tool call and the files it has written. (#215)

## Changed

- **Ollama's default context is now 16k** (`ollama.numCtx` 8192 → 16384). Models left at the default use more memory. (#212)
- **The plaintext secrets fallback is off by default.** On a system with no keyring, saving an API key now fails with a message saying how to fix it, instead of storing the key unencrypted. Installs that already have unencrypted keys keep the fallback on. (#220)
- **settings.json in the editor hides your keys.** Opening settings.json from Kleron blanks every stored secret. Saving keeps them, and a save that tries to change a key is refused with a pointer to Settings → Providers. The file is kept readable by your user only. (#220)
- **Cursor chats no longer write to your project.** Kleron's MCP connection reaches Cursor through a plugin in Kleron's own data folder, not `.cursor/mcp.json` in the repo. An entry an earlier Kleron left there is cleaned up. (#217)
- **Discord webhook tokens are encrypted** in the squad database, like bot tokens already were. Without a keyring (and with the fallback off), Familiars post from the bot instead of a webhook. (#218)
- **Kleron's local MCP server is harder to reach.** It refuses requests from browsers and from any host name other than localhost. Claude's and Codex's session tokens no longer appear on the command line. (#219)
- **Usage requests name Kleron.** The Claude and Codex usage readers send a `Kleron/<version>` user agent. (#216)
- **Delegate diagnostics.** Every delegate run, for every brand, writes start, tool and end lines with its job id to the diagnostics log. Each `kleron_delegate_await` reply names its job. (#212, #215)
- **Dependency updates,** including Nuxt UI 4.13 and Electron 45.4. (#214)

## Fixed

- A reply that is streaming when you switch project or quit keeps the text written so far. (#212)
- After you change the model in the composer, the next message is answered by the new model, within a brand or across brands. (#212)
- The main chat, the one with the history sidebar, stays in the centre group. Before, it could move to another group that also held a chat. (#212)
- Switching space no longer stalls the app while it re-scans PATH for language servers. A language server you install while Kleron runs is picked up on an `lsp.json` edit, a PATH change or a restart. (#212)
- A delegate never runs in your home folder when its session's folder is missing; it runs in the session's project. (#212)
- An HTTP delegate that gives no real answer fails, and a wrong preload path fails with "Preload failed". One delegate runs at a time per local Ollama server. (#212)
- Delegate job ids no longer repeat after a restart, so an old card can't show a new job's text. (#215)
- An await that ends before the job does reports the job as still running. (#215)
- Whole-project checks (such as lint) are no longer in the default delegate shell allowlist. (#215)
- JSON settings values containing `//`, such as URLs, no longer make settings.json read as empty. (#220)

## Landed without a pull request (direct commits)

These shipped on `0-28-0/integration` as direct commits. Wording to be checked against [[spec-hub]] and [[spec-familiar-squad]] before release.

- **Hub and Spaces (WS35).** A Hub page with its own chat, a Spaces strip and column backed by a persistent space registry (replacing recent projects), several live spaces at once with Suspend and Close, a Needs you inbox that answers permissions inline, and Hub dispatch tools.
- **Familiar squad (WS37).** Familiars load from `~/.kleron/familiars`, run jobs on schedules and Agent To Do cards in their own worktrees, hand work back for merges, posts, deletes and spend, and show up as tiles and threads in the Hub. Includes squad memory, Cid's cross-space brief, ntfy pings, a per-space "Familiars work here" switch, and Discord chat with per-Familiar webhooks.
- **Editor:** formats with the file's own project Prettier, and asks before a project switch, close or quit drops unsaved tabs.
