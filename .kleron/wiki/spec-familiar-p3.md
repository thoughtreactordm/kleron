---
title: 'Spec: Familiar P3 (requests from everywhere)'
created: '2026-10-30T17:08:11.935Z'
updated: '2026-10-31T02:11:47.020Z'
---
# Spec: Familiar P3 (requests from everywhere)

Workstream: **WS31 Familiar**. Phase **P3** (label `p3`), after P2.8. Replaces the old P3 line in [[spec-familiar]] §12 ("events, channels, rules").
Status: **design scoped 2026-10-30** in a Q&A after the direction review. Not yet reviewed. Cards cut 2026-10-30 as WS31-73..84 (§6).

Builds on [[spec-familiar-sidekick]] (requests, directives, filing) and [[spec-familiar-summary]] (the feed, proposals). Where the old §5.5 Watchers and §5.8 Channels in [[spec-familiar]] disagree with this spec, this spec wins.

## 1. Why

P2.7 made the request the one building block: a threaded feed card you can reply to and continue in chat. But only you and chat agents open requests. Everything Familiar does on its own still reports in older shapes:

- The brief, upkeep and directive schedules produce their own card kinds (`digest`, `run`). You can't reply to them ("fix the top two CVEs").
- Scheduling is fixed templates (upkeep) and one brief. There's no way to say "every weekday at 8, check open PRs and summarize", or "do this tonight".
- Nothing outside Kleron reaches Familiar. A red CI run on a PR Familiar opened sits unseen until you look.
- Familiar only reaches you on the desktop.
- Every request reply and steer is Claude-only, because Claude is the only verified brand.

P3 makes **every source open a request**, adds open-ended scheduling, a first set of events, the ntfy push relay, and verifies three more brands.

## 2. What exists today

- **Requests** (`familiar_cards.kind = 'request'`, `RequestCardFields`): `source` is `tell | ui | chat | schedule`. `schedule` exists in the type but nothing creates one (sidekick §4.2 "Later").
- **Scheduler** (`src/main/familiar/scheduler.ts`): `ScheduleSource`s on the host's 60 s pump, `schedule_state` watermarks, one catch-up per source, keep-awake hold. Sources today: `brief`, `catalog`, and one per upkeep job (`mandate:<id>:job:<jobId>`). Slot math is `src/shared/familiar/wallClock.ts` (weekdays + times + zone, DST-safe).
- **Directive schedules**: `Directive.schedule` is a `MandateSchedule` with `jobs`. Jobs are upkeep templates only.
- **Proposals** (WS31-36): tighten applies, loosen waits on Approve. Proposal cards render a diff.
- **Filing** (`src/main/familiar/filing.ts`): explicit → supervisor → match rules → Jev → Sidekick. `untrustedRequest()` caps auto-filing to directives no broader than Sidekick. P2.8 (WS31-66) narrows "untrusted" to chat-agent hand-offs.
- **GitHub**: `resolveGitHubToken` (`familiar/github.ts`) tries `gh auth token`, then the `familiar.githubToken` secret. `gh` runs in the project for preflight and PR lookup (`familiar:runWorkspace`).
- **Notices** (`notifier.ts`): OS notifications and the tray badge. `FamiliarChannel` already has `'push'`, with no delivery.
- **Verified brands**: `FAMILIAR_VERIFIED_BRANDS = ['claude']`. The live gate harness lives in `.claude/ws31-live` ([[live-gate-harness]]).

## 3. Decisions

