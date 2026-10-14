---
title: Executors remote CLI spike (LM-16 / WS13-3)
created: '2026-07-23T22:09:24.190Z'
updated: '2026-10-12T00:00:00.000Z'
---
# Executors remote CLI spike (LM-16)

> **2026-10-12:** Ouro, the loop builder this spike was written for, has been removed. The Claude and Codex cloud executors it informed survive in `src/main/services/executors/`, where artifact **Refine with…** dispatches to them. Mentions of Ouro, guards and per-node settings below are the historical context; the env id is now `artifacts.codexCloudEnvId`.

**Date:** 2026-07-23  
**Branch:** `feat/ouro-loop-builder`  
**CLIs verified:** Claude Code `2.1.217` · Codex CLI `0.144.0`  
**Shared contract:** `src/shared/executors/remote.ts` (`RemoteExecContract` / `REMOTE_EXEC_CONTRACTS`)

Goal: lock brand-specific **dispatch → poll → apply** recipes for Ouro’s async executors (LM-17/18) without cross-copying flags.

---

## Verdict

| Brand | Async path for general Task nodes | Live smoke |
| --- | --- | --- |
| **Claude** | **Local background** via `claude --bg` + `claude agents --json` (proven) | ✅ dispatch→poll→`done` |
| **Claude** | **True cloud** via `claude --cloud` / `--teleport` (web VM) | ❌ TTY-only today — documented |
| **Codex** | **Codex Cloud** via `codex cloud exec\|list\|status\|apply` | ❌ no `ENV_ID` on this machine — docs-only |

**Recommendation for LM-17 (`ClaudeCloudExecutor`):** implement against **`claude-local-bg`** first (matches the card’s `claude --bg` wording and is scriptable). Treat `claude-web` (`--cloud`) as a follow-up once a non-TTY or PTY dispatch path exists. Do **not** pretend `ultrareview` / `ultraplan` are general Task executors — they are review/plan scoped.

**Recommendation for LM-18 (`CodexCloudExecutor`):** implement the documented `cloud exec → list/status → apply` recipe; gate on a configured `ENV_ID` (settings or per-node).

---

## Claude — local background (live-proven)

### Dispatch

```bash
claude --bg "<prompt>"
# optional: --permission-mode plan|…  --model …  --effort …  --name …
```

- Prints short id + management commands, e.g. `backgrounded · ebd0a8b9`.
- **Cannot** combine with `-p` / `--print`.
- Prompt is the **positional** argument.

### Poll

```bash
claude agents --json [--cwd <path>] [--all]
```

JSON fields used by the smoke:

| Field | Notes |
| --- | --- |
| `id` | Short id for `attach` / `logs` / `stop` |
| `sessionId` | Full UUID |
| `state` | `working` \| `blocked` \| `done` \| `failed` \| `stopped` |
| `status` | e.g. `busy` / `idle` (orthogonal to `state`) |
| `kind` | `background` \| `interactive` |
| `cwd` | Launch directory |

`--all` includes completed background sessions. Rows + in-memory logs auto-clean **~5 minutes** after exit — poll promptly.

### Cancel

```bash
claude stop <short-id>
```

### Apply / retrieve result

- `claude logs <id>` dumps an **ANSI TTY transcript** — not a clean payload for Ouro.
- Inside a git repo, background sessions isolate edits under **`.claude/worktrees/`**. “Apply” for Ouro = detect files changed in that worktree and merge/cherry-pick into the run’s working tree (LM-17 detail).
- Linked PRs may appear as `#N` on agent-view rows (“may open a draft PR” from the card) — treat as optional metadata, not the primary apply path.

### Live smoke (this spike)

1. Temp git repo under `/tmp/ouro-bg-smoke-*`
2. `claude --bg --permission-mode plan "Reply with exactly the word PONG…"` → `ebd0a8b9`
3. `claude agents --json --cwd …` → `state: working` then `state: done` (~9s)
4. `claude stop ebd0a8b9` + cleaned temp dir

