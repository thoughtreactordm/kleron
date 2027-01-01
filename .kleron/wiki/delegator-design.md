---
title: Delegator Design
created: '2026-07-09T16:35:11.639Z'
updated: '2026-07-09T16:35:11.639Z'
---
# Delegator Design

Decision ledger from the interactive WS7 scoping session (2026-07-09). Governs the WS7 cards. Context: [[pre-1-0-backlog-triage]] (Item 23), runtime foundation: [[kra-runtime-design]].

**Concept:** orchestrator agents offload bounded subtasks to cheaper models via explicit Kleron MCP tools. The core value is *context protection* — a cheap model reads/digests large content so it never enters the orchestrator's context — plus cost/latency tuning.

---

## Decisions (Q&A locked)

### Q1 — Execution targets (v1)
**Ollama + Claude CLI one-shots.** Two runners:
- **KRA bounded run** — new one-shot harness over `runLoop` (`src/main/adapters/http-agentic/loop.ts:144`). The existing `HttpAgenticSession` is persistent/broadcast-only and unusable for this; the harness drives the loop with a fresh message array, a text-collecting `TurnEmitter`, its own `AbortController` + wall-clock timeout, and *returns* final text + token totals.
- **Claude CLI one-shot** — `claude -p --output-format json --model <m>`, lifted from the Professor extraction backend (`src/main/services/professor/extraction/backends.ts:102-158`: spawn + login-shell PATH + stdin prompt + timeout/SIGKILL). `--output-format json` yields `.result` + `.usage` + `.total_cost_usd`.

Delegate ids are **brand-qualified**: `ollama:<model>`, `claude:<model>`. OpenRouter/Kimi slot in when their WS2 adapters land; Codex/Cursor one-shots are a possible follow-on, not v1.

### Q2 — Delegate capabilities
**Read-only tool loop**, bounded (~10 iterations): file read + grep core tools, `wiki_read`, `wiki_search`. No writes, no gateOr-requiring tools. Enables "read X and summarize" without content transiting the orchestrator.

**Superseded by WS14-10 (writeable delegate).** The loop is still bounded at ~10 iterations, but the catalog now also carries `write_file` + `edit_file` unconditionally — both confine their path via `resolveInCwd`, so the blast radius is the project root, not the filesystem. `bash` is the one core tool left behind a gate: the off-by-default `agents.delegator.allowBash`. Policy lives in the pure `src/main/services/delegate/toolCatalog.ts`; any *other* mutating core tool added later still stays out until it is listed in `DELEGATE_WRITE_TOOLS` on purpose. `refuseDelegateTool` also guards the dispatcher, so a model that names `bash` from its priors gets an actionable refusal instead of a shell.