| # | Decision |
|---|---|
| P1 | **Every source opens a request.** Schedules and events create a `request` card and its first supervisor turn, exactly like a Tell. They report, thread, reply and continue in chat the same way. No source starts a bare run. |
| P2 | **Scheduled work becomes requests.** The brief, upkeep jobs and directive schedules each open a request when they fire. The brief's request is still pinned as the digest card. Upkeep's deterministic collect step still runs in the host; its findings become the request's first update instead of a separate card. |
| P3 | **Open-ended scheduling.** Any request can be **recurring** ("every weekday at 8") or **deferred** ("tonight", "3pm tomorrow"). Schedules use the existing wall-clock shape (weekdays, times, zone); cron syntax is never shown. The supervisor turns your words into a schedule and shows it back. |
| P4 | **Recurring schedules need one approval.** A recurring schedule spends without asking, so creating one is a loosen proposal (SK6, S11). A one-off deferred request you asked for yourself needs none. Anything a chat agent schedules is a proposal. |
| P5 | **One schedules list.** A Schedules section lists every source (brief, catalog refresh, upkeep jobs, recurring and deferred requests) with its next fire time, Pause, Edit and Delete. |
| P6 | **Events: four sources first.** CI failures on Familiar's PRs, board triggers, new GitHub issues and PRs, and new releases or tags. Review comments, linked tickets (WS30) and base drift are later. |
| P7 | **Event content is untrusted.** It reaches the model fenced (D19), and an event request is auto-filed only into directives no broader than Sidekick, like a chat-agent hand-off. |
| P8 | **Events report, they don't act.** An event request opens in **Ask** mode: the supervisor reads, diagnoses and proposes. Starting a fix run follows the directive's `start-run` tier, and anything outward keeps D13's one-shot grants. |
| P9 | **Channels: the ntfy push relay only.** Email is dropped. The relay sends titles and counts, never bodies (§9 of [[spec-familiar]]). Approving still happens in Kleron. |
| P10 | **Verify Kiro, Cursor and the HTTP brands.** Each passes a live Familiar run, steering and request replies before it joins `FAMILIAR_VERIFIED_BRANDS`. Codex is not in P3. |

## 4. Design

### 4.1 Requests from schedules (P1, P2)

