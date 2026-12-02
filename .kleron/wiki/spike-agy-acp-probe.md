---
title: agy acp probe findings
created: '2026-11-27T16:41:21.649Z'
updated: '2026-11-27T16:41:21.649Z'
---
WS40 spike, 2026-11-27. Probe: `scripts/spike-agy-acp-probe.mjs` (modelled on the WS28-1 Kiro probe). `agy` 1.5.18 on Linux. Raw transcripts in `/tmp/agy-probe/<auth>/` (not kept). Context: `docs/provider-terms-audit.md` §2.5 and the WS40 workstream.

**Question:** can Google's official `agy acp` server cover both Kleron use cases (interactive chat and delegates) for both subscription and API key users?

**Answer, technically:** yes, for both subscriptions and API keys (on a key, edits, shell, cancel and resume weren't run; see the gap below). Nothing in the binary blocks unattended or parallel use. Whether that use is *allowed* is a terms question the probe can't settle: see the table at the end.

## Contract

- **Launch:** `agy acp --disable-telemetry`. JSON-RPC over stdio, ACP `protocolVersion: 1`. `agentInfo.name` is "Antigravity ACP Server".
- **Capabilities:** `loadSession`; `sessionCapabilities` resume, close, load, list, additionalDirectories; prompts take images and embedded context (no audio); `auth.logout`. `_meta.antigravity` advertises `tier` and `systemPrompt.append`.
- **Auth methods:** `oauth-personal` (Google sign-in), `oauth-business` (Gemini Enterprise), `gemini-api-key`, `agent-platform` (Vertex via ADC). `authenticate { methodId: "gemini-api-key" }` with `GEMINI_API_KEY` in the env switches the session to the key.
  - **Update 2026-11-27 (WS40-12):** the probe opened Google sessions with no `authenticate`. On agy 1.5.18 that now fails: `session/new` answers -32000 "Authentication required". `authenticate { methodId: "oauth-personal" }` signs in from agy's stored login at once (no browser, no token through the client) and returns the tier. Kleron now sends it on the Google sign-in, with a 15 s timeout. `agy -p` print mode never needed it.
- **Which account a session uses:** `session/new` and `session/load` return `_meta.antigravity.tier`: `{ name: "Google AI Pro", id: "g1-pro-tier" }` on a subscription, absent on an API key. Use this to show the user which account they're on, and to check that a key-only session never fell back to a subscription.
- **Config:** `configOptions` exposes `model`, `thought_level` (low/medium/high/xhigh, depending on the model) and `mode`. Modes are `default`, `accept-edits`, `auto` and `plan`. `models.availableModels` lists model × thought-level ids.
- **Models differ by auth:**
  - Subscription (AI Pro): 27 ids. Gemini 4 (Neon, Carbon, Argon, Hydrogen), Gemini 3.8 Flash, three "Orchestrator" models, **Claude Opus 5.5, Claude Sonnet 5.5 and GPT-OSS 120B**. Default `gemini-4-neon-high`. This contradicts the forum report that ACP clients only get Gemini models.
  - API key: 25 ids, Gemini only (Gemini 4 family, 3.8/3.7/3.6 Flash, 3.1 Pro). No Orchestrator, Claude or GPT-OSS. Default `gemini-3.1-pro-low`.
- **Slash commands:** sent as `available_commands_update` (e.g. `/goal`, `/compact`).

## Behaviour (subscription runs)

| Scenario | Result |
|---|---|
| Plain turn | `stopReason: end_turn`, reply streamed as `agent_message_chunk`, a `session_info_update` with a generated title, and `usage_update` (`used`/`size`; the context window is 1,048,576). The prompt response carries token usage, including cached and thought tokens. Cold first turn about 24s, later turns 7–12s. |
| Tools | `agy` reads, edits and runs shell commands **itself**: it never called the client's `fs/*`, even when they were offered. `tool_call` kinds are `read`, `edit` and `execute`; a completed edit's `tool_call_update` carries a `diff` (`path`, `newText`, and `oldText` for existing files). In `default` mode only the shell command raised `session/request_permission` (`allow_once`/`reject_once`); creating a new file didn't. **WS40-8 found why:** the workspace was in `/tmp`, which isn't a trusted folder. In a trusted folder, `default` mode asks before every write and edit (see [WS40-8](#ws40-8-gating-agy-edits-hooks-and-permission-settings)). |
| MCP | An HTTP server in `session/new.mcpServers` attaches and is callable. Tools are named `mcp_<server>_<tool>` and need permission. The conversation-scoped Kleron endpoint can attach the way it does for Kiro (WS28-8). |
| Cancel | `session/cancel` settles the turn with `stopReason: cancelled`. |
| Resume | `session/load` in a new process replays the history (`user_message_chunk` and `agent_message_chunk`) before responding, and the session remembers earlier turns. |
| Delegate shape | 3 unattended processes in parallel with `--dangerously-skip-permissions` finished in 7–12s each, with no throttling, warning or refusal. |
| Signed out | **Couldn't produce it.** An empty `HOME` (and empty XDG dirs) still ran the turn on the subscription, so the saved sign-in is stored outside `HOME`, probably the OS keyring. Testing a signed-out state needs a real `agy` logout or a separate user. |

## API key runs

Sign-in and sessions work: `authenticate` succeeded, `tier` was absent, and the Gemini-only model list came back, so the key was used and there was no fallback to the subscription.

With credit on the key's project, turns behave like the subscription runs:

| Scenario | Result |
|---|---|
| Plain turn | `end_turn`, reply "pong", about 3s (faster than the subscription's 24s cold start). |
| MCP | The probe tool attached, asked permission and returned `ECHO:alpha`. |
| Delegate shape | 3 unattended sessions in parallel with `--dangerously-skip-permissions`, each reading a file, 7–11s each, no throttling. |

`agy` prefixes tool results with `Created At:` / `Completed At:` timestamp lines (seen on both auths), and the model may repeat them in its reply. That's cosmetic, but the adapter shouldn't treat those lines as part of the tool's output.

**Billing errors.** The first key run, before credit was added, failed every turn with `Error 402 … prepayment credits are depleted` (`RESOURCE_EXHAUSTED`). That error arrives **in-band**: an `agent_message_chunk` whose text starts `⚠ agent executor error:`, followed by `stopReason: end_turn`. There is no JSON-RPC error and no stderr output. The adapter has to recognise that prefix and turn it into a real error (`agent:error` with a remedy such as "Top up AI Studio billing") rather than show it as the agent's reply.

**Gap:** on a key, edits, shell, cancel and resume weren't run. They are very likely identical, because it's the same binary and only auth differs. Close it with `--auth=apikey tools cancel load` if the adapter card wants certainty.

## Adapter notes

- **Never pass `--override_user_agent_name`.** `agy acp` has the flag; the point of moving to ACP is honest identification.
- The Kiro ACP client (`KiroAcpSession`) fits. Most of the differences are good news: no `_meta.kiro` session settings, models and modes come from standard `configOptions`, and there are no `_kiro/*` callbacks. The shared ACP plumbing should be lifted out rather than copied.
- Kleron can't route file I/O through the client the way Kiro can (`agy` does it itself), so its own permission gating relies on `session/request_permission`, plus the mode choice.
- `--process-per-session` exists (isolated worker per session) if one long-lived process ends up serving several chats.
- Show the tier in the UI, and refuse delegate dispatch whenever `tier` is present (see below).

## WS40-7: what `plan` mode does

Probed 2026-11-27 on agy 1.5.18 with the Google sign-in in a trusted git workspace (`scripts/spike-agy-acp-probe.mjs plan-allow plan-reject plan-natural`), then through Kleron's own `AgyAcpChat` in the gitignored `.claude/ws40-live/agyPlan.live.ts`.

- **Plan mode doesn't block tools.** agy can still read, edit, run commands and call MCP tools in `plan`.
- **Every workspace edit, shell command and MCP call asks first** (`session/request_permission`), including a new file, which doesn't ask in `default`. Reads don't ask. So in Kleron each one is a permission card, and allowing one lets the write happen. With an "allow everything" client and a prompt that says "do these five things, one tool call each", agy ran all five.
- **Hand-off:** with an ordinary request (or any rejected ask), agy reads and inspects, writes its own plan to `~/.gemini/antigravity-cli/brain/<session>/implementation_plan.md` (outside the workspace, no ask, `ArtifactMetadata.RequestFeedback: true`), then ends the turn and asks for approval in prose. Leaving Plan (composer back to Default) and saying "go ahead" runs it.
- **No ACP `plan` updates.** agy sometimes calls its own `update_steps` tool (a step list in `rawInput.steps`), which shows as a generic tool chip. Neither feeds Kleron's plan card, and this card left that alone.
- **Live in Kleron:** with Plan and every card denied, the workspace stayed unchanged in all three runs. A denied ask ends agy's turn.

Result: the composer offers Plan for Antigravity on agy ACP when the session's `mode` option lists `plan` (`ANTIGRAVITY_PLAN_ADAPTER`, chosen by `antigravityAdapterFor` from the catalog's `modes`). Cascade never offered it; WS40-6 deleted it.

## What the terms allow (unchanged by the probe)

| Case | Technically | Allowed |
|---|---|---|
| Subscription chat over ACP | Works | Likely (an unverified forum reply; ask Google in writing) |
| Subscription delegates over ACP | Works, nothing blocks it | **No, as far as anyone can tell.** Kleron must enforce this itself. |
| API key chat or delegates over ACP | Works | Yes. It's Google's recommended route for third-party agents. |

So a single ACP adapter could serve every Google user. Delegates are allowed only on API key or Vertex sessions, gated on the `tier` field.

## WS40-8: gating agy edits (hooks and permission settings)

Spike, 2026-11-27, `agy` 1.5.18, **Google sign-in only**: no `GEMINI_API_KEY` was available, so nothing here ran on a key or Vertex. The scenarios are `hook-*`, `gate-*`, `perm-*` and `sandbox*` in `scripts/spike-agy-acp-probe.mjs`. Each one runs the same five-step prompt (read `notes.txt`, create `new.txt`, edit `notes.txt`, `echo shell-ok`, call MCP `probe_echo`) and records the ACP frames, the hook stdin log (`/tmp/agy-probe/hooks/*.jsonl`) and the files on disk afterwards. The hook contract comes from the guide embedded in the binary (`# Lifecycle Hooks (hooks.json)`). Every row below was then checked against a live run.

### Answers

| # | Question | Answer | Evidence |
|---|---|---|---|
| 1 | Do hooks fire under `agy acp`, and from which file? | **Yes.** They load from `<workspace>/.agents/hooks.json` in trusted and untrusted folders alike, from `<gemini-dir>/config/hooks.json`, and from a plugin at `<gemini-dir>/config/plugins/<name>/hooks.json`. `SessionStart`, `PreInvocation`, `PreToolUse`, `PostToolUse` and `Stop` all fired. A handler runs with its cwd set to the folder holding its `hooks.json`. Plugin hooks also get `PLUGIN_ROOT` and `PLUGIN_DATA`. | `hook-ws`, `hook-ws-untrusted`, `hook-gemdir`, `hook-plugin` |
| 2 | Which tools hit `PreToolUse`, and what is on stdin? | **Every tool:** `read_file`, `write_file` (new files), `edit_file` (existing files), `run_command`, and MCP tools named `mcp_<server>_<tool>`. Stdin is camelCase JSON: `toolCall {id, name, args}`, `hookEventName`, `cwd`, `conversationId` (**the same value as the ACP `sessionId`**), `stepIdx`, `modelName`, `workspacePaths`, `transcriptPath` and `lastUserInput`. Args come capitalised: `write_file {Path, Content}`, `edit_file {Path, Target, Replacement}`, `run_command {CommandLine, WaitMsBeforeAsync, toolSummary}`, and MCP tools carry their own args plus `toolSummary`. The hook process **inherits agy's environment**, so a per-run token in env reaches it. `PostToolUse` carries the same `toolCall.id`. | `hook-ws` log; `KLERON_PROBE_RUN` came through in `gate-skip-deny` |
| 3 | What output denies, and what forces an ask? | `{"decision":"deny","reason":…}` fails the call with `tool call denied by pre-tool hook: <reason>`. The model sees the reason and the turn **carries on** to the next step. **`{}` with no decision also denies**, so a pass-through hook must answer `ask`. `ask` defers to agy's own policy for the current mode. `force_ask` raises a normal `session/request_permission` (`allow_once`/`reject_once`) that Kleron can answer. An edit's request carries `rawInput` and a `diff` content block, and there's exactly one request per write. **But `accept-edits` overrides `force_ask` on writes:** no request came and the writes landed. `force_ask` does hold under `--dangerously-skip-permissions` in `default` mode. **Rejecting any request ends the turn** (`end_turn`, no reply, later steps never run). | `hook-ws`, `hook-deny`, `hook-force-ask-reject`, `gate-default-force-ask`, `gate-writes-reject`, `gate-skip-force-ask` |
| 4 | Can a hook be loaded per run without touching `~/.gemini` or the repo? | **Workspace file:** a worktree's own `.agents/hooks.json`, hidden from git by `.git/info/exclude`, works. **`--gemini-dir <tmp>`:** works and **keeps the Google sign-in** (still `Google AI Pro`, since the login lives in the keyring), but it replaces the whole of `~/.gemini`, so the user's global MCP servers, settings, customizations and trusted folders are gone for that run. **Plugin:** works, but only inside a gemini dir. **`--settings`:** `agy acp` rejects it (`flags provided but not defined: -settings`; only the top-level `agy` takes it). **`--app-data-dir`:** must be relative (`must not be absolute`) and only moves CLI app data, not `config/hooks.json`. | `hook-ws`, `hook-gemdir`, `hook-plugin`, `hook-settings`, `perm-appdata-*` (round 2) |
| 5 | Fail-open or fail-closed? | **Fail-closed in every case.** A crash (exit 1), exit 2, a timeout (`signal: killed` after the handler's `timeout`) and non-JSON stdout all fail the tool call with the hook's error text. No call went through. | `hook-crash`, `hook-exit2`, `hook-timeout`, `hook-garbage` |
| 6 | Do the permission settings make edits ask, and can they be set per run? | **Not usefully.** In `default` mode, writes ask only in a **trusted** folder: a git repo under `/tmp` didn't ask, but one under `$HOME` did (only the home directory itself is trusted). Trust is a user setting (`~/.gemini/trustedFolders.json`), not a per-run one. Settings can only reach `agy acp` through a throwaway `--gemini-dir` (`<dir>/antigravity-cli/settings.json`). There, `toolPermission: "strict"` took effect (even the read asked) but **edits still didn't ask in `accept-edits`**. `permissions.ask: ["write_file(*)","edit_file(*)"]` and `permissionPreset: AGENT_PERMISSION_PRESET_REQUEST_REVIEW` had no visible effect. | `perm-default`, `perm-default-allow`, `perm-default-tmp`, `perm-default-tmp-git`, `perm-gemdir-*` |
| 7 | What does `--sandbox` confine? | **Only the network, for terminal commands.** `curl` failed (exit 6, "There were sandbox errors…"). Shell writes to `/tmp` and to `$HOME` outside the workspace went through, reading `~/.gitconfig` worked, and the file tool wrote `/tmp/…` outside the workspace in `auto` mode. In `default` mode a sandboxed shell command still asks. It doesn't confine writes. | `sandbox`, `sandbox-home` |

Hook `deny` holds in every mode tested: `default`, `accept-edits`, and `default` with `--dangerously-skip-permissions` (`gate-accept-edits-deny`, `gate-skip-deny`). That makes it the one lever that holds no matter how the session is set up.

### Recommendation

**Gate agy with a `PreToolUse` hook on every tool (`"matcher": "*"`), using the same transport as Claude, Codex and Cursor (§14.1).** The hook script forwards stdin to the gate route on the Kleron MCP server. A new `agy` codec maps `toolCall.{name,args}` to a `ToolGateCall` and answers in agy's dialect. Three rules for the codec:

- **Never answer `{}`.** It denies. "No opinion" is `{"decision":"ask"}`.
- **Familiar runs:** answer only `allow` or `deny` plus a `reason`. Never `force_ask`, because a rejection ends the turn and `accept-edits` ignores it anyway. `deny` lets the model carry on and see why, which matches how the squad gate's approvals already work (deny, file an approval, resume).
- **Chat in `default` mode:** answer `force_ask` for `write_file`/`edit_file` so every edit raises a request with a diff, trusted folder or not. Defer everything else with `ask`. In `accept-edits`/`auto`, defer everything. A rejected card ends the turn; the chat UI should say so instead of leaving it looking stalled.

**Where the hook lives:** a `.agents/hooks.json` in the run's worktree, listed in `.git/info/exclude`. Familiars already get their own worktree, so this touches neither `~/.gemini` nor tracked files. Guard the hook script on a Kleron env var, which reaches it because agy's env is inherited: without the var, answer `ask` straight away. Otherwise a stray `hooks.json` would fail closed on the user's own `agy` sessions. A Kleron-owned `--gemini-dir` also works and keeps the sign-in, but it drops the user's global agy config. Keep it as the fallback for chats in the main checkout, where writing `.agents/` into the user's repo is the worse trade. That's a call for the chat card, not this spike.

**`TOOL_GATE_BRANDS`:** the mechanism holds writes, so **D22 doesn't have to stand for agy**. But Antigravity should join only for runs on a key or Vertex sign-in. Familiars must not run on a subscription, and every run here used one. A short key or Vertex re-run of `hook-deny` and `gate-skip-deny` (`--auth=apikey`) should come before the gate ships. Hooks are a local CLI feature and shouldn't depend on the sign-in, but that isn't verified. The squad launch should refuse when `session/new` returns `_meta.antigravity.tier`.

**Strings only, not tested:** `hooks.json` appears in agy's protected-file lists (edits to it ask; `chmod` on it counts as destructive), which would make the hook hard for the agent to tamper with. An admin-enforced review can override a hook's `allow`, which doesn't apply to personal accounts.

### Follow-up cards

1. **agy gate codec + hook script:** the `agy` entry in `TOOL_HOOK_CODECS`/`SHELL_HOOK_CODECS`, an env-guarded hook script, `.agents/hooks.json` written into the worktree plus `.git/info/exclude`, and the `{}`-denies rule covered by tests.
2. **Familiar gate on Antigravity:** add `antigravity` to `TOOL_GATE_BRANDS` for key/Vertex sign-ins only (refuse when there's a `tier`), wire the run's `ToolGate` through the hook with `allow`/`deny` only, and revisit D22 in spec-familiar. This card depends on the key re-run above.
3. **Chat edit cards on agy acp:** a `force_ask` hook in `default` mode so edits raise permission cards with diffs, the chat's hook placement (worktree `.agents/` vs a Kleron `--gemini-dir`), the "rejection ended the turn" UX, and adding Antigravity to `PERMISSION_HANDLER_BRANDS` once edits ask.

## WS40-9: the gate transport, checked live

2026-11-27, `agy` 1.5.18, Google sign-in, `default` mode. The harness is `.claude/ws40-live/agyHook.live.ts` (gitignored). It runs `AgyAcpChat` in a temp git repo whose `.agents/hooks.json` comes from `ANTIGRAVITY_ADAPTER.shellGate.buildWorkspaceFiles`, with the real relay script and a real gate route behind `answerToolHook`. Every permission card is allowed, so only the hook can block.

- **Gated:** `write_file` and `edit_file` came back `tool call denied by pre-tool hook: <reason>`. The model quoted the reason, the turn carried on, and `echo shell-ok` ran. Both files stayed untouched. `read_file` and `run_command` were answered `ask` and ran. The payload's `conversationId` equalled the ACP `sessionId`, and `toolCall.id` arrived on every call.
- **Unguarded** (no `KLERON_SHELL_GATE_URL` in agy's env): the script answered `ask` without calling the gate, and the run behaved as if no hook were installed. Both writes landed.
- `.agents/` was hidden by `.git/info/exclude` (`git status` stayed clean), and the folder was gone after close.
- The hook command line runs through a shell: the quoted `/usr/bin/env ELECTRON_RUN_AS_NODE=1 "<exec>" "<script>" <wire>` form works as written.
- **Empty stdout with exit 0 lets the call through.** A broken debug wrapper (a pipeline whose node step failed while the last `tee` exited 0) printed nothing, and the writes landed. That differs from `{}`, which denies. The relay script always prints, and a failed exec exits non-zero, which fails closed. Never wrap the hook in a pipeline.
- **The env var has to go on the `agy acp` process env**, not on `AcpSessionDeps.spawnEnv`, which only reaches client terminals. The follow-up cards need a seam that puts `OpenGateHook.env` onto the agy spawn.

## WS40-11: chat edit cards, checked live

Chat keeps the hook in the checkout's `.agents/hooks.json` (not `--gemini-dir`). Every agy chat shares one script and one `hooks.json` per folder, and the gate URL is in each process's env. In `default` mode the hook answers `force_ask` for `write_file`/`edit_file` and `ask` for everything else; in any other mode it answers `ask`. On agy 1.5.18, trusted and untrusted folders alike, that gave exactly one card per write with its change. A deny ended the turn with no reply, and the chat now says so. In `auto`, writes ran with no card. See the WS40-11 card for the details.

## WS40-10: hooks on a Gemini API key

Re-ran `hook-deny` and `gate-skip-deny` with `--auth=apikey` (agy 1.5.18, 2026-11-27, `/tmp/agy-probe/apikey/`). Vertex wasn't available, so it wasn't probed. The results match the Google sign-in runs call for call:

- **`hook-deny`** (`*=deny`, default mode): `read_file`, `write_file`, `edit_file`, `run_command` and the MCP call each failed with `tool call denied by pre-tool hook: <reason>`. The model quoted every reason, the turn ended `end_turn`, and no file changed.
- **`gate-skip-deny`** (`write_file`/`edit_file` denied, everything else allowed, `--dangerously-skip-permissions`): both writes were denied with their reason and the files stayed untouched. The read, `echo shell-ok` and the MCP call ran.
- **No tier:** on the key, `session/new` returns no `_meta.antigravity.tier`. The Google sign-in returns `Google AI Pro`. So the field is a reliable signal for refusing a Familiar on a subscription.

The hook gate behaves the same on a key as on the subscription.