### Q3 — Invocation model
**Async job handle**, three tools:
- `kleron_delegate` — starts a job, returns `{jobId}` immediately. Inputs: `prompt` (req), `model?` (brand-qualified, overrides default), `files?`/`wikiDocs?` (preloaded into delegate context), `timeoutSeconds?`.
- `kleron_delegate_await` — **blocking** MCP call (pattern proven by the permission broker's `kleronMcpInteractionBroker.wait`) returning `{success, result, model, inputTokens, outputTokens, costUsd?, durationMs}` or `{success:false, error}` on timeout/failure.
- `kleron_delegate_status` — non-blocking peek (one job or list).

Fan-out = start N, await each. Note: Kleron cannot "wake" a CLI orchestrator (park/resume is Claude-CLI-internal), hence blocking await rather than notification.

### Q4 — Permissioning
**Settings-gated exposure only.** Tools exposed iff `agents.delegator.enabled` (default **false**). No per-call `gateOr` prompt — delegates were read-only and local-first. Since WS14-10 there is a second, narrower gate: `agents.delegator.allowBash` (default **false**) for shell access. Writes/edits still take no per-call prompt — the cwd confinement is the safety property, and a prompt per delegate write would defeat the point of offloading.

### Q5 — WS7-2 wrapper tools (`delegate_search`/`delegate_read`)
**Dropped.** Superseded by `files`/`wikiDocs` context params on `kleron_delegate` + tool-description guidance teaching the read-and-digest pattern. WS7-2's card slot is repurposed for the MCP job tools + job service.

### Q6 — Config shape
**Single default only** (per-orchestrator `customPairings` deferred): `agents.delegator.enabled` + `agents.delegator.defaultDelegate` (brand-qualified id). Per-call `model` param overrides. Settings UI = toggle + model dropdown fed by the existing agent catalog (`useAgentConfig`, grouped à la `AgentSelectorBar.vue`).

### Q7 — Job durability
**Live-only, in-memory** — matches the `BackgroundTask` philosophy ("source of truth is the live process"). Main-process registry; completed results retained in memory (cap ~20/conversation) for late awaits; discarded on app close. The awaited tool-result already persists in the chat transcript.

### Q8 — Exposure
**All orchestrators.** Register in the shared `KleronToolRegistry` (`kleronTools.ts`) *and* add to `CURATED_KLERON_TOOLS` (`catalog.ts`) so both MCP/CLI brands and the in-process HTTP loop get them, uniformly behind the enabled gate. Ollama→claude delegation is a legit upgrade path.

### Q9 — Chat surfacing
**Tool card + task row.** Delegate calls/results render as normal kleron tool pairs (`formatKleronTool` at `StreamParserService.ts:960` + the http loop's `describeToolUse` at `session.ts:106`); result text carries model/tokens/cost/duration. Running jobs emit `agent:task-*` events with `taskType:'delegate'`, reusing the `BackgroundTask` pipeline (`src/shared/streamEvents.ts:43`, `stores/backgroundTasks.ts`) → AgentsPanel rows + ChatWaitingBar chips for free. Expandable delegate sub-transcript = deferred follow-on.

---

## Defaults (implementation)
- Job timeout (0.26.3): two budgets in `startDeadline`. A wall-clock ceiling from `agents.delegator.timeoutMinutes` (default 30, hard cap 4h); a per-call `timeoutSeconds` can only shorten it. An idle timeout from `agents.delegator.idleTimeoutSeconds` (default 300, 0 = off) that any activity resets: streamed chunks (`TurnEmitter.activity`), ACP updates, CLI output. The KRA runner pauses it while a tool runs. Claude and Cursor one-shots run `stream-json` with partial output so they show activity; only the result line is buffered. Failed runs name the files they wrote. Originally a flat 120s default / 600s cap, sized for read-only digests, which cut off writeable delegates mid-task.
- Await timeout: default 120s; an await timeout does not cancel the job, so re-await.
- Concurrency cap: 4 running jobs per conversation; excess queue FIFO.
- Delegate loop (HTTP-model delegates, run on Kleron's own loop): tool round limit from `agents.delegator.maxIterations` ("Tool Round Limit" in Settings → Delegation, 1 to 50, default 10; was a fixed 10 until #212). At the limit the model gets one last turn without tools to wrap up. Delegate has **no** delegate tools (no recursion).
- Steering never picks a context window. A delegate job on an Ollama model uses the model profile's, else the Context Window setting (`ollama.numCtx`), so jobs and chats share one size: a change makes Ollama reload the model.
- Cost: Claude one-shots report real `$` (`total_cost_usd`); Ollama reports tokens only — no synthetic $ estimate in v1.
- Keep the harness electron-import-free where test-reached (vitest has no electron stub).

## WS7-1 build-time decisions (2026-07-09)
Locked while building the harness, where the design's intent met code reality:
- **Read-only search = new `grep` core tool.** Q2 assumed a read-only "grep", but the core set only had `read_file`/`list_dir` (read-only) + `bash` (mutating/gated). Added a non-mutating `grep` to `coreTools.ts` (pure Node walker — no bundled ripgrep; bounded, cwd-confined, skips node_modules/.git). Benefits the main http loop too. The delegate's read-only toolset = `CORE_TOOLS.filter(!mutating)` + `wiki_read`/`wiki_search`, so a future mutating core tool can never leak in. (WS14-10 replaced the bare `!mutating` filter with an explicit opt-in set — same property, now `write_file`/`edit_file` are in it.)
- **Wiki tools via an injection seam.** `wiki_read`/`wiki_search` live in the electron-bound `kleronTools.ts`, which fights the electron-free test rule. So the runner is pure (`runners.ts` takes `provider`/`tools`/`runTool` as params, unit-tested with a fake provider); the electron-bound wiring (`delegate/index.ts`) resolves the provider, assembles the read-only catalog + wiki tools against `wikiService`, and injects them. `delegate/delegateId.ts` holds the pure id parser.
- **Claude one-shot is a plain one-shot.** No `--allowedTools`/permission lock — the Claude delegate runs with the CLI's default headless permissions (which decline gated tools anyway). Asymmetric with the KRA delegate's explicit read-only box, by choice. **Reversed by WS14-10:** those default permissions decline every write, so a "writeable delegate" on `claude:*` could not write. The one-shot now passes `--allowedTools Read,Glob,Grep,Write,Edit` (+`Bash` when `agents.delegator.allowBash`, else `--disallowedTools Bash`) and spawns with `cwd` = the project root (it previously inherited the app's cwd — harmless while read-only, wrong the moment it writes). **Smoke-tested (2026-07-27):** `--allowedTools` is *additive*, not exclusive — a one-shot with `Bash` absent from the allowlist still ran `echo hi` (the user's own settings allowlist still applies), so withholding the shell requires the deny side. `--disallowedTools Bash` removes the tool outright. The same smoke test finally confirms the `--output-format json` shape live (`.result`/`.usage`/`.total_cost_usd`), closing the note below. NOTE: the Professor backend only *verified* `--output-format text` on the installed CLI; the `json` shape (`.result`/`.usage`/`.total_cost_usd`) still needs a live smoke test — that happens once WS7-2 gives the harness an invocation path (WS7-1 alone has none).

## WS7-2 build-time decisions (2026-07-09)
- **Blocking await = per-job completion promise**, held in `DelegateJobService` — the "broker-style" pattern (a blocking MCP call awaiting a main-side promise), NOT the literal `kleronMcpInteractionBroker` (that's for user decisions). An await timeout returns `{success:false}` but does **not** cancel the job — it self-terminates at its own wall-clock and a later `kleron_delegate_status`/`_await` still sees the result.
- **Task events ride the captured `ctx.emit` closure.** `kleron_delegate` captures `ctx.emit` at start; the service fires `agent:task-started` synchronously and `agent:task-done` later (async). The closure stays valid after the tool returns for both stream-session consumers (http session `emit(entry)`, MCP server `emit(binding)` broadcasts live when `terminalId` is set), so no direct-broadcast/agentId plumbing was needed. `taskType:'delegate'`. Rendering polish = WS7-4.
- **`DelegateJobService` is electron-free + DI'd.** The queue/await/retention/eviction logic takes the runner as a constructor arg (unit-tested with a fake); the electron-bound `runDelegate` is injected by the `delegate/index.ts` singleton. Cleanup hooks into `clearKleronToolConversation` (the shared teardown chokepoint both consumers already call).
- **WS7-3 foundation landed here (serialized).** `agents.delegator.enabled` (default false) + `agents.delegator.defaultDelegate` (brand-qualified, default '') added to settings types/defaults/metadata, plus `resolveDelegateModel` (explicit > default > null, structural validation via `parseDelegateId`). **WS7-3 now reduces to the Agents-tab dropdown UI + its tests.**

## Positioning vs Claude's native subagents (2026-07-09)
Concern: a Claude orchestrator already reads "delegate/subagent" language as its own (expensive) native subagent system, so exposing `kleron_delegate` risks either conflation or Claude defaulting to the pricier native path — defeating the cost/context point. **Field result: Codex/OpenAI use the delegate tools flawlessly from the descriptions alone, but Opus ignores them** — it spawns native subagents or just reads everything itself. So descriptions are necessary but NOT sufficient for Claude. Decisions (user-steered):
- **Cost-forward + contrasting descriptions** (universal lever, reaches all brands via MCP + the curated catalog): lead with "runs on a separate cheaper model, keeps big content out of your context," explicitly **prefer this over spawning your own subagent** for read-and-digest work, and drop the "sub-agent/offload/fan out" jargon that pulls toward the native Task tool.
- **`--append-system-prompt` steer for CLI Claude** (the lever that actually moves Opus). `ClaudeStreamSession` injects `DELEGATOR_GUIDANCE` when `agents.delegator.enabled` AND the MCP bridge attached (tools exist). Claude weights a system-prompt instruction far above a lone tool description. NOTE: verify `--append-system-prompt` is accepted in stream-json input mode on the installed CLI (Professor verified it only in `-p` text mode) — a bad flag would fail the spawn, but delegator is opt-in so blast radius is limited to users who enabled it.
- **Actively encourage** (user choice) — descriptions + the Claude system-prompt both proactively teach the read-and-digest pattern.
- **No http-loop system-prompt nudging.** Ollama orchestrators are already the cheap tier; proactively pushing them to delegate (often to a pricier Claude delegate) would *raise* cost, not save it — so `session.ts buildSystemPrompt` is deliberately left out. UI-facing labels ("Delegate: …") keep the word — that's for the human, not the orchestrator.

## Tunable assertiveness (2026-07-09)
Field follow-up: even with the system-prompt steer, Opus under-uses the delegator unless the user hand-adds an explicit "use kleron_delegate" blurb per message — a single hardcoded guidance string can't be dialed up for a user who wants delegation to be the default path (git/file ops, edits, frequent use). Decision (user-steered): a **`agents.delegator.assertiveness` enum** (`suggest` | `encourage` | `insist` | `force`, **default `insist`**) scales the Claude steer:
- **suggest** — expose the tools, inject no system prompt (tool descriptions only; the old pre-guidance behavior).
- **encourage** — the original soft "prefer delegating" `DELEGATOR_GUIDANCE`.
- **insist** — imperative "you MUST route read-and-digest work through kleron_delegate; do NOT read it yourself or spawn a subagent." **Ships as the default** so adoption doesn't need per-message nudging.
- **force** — imperative wording AND `--disallowedTools Task` at spawn, removing Claude's native subagent path entirely so delegation is the only offload (can't force it to stop *reading* — disallowing Read would break the agent — but the expensive native-subagent escape hatch is gone).
- Levels live in `ClaudeStreamSession` (`DELEGATOR_GUIDANCE` is now a level-keyed record; `delegatorAssertiveness()` reads the setting, falls back to `insist`). Only affects Claude sessions with the delegator enabled — Ollama/Codex are untouched.

## Mutating delegates — RESOLVED by WS14-10 (2026-07-27)
The open question (write-capable delegates for minor file/git ops and artifact authoring) is now built, deliberately smaller than the "delegate profile per job" design sketched here:
- **One capability set, not profiles.** Every delegate gets read + `write_file`/`edit_file`; there is no per-job read-only/edit/git profile. The safety property is the tools' own `resolveInCwd` confinement to the project root, so a profile switch would add a knob without adding safety.
- **`bash` is the only gate** — `agents.delegator.allowBash`, off by default, because a shell escapes that confinement (and `git`/tests ride it). Refusal is explicit (`refuseDelegateTool`) so the model learns why instead of retrying.
- **Claude one-shots get their permissions from `--allowedTools`** (see the WS7-1 bullet above), which is the "how does a mutating Claude one-shot get permissions" question answered.
- **Diff review is unchanged/out of scope.** A delegate's writes land on disk and surface through git like any other change — no per-delegate diff card. Revisit if delegate writes get noisy in practice.
- Policy lives in the pure `delegate/toolCatalog.ts`; the delegate system prompt (`delegateSystemPrompt`) states the write capability and the shell state instead of the old "do not attempt to modify files or run commands".

## Card map (post-restructure) — all landed on `ws7/delegate-harness`
- **WS7-1** ✅ — Delegate execution harness (KRA bounded runner + Claude one-shot runner + model-id resolver). Blocks all.
- **WS7-2** ✅ — Delegate MCP job tools + `DelegateJobService` (start/await/status, gate, catalog exposure). Depends WS7-1 + WS7-3.
- **WS7-3** ✅ — Settings (schema keys + `resolveDelegateModel`/`pickDelegateId` + Agents-tab UI + settings-search registry). Serialized with WS7-2.
- **WS7-4** ✅ — Chat surfacing: `formatKleronTool` (CLI) + `describeToolUse` (http) delegate labels, `backgroundTaskIcon` delegate case; task rows/chips flow through the existing BackgroundTask pipeline unchanged. Depends WS7-2. Expandable delegate sub-transcript = deferred follow-on (Q9).

**Remaining before merge:** manual GUI smoke test (needs the running app on the main checkout): enable the Delegator, Claude orchestrator start→await happy path + fan-out + timeout, disabled-setting hides the tools, delegate task row/chip appears + clears. Also confirm the `claude -p --output-format json` shape live (Professor backend only verified `text`).