---

## Claude — true cloud (documented, not live-smoked)

Hidden from `claude --help` but accepted by the CLI / docs:

| Verb | Role |
| --- | --- |
| `claude --cloud "<task>"` | Create a **Claude Code on the web** session (remote VM). `--remote` is a deprecated alias. |
| `claude --teleport [<session>]` | Pull a web session into the local terminal. |
| `/remote-env` | Select default cloud environment. |
| `claude ultrareview` | Cloud multi-agent **code review** only. |
| Ultraplan (`/ultraplan`) | Cloud **planning** only. |
| `--remote-control` / `claude remote-control` | Steer a **local** session from phone/web — not a remote sandbox. |

**Hard constraint observed:** `claude --cloud` **requires an interactive TTY**. Non-interactive / piped invocations error with: *“--cloud requires an interactive terminal…”*. Ouro’s main-process Executor cannot call it via a plain spawn without a PTY (or a future scriptable API).

Cloud sessions expose `CLAUDE_CODE_REMOTE_SESSION_ID` and may open PRs with session URLs — still no scriptable `agents --json`-equivalent list found for web sessions in this spike.

---

## Codex Cloud (docs + --help; no live ENV)

```text
codex cloud exec  --env <ENV_ID> ["prompt"]   # dispatch (optional --attempts N, --branch)
codex cloud list  [--env <ENV_ID>] [--json] [--limit N] [--cursor …]
codex cloud status <TASK_ID>
codex cloud diff   <TASK_ID> [--attempt N]
codex cloud apply  <TASK_ID> [--attempt N]    # git-apply locally
```

- `list --json` shape (official CLI reference): `{ tasks: [...], cursor? }` with per-task `id`, `url`, `title`, `status`, `updated_at`, `environment_id`, `environment_label`, `summary`, `is_review`, `attempt_total`.
- Discover `ENV_ID` via interactive `codex cloud` picker (no non-interactive env-list subcommand found).
- This machine: ChatGPT login OK; `codex cloud list --json` → `{ "tasks": [], "cursor": null }` — **no environment configured**, so live exec deferred.

### Quota (published ballpark — re-check)

| Plan | Cloud tasks (approx.) | Window |
| --- | --- | --- |
| Plus (~$20) | ~10–60 | ~5 hours |
| Pro | ~5× (or 20× on higher Pro tier) | ~5 hours |

On exhaustion, Ouro should route to a guard `notify` (per LM-18 card), not silently retry.

---

## Mapping onto `Executor`

Both brands fit the shared async seam from LM-01:

1. **`dispatch`** → return `ExecHandle` immediately (`remoteId` = short session id / task id).
2. **`poll`** → map vendor state → `ExecStatus` (`pending`/`running`/`done`/`failed`/`cancelled`). Runtime sets run status `awaiting-remote` while pending/running.
3. **`cancel`** → Claude: `claude stop`; Codex: no cancel verb found — document best-effort / leave running.
4. **apply** (post-`done`) → Claude worktree merge **or** `codex cloud apply` — brand-specific, never shared flags.

See `REMOTE_EXEC_CONTRACTS` in `src/shared/executors/remote.ts` for the typed recipes LM-17/18 should import.

---

## Do not

- Copy Codex flags onto Claude or vice versa.
- Assume `claude --bg` is a remote Anthropic VM (it is a **local supervisor** background session).
- Use `ultrareview` / `ultraplan` as the ClaudeCloudExecutor for arbitrary Task prompts.
- Rely on `claude logs` as structured output.

---

## Open follow-ups

1. PTY or official non-TTY API for `claude --cloud` so LM-17 can offer true web cloud.
2. Configure a Codex Cloud environment and re-run live `exec → list → apply` to fill `statusMap`.
3. Confirm whether Claude web sessions ever appear in `claude agents --json` (they did not during this spike).
