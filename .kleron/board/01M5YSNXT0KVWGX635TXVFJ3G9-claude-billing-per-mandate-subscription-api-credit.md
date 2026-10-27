---
taskId: 01M5YSNXT0KVWGX635TXVFJ3G9
title: >-
  Claude billing per mandate: subscription, API credits, or subscription then
  credits
status: in-review
priority: medium
labels:
  - familiar
  - models
workstream: WS31
workstreamId: WS31-25
effort: high
order: 36
created: '2026-10-27T13:44:30.269Z'
updated: '2026-10-27T17:35:14.801Z'
---
**Goal:** Let a Familiar run bill Claude to an Anthropic API key, so Familiar can spend Claude Console credits instead of, or after, your subscription quota. Spec: [[spec-familiar]] D9 (subscription-aware routing plus a daily $ cap for paid use), §13 Q1.

**Decided 2026-10-27:** keep Familiar on the Claude Code CLI and change only how it's billed. Claude Code bills to `ANTHROPIC_API_KEY` when that's in its environment. Kleron builds that environment per launch (`ClaudeStreamSession.ts`, `buildAgentSpawnEnv()`), so only Familiar runs get the key. Chats never do. The credits live in a Claude Console org that you set up for them. New mandates default to "Subscription, then credits".

### Scope
- **Key:** a new secret, `anthropic.apiKey`, wired like `openrouter.apiKey`:
  - `shared/settings/secrets.ts`, the defaults and the metadata;
  - Settings → Providers & Keys, with a note that only Familiar runs use it;
  - never shown back after save.
- **Mandate field:** `claudeBilling: 'subscription' | 'api' | 'overflow'`.
  - Existing mandates read as `subscription`, so nothing starts spending on its own. New mandates default to `overflow`.
  - It goes in the mandate form's Limits step, as a select with one line per mode. Changing it sends the mandate back for approval, like any allowance change (§7).
- **Admission** (`RunEngine.admit`) decides each run's billing once:
  - `subscription`: as today. Past the 80% reserve, the run waits.
  - `api`: needs the key. Without it the run parks with a `blocked` notice: "Add an Anthropic API key in Settings → Providers & Keys".
  - `overflow`: runs on the subscription until a window passes the reserve, then on the API key instead of waiting. With no key, it waits as today.
  - An API-billed run skips the subscription-quota check. It's gated on the mandate's daily $ cap (`dailyCapUsd`, else `familiar.defaultDailyCapUsd`), the same way the paid HTTP brands are. Name in the setup text that the default cap is $1.00 a day.
- **Spawn:** `ExecutionRequest` gets `billing: 'subscription' | 'api'`. For `api`, `LocalAgentExecutor` → `ClaudeStreamSession` adds `ANTHROPIC_API_KEY` to that session's env and drops any `ANTHROPIC_AUTH_TOKEN`.
  - Read the CLI's init event, which reports where its credentials came from. If an `api` run isn't actually on the key, fail it rather than letting it bill the subscription without a word.
- **Ledger:** an API-billed run charges `status.costUsd` to `spendUsd`, not `quotaDraw` (`RunEngine.addCost`), so the cap and the brief's Spend line see real dollars.
- **Visibility:**
  - `RecoveryRecord.billing` records what each run used.
  - The Runs tab shows "API credits" on those runs.
  - The brief's Spend line splits subscription quota from API spend.
- **Out of scope:** the `kleron_delegate` jobs a run starts. They keep their own routing profile. Per-mandate model choice is a separate card.
- **Spec:** record the decision under D9 and add the as-built note.

### Verify
- Unit tests:
  - the admission matrix: the three modes × key set or unset × quota under or over the reserve × cap spent or not;
  - the env gets the key only for `api` runs, never for chat sessions;
  - API cost lands in `spendUsd` and stops the next run at the cap;
  - an `api` run whose init event shows the subscription fails.
- Live:
  - Set a mandate to API credits and run doc drift. The run shows API credits and its cost. Usage appears in the Console org. The next brief's Spend line has the dollars.
  - On `overflow`, with a subscription window past 80%, a queued run starts on the key instead of waiting.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the P2 release's integration branch (`ws31/p2-integration`). Push, then In Review.