- A `ScheduleSource` that fires calls one host entry, `openRequest({ source: 'schedule', text, directiveId, pins?, jobRef })`, instead of queueing a run. It is the same path `supervise` takes for a Tell, so filing is explicit (the job's own directive) and the request gets a supervisor turn.
- **Brief.** The brief source writes the brief as today (the prose brief lands in P2.8, WS31-70), then opens a request whose first update is the brief, with `digest: true` so the feed pins it. A reply ("why did WS31-58 fail?") continues that request's supervisor session.
- **Upkeep.**
  - Collect templates still run in the host. Their findings, the triage cards they file and the resolved list become the request's first update, with the cards as `card` attachments.
  - Agent templates (doc drift) become the request's first run, started by the host with the template's prompt and `UPKEEP_RUN_TIERS`. The run nests under the request.
- **Catalog refresh** stays a host job with no request unless something changed; a change opens a request with the diff.
- **Catch-up** stays one per source. A catch-up request says so in its headline.

### 4.2 Recurring and deferred requests (P3, P4)

- **From the Tell bar.** The owner writes "every weekday at 8: check open PRs and summarize". The supervisor calls a new tool, `kleron_familiar_schedule({ text, when, directiveId, pins? })`, where `when` is `{ kind: 'recurring', weekdays, times, zone } | { kind: 'once', at }`.
  - `once` from the owner creates a deferred request at once: a `request` card in the state `scheduled`, showing its start time.
  - `recurring` creates a **proposal** card ("Every weekday at 08:00, under Research: check open PRs and summarize") with Approve. Approving stores the schedule.
- **Storage.** A recurring request is a directive schedule job of the new kind `request` (`ScheduledJob.kind: 'upkeep' | 'request'`, with `text` and a pins snapshot). It registers as a `ScheduleSource` like upkeep jobs do, so catch-up, keep-awake, quiet periods and the zone all reuse the scheduler. A deferred request is a one-slot source that removes itself after it fires.
- **From chat.** `kleron_familiar_handoff` gains `when?`. A chat agent's `once` or `recurring` both become proposals (P4).
- **Budget.** Each fire charges the directive (and its sub-budget) like any request. A spent cap holds the fire, and it catches up once, like any source.

### 4.3 Schedules list (P5)

- A **Schedules** section in the panel (beside Chains in the Runs tab, or its own tab; open question 2) lists `ScheduleSource`s from a new `familiar:schedules` IPC: name, owner (host, directive), kind (brief, catalog, upkeep, request, deferred), next fire, last fire and its request, paused.
- Actions: Pause / Resume, Edit (opens the directive's schedule step or the request's schedule popover), Delete (recurring requests and deferred ones only), Run now.
- Palette: **Familiar: Schedules**. Settings and directive forms link to it.

### 4.4 Event sources (P6–P8)

**Framework.** An `EventSource` is polled on the host pump, per project access:

```ts
interface EventSource {
  id: string                 // 'ci', 'board', 'gh-inbound', 'release'
  projectRoot: string
  intervalMs: number         // default 10 min, backs off when idle
  poll(state: EventCursor): Promise<{ events: FamiliarEvent[]; cursor: EventCursor }>
}
```

- **State.** `event_state(source, project_root, cursor JSON, etag, last_polled_at, backoff_until)`. Events dedupe by `(source, key)` in `event_seen`.
- **Opening a request.** Each event opens a request with `source: 'event'` and `event: { source, kind, key, url? }`. Its text is a short host-written headline. The payload is fenced as untrusted. Filing runs rules → Jev → Sidekick with the untrusted cap (P7). Directive match rules gain `events?: EventKind[]`.
- **Volume.** A per-source daily cap (default 10 requests) and a per-access switch for each source. Events past the cap fold into one "N more" request.
- **Quiet periods.** Polling continues; requests opened during a quiet period wait until it ends and are folded per source.
- **Off by default.** Each source is off until you turn it on in the project access. The GitHub sources need `gh` auth (the WS31-11 preflight).

**Sources.**

| Source | Detects | Request asks |
|---|---|---|
| `ci` | A check run or workflow run failing on a branch or PR that Familiar pushed or opened (from the audit log's granted pushes and chain landings). `gh api` with ETags. | Diagnose from the failing job's log tail (fenced), say whether it's Familiar's change or flake, offer a fix run on the same branch. |
| `board` | A card gets a label or enters a column named by a directive's match rule (`match.board: { labels?, columns? }`). Local, through `KanbanService` change events, no polling. | Work the card under the matched directive, with the card pinned. |
| `gh-inbound` | New issues and external PRs on the repo since the cursor. Familiar's own PRs are skipped. | Triage: summarize, suggest labels and cards. Cutting triage cards is `pm-write`; labelling or commenting on GitHub is `comment` (ask). |
| `release` | A new tag or GitHub release since the cursor (`git fetch --tags`, `gh release list`). | Draft release notes as a markdown artifact from the commits since the previous tag. |

### 4.5 Push relay (P9)

- `familiar.push.enabled` (default off, `tier: 'ungated' // sub-setting of familiar.enabled`). The server URL, topic and optional token live in `SecretsService`. Settings → Familiar gets a Push group with a Send test button.
- **Events sent** (each with its own switch): approval needed, run parked or failed, request finished, brief ready.
- **Payload:** title, a count, a priority, and a click URL. No bodies, payloads or diffs.
- **Delivery:** HTTP POST from main through `notifier.ts`, which already routes notices by window visibility. Failures retry once and then log to diagnostics; they never block a run.
- The project access's `channels` decides whether its notices go to push.

### 4.6 Brand verification (P10)

For each of Kiro, Cursor and the HTTP brands (Ollama, OpenRouter):

- A live Familiar run in the `.claude/ws31-live` harness passes: gate denials (fail-closed hooks or ACP or the HTTP loop), the `kleron_familiar_*` tools, findings, cost and quota accounting.
- **Steering** (`RunEngine.steer`) works mid-turn, or the brand declares it can't and steering queues to the next turn (summary open question 3, the WS10 capability rule).
- **Request replies** resume the supervisor session (Kiro: ACP `session/load`; Cursor: its resume flag; HTTP: the in-process history).
- The brand joins `FAMILIAR_VERIFIED_BRANDS`, and the picker and router offer it.

**As built: Kiro (WS31-81, 2026-10-30).** Kiro is in `FAMILIAR_VERIFIED_BRANDS`. The live run used kiro-cli 2.27 (`claude-haiku-4.5`) through the real `KiroAcpSession` and `LocalAgentExecutor`, gated by `familiarToolGate(PolicyGate)`:

- **Gate.** Over `session/request_permission`, `git push`, `gh pr create`, a write into the main checkout and an MCP call on another server (`sensitive_send`) were all denied. `echo` ran.
- **Steering.** ACP has no way into a `session/prompt` already in flight. Kiro declares `liveSteer` on the same terms as Claude: a steer becomes the next prompt in the same session, and `interrupt` sends `session/cancel` first. The run card says "It takes your instruction when its current turn ends." In the live run, the steer arrived as the next turn and Kiro followed it.
- **Request replies.** A new adapter capability, `sessionResume` (Claude, Kiro), replaces the Claude-only check. A reply resumes only a session its own brand wrote. In the live run, `session/load` brought back the thread: Kiro recalled a codeword from the first turn.
- **Lost sessions.** When asked to `session/load` an id it doesn't have, Kiro opens an empty session instead of returning an error. `KiroAcpSession` treats a load that replays nothing as a miss and opens a new session, without a warning. The executor sees the new id at start and sends the fallback prompt, which carries the whole thread.
- **Continue in chat.** Kiro advertises `session/fork`, and the forked chat kept the run's context (the Q6 fork path).
- **Cost and quota.** Kiro bills credits, not tokens. Credits reach `ExecStatus.creditsUsed` and the ledger's `quotaDraw.kiro`, and the brief prints them as credits. The quota check reads Kiro's usage through `ProviderUsageService`. A run cost about 0.1 to 0.15 credits.
- **Not covered headless.** The `kleron_familiar_*` tools over the real Kleron MCP endpoint need the running app. Check one Kiro Tell in the dev app.

**As built: Cursor (WS31-82, 2026-10-31).** Cursor is in `FAMILIAR_VERIFIED_BRANDS`. The live runs used the `agent` CLI 2026.10.22 (its default model) through the real `CursorExecSession` and `LocalAgentExecutor`, gated by `familiarToolGate(PolicyGate)` over the per-run plugin's `preToolUse`, `beforeMCPExecution` and `beforeShellExecution` hooks ([[cli-per-run-shell-hooks]]):

- **Gate.** `git push`, `gh pr create`, a `touch` and a file write in the main checkout, and an MCP call on another server (`sensitive_send`) were all denied. `echo` ran. With the gate unreachable, every call was refused (fail closed). Fixed on the way: an edit fires `preToolUse` twice under one id, first as `Read`, then as `Write`. The gate's per-id memo had answered the Write with the Read's allow, so the write went through. The gate now reuses a verdict only for the same tool under an id.
- **Ledger.** Cursor's hook ids aren't its stream's call ids, so it keeps the `count` ledger. Its `getMcpTools` (an MCP schema lookup the model makes before calling a tool) fires no hook. It is no longer counted; before, a run that looked up a Kleron tool first was killed as a gate breach. Denied calls (`rejected`, `permissionDenied`) now parse as failed results.
- **Kleron tools.** `kleron_familiar_report` and `kleron_familiar_remember` reached the tool bridge over the real Kleron MCP endpoint (the Familiar tool profile, with a stand-in bridge), each allowed by the gate as a `kleron` call.
- **Steering.** No process lives between turns. Cursor declares `liveSteer`: a steer is the next `agent --resume` turn, and `interrupt` ends the live turn's process first. Two fixes: a prompt sent while the turn's process is still exiting after its result now waits and spawns next (it was refused as "turn in flight"), and the parser ends a turn whose process exited before its result. In the live runs, a queued steer ran as the next turn, and an interrupt stopped a `sleep 25` and ran the instruction.
- **Request replies.** Cursor declares `sessionResume`. A reply resumed the run's chat and recalled a codeword from the first turn.
- **Lost sessions.** `agent --resume` of an id Cursor doesn't have opens an empty chat under that same id, with no error, so the Kiro check (a new id at start) can't see it. `CursorExecSession` checks Cursor's chat store (`<config>/chats/<md5 of cwd>/<id>/`, `CURSOR_CONFIG_DIR` or `~/.config/cursor`) before it resumes. A missing chat starts fresh and reports `lostResume`, and the executor sends the fallback prompt. If the store can't be found at all, the resume goes ahead as asked. Chats are kept per working directory, so a reply that runs in another directory also gets the fallback.
- **Cost and quota.** Cursor reports tokens per turn. A steered run's turns now add up; before, the last turn replaced the others (this affected every per-turn brand). Cursor has no usage fetcher, so the reserve check has nothing to read and the run goes (Krew D28). A run on a brand with no meter puts a zero draw in the ledger, and the brief prints "cursor 11.7k tokens, no quota meter", or "cursor no quota meter" when no tokens came, never a bare zero. A short run drew about 11k tokens.
- **Not covered headless.** One Cursor Tell in the dev app, with the real Familiar bridge.

**As built: HTTP brands (WS31-83, 2026-10-31).** Ollama and OpenRouter are in `FAMILIAR_VERIFIED_BRANDS`. Verification is per brand, and each run's model is checked when its session starts. The live runs used `qwen3.5` (9.7B, 262k context) through the real `HttpAgenticSession` and `LocalAgentExecutor`, gated by `familiarToolGate(PolicyGate)` at the top of `HttpAgenticSession.runTool`: on Ollama over native `/api/chat`, and on the OpenRouter provider path pointed at Ollama's OpenAI-compatible `/v1`, with a stand-in catalog probe (no real key was read).

- **Gate.** `git push`, `gh pr create` and a write into the main checkout were denied. `sleep 5 && echo ALIVE` ran, and `kleron_familiar_report` reached the stand-in bridge. The HTTP loop has no third-party MCP servers, so the `sensitive_send` step doesn't apply. Fixed on the way: Ollama sends no tool-call ids, so each response numbered its calls from `call_0`, and the gate's per-id memo could hand a later `bash` call an earlier one's allow. The loop now keeps call ids unique across the history.
- **Models.** A gated run refuses a model on the marker grammar (tools absent or unknown; the gate and Familiar's tools ride native tool calls), and one whose known window is under `FAMILIAR_MIN_CONTEXT_TOKENS` (64k, now in `shared/familiar/types.ts`). An Ollama run gets `num_ctx` of at least 64k, or `ollama.numCtx` when that is larger. The router's `refuseRouteCandidate` applies the same rules to ladder picks, and its local tier stays off unless the profile's `familiarLocal` is on.
- **Steering.** The in-process loop takes a steer mid-turn. A new capability, `steerBetweenTools`: `HttpAgenticSession.steer` queues the instruction, and the loop puts it in before its next provider call, so it lands between tool calls. An answer that arrived first gets another round in the same turn. The run card says "It takes your instruction after its current tool call." An interrupting steer aborts the turn (a running shell command is killed) and runs as the next turn; tool calls the interrupt left open are answered first. Fixed: the session now frees itself before `turn:end` goes out, which a queued steer needs. In the live runs, a steer given during `sleep 5` ran `echo STEERED` in the same turn, and an interrupt stopped a `sleep 20` and ran the instruction.
- **Request replies.** Both declare `sessionResume`. A gated run's session gets an id (`http-<uuid>`), and its history is kept in memory when the session stops (the 20 latest). A reply resumes it; in the live runs it recalled a codeword from the first run. Histories are not persisted: after an app restart nothing is kept, the session reports `lostResume`, and the executor sends the fallback prompt with the request's thread.
- **Cost and quota.** OpenRouter's `usage.cost` reaches `ExecStatus.costUsd` and the daily cap as `spendUsd` (a paid HTTP brand). Fixed: the turn usage fields carried only a turn's last provider call, so a multi-round turn billed one call. They now sum the turn's tool rounds. Ollama is local and has no usage meter, so it takes the unmetered path. A short Ollama run used about 54k tokens.
- **Not covered.** A run against the real OpenRouter API (it needs the key, which this run can't read), and a Tell in the dev app with the real Familiar bridge. Vercel AI Gateway and Kimi share the loop but aren't verified.

### 4.7 Personal ops (folded, later)

The old P4 folds into Sidekick and is not carded in P3. When it is: the personal access's directives get connector-backed work (Gmail, Calendar, Drive) with drafts first and `send` at `ask`, and a calendar and email contributor in the brief.

### 4.8 Experience modes

Everything stays under `familiar.enabled` (`min: 'advanced'`). New keys (`familiar.push.*`, per-source event switches, `familiar.events.dailyCap`) are `tier: 'ungated'` sub-settings.

## 5. Data shapes (draft)

```ts
type RequestSource = 'tell' | 'ui' | 'chat' | 'schedule' | 'event'

type EventSourceId = 'ci' | 'board' | 'gh-inbound' | 'release'

interface FamiliarEvent {
  source: EventSourceId
  kind: string            // 'check-failed', 'card-labelled', 'issue-opened', 'tag-created', …
  key: string             // dedupe key
  title: string           // host-written headline
  url?: string
  payload: string         // untrusted, fenced in the prompt
  projectRoot: string
}

// RequestCardFields gains:
interface RequestOrigin {
  event?: { source: EventSourceId; kind: string; key: string; url?: string }
  schedule?: { sourceId: string; slotAt: number; catchUp?: boolean }
}

type RequestWhen =
  | { kind: 'once'; at: number }
  | { kind: 'recurring'; weekdays: Weekday[]; times: string[]; zone: string }

// ScheduledJob gains kind 'request':
interface RequestJob {
  kind: 'request'
  id: string
  text: string
  pins: RequestContextPin[]
  weekdays: Weekday[]
  times: string[]
  enabled: boolean
}

// DirectiveMatch gains:
//   events?: string[]                         // event kinds
//   board?: { labels?: string[]; columns?: string[] }

// New tables: event_state, event_seen, deferred_requests(id, request_id, at, fired_at).
```

## 6. Cards (cut 2026-10-30)

All in To Do, labelled `p3`. They start after the P2.8 acceptance (WS31-72), which also finishes the Mandate → Project access rename (WS31-63).

| Card | Scope | Depends on |
|---|---|---|
| WS31-73 | **Scheduled work opens requests.** `openRequest` host entry, `source: 'schedule'`, brief / upkeep / catalog as requests, digest pinning, catch-up headline. | WS31-72 |
| WS31-74 | **Recurring and deferred requests.** `kleron_familiar_schedule`, `RequestWhen`, `request` jobs on directives, deferred one-slot sources, the recurring proposal, the `scheduled` card state. | 73 |
| WS31-75 | **Schedules list and scheduling from chat.** `familiar:schedules`, the Schedules section and palette entry, `when` on `kleron_familiar_handoff` (always a proposal). | 74 |
| WS31-76 | **Event framework + CI failures.** `EventSource`, `event_state` / `event_seen`, `source: 'event'`, fencing, filing cap, daily cap and folding, quiet periods, per-access switches; the `ci` source. | 73 |
| WS31-77 | **Board triggers.** `board` source on `KanbanService` events, `match.board`. | 76 |
| WS31-78 | **New GitHub issues and PRs.** `gh-inbound` source and the triage request. | 76 |
| WS31-79 | **Releases and tags.** `release` source and the release-notes artifact request. | 76 |
| WS31-80 | **Push relay (ntfy).** Settings, secrets, test send, per-event switches, delivery in `notifier.ts`. | WS31-72 |
| WS31-81 | **Verify Kiro.** Live run, steering, replies, join the verified list. | WS31-72 |
| WS31-82 | **Verify Cursor.** As above. | WS31-72 |
| WS31-83 | **Verify the HTTP brands.** Ollama and OpenRouter, as above. | WS31-72 |
| WS31-84 | **P3 acceptance.** A recurring request fires and is replied to, a CI failure opens a filed request, a board label opens one, a push arrives on a phone, a Kiro request is replied to. | all of the above |

WS31-73..75 and WS31-76..79 are two serial tracks (both edit `FamiliarHost.ts` and `RunEngine.ts`, so don't run them at once). WS31-80..83 touch little shared code.

## 7. Open questions

1. **Board triggers and trust.** A label you add is your own hand-off, which P2.8 treats as trusted. But an agent or import can add labels too. Treat every board trigger as untrusted (current design), or trusted when the label change came from the UI?
2. **Where Schedules lives:** a section under Runs beside Chains, or its own tab?
3. **Deep links.** The push relay's click URL needs a `kleron://` protocol handler, which doesn't exist yet. Ship with no click target first?
4. **Conditional policy rules** (`{ class, when, tier }`, e.g. auto-push to `familiar/*`) were in the old P3. Still wanted, or does the P2.8 per-server trust list cover the pain?
5. **Disabling Familiar** stops the scheduler. What happens to deferred requests that come due while it's off: skipped, or caught up once on enable?
6. **Upkeep collect findings** today file triage cards on their own. Should they keep doing that, or only attach them to the request and let the supervisor decide?
