---
taskId: 01M5YV2QX9HDJ6997N5QYXC8Y6
title: >-
  Familiar model selection: per-mandate agent and effort, per-job override,
  Claude first
status: in-review
priority: medium
labels:
  - familiar
  - models
workstream: WS31
workstreamId: WS31-26
effort: high
order: 37
created: '2026-10-27T14:08:58.790Z'
updated: '2026-10-27T18:23:53.179Z'
---
**Goal:** Choose the model a Familiar run uses, instead of always using the Claude CLI default (Opus 5.5). Opus is overkill for most work outside codegen and deep research. Spec: [[spec-familiar]] D9, D22, §5.6.

**Decided 2026-10-27:** build the plumbing brand-neutral, as `<brand>:<model>` agent ids, which `resolveLocalAgent` already understands. Offer Claude models first. Another brand is offered only once a live Familiar run has proved it end to end.

### Scope
- **Data:**
  - `Mandate.agent: { id: string; effort?: ReasoningEffort } | null`. Null keeps today's Claude default.
  - `ScheduledJob.agent?` overrides it per upkeep job. It has no effect on collect templates, which run without an agent.
  - It's stored in the `mandates.schedule` and mandate JSON, so no new table.
  - Changing either sends the mandate back for approval (§7): it changes what the mandate spends.
- **Precedence for each run:** the job override, then the card's preferred agent and effort (goal runs only: `KanbanCard.agent` / `effort`), then the mandate default, then the Claude default.
  - Map the card's renderer `AgentConfig` id (e.g. `claude-opus-4.8`) through `resolveLocalAgent`. A card agent that doesn't resolve, or uses a brand that isn't allowed, falls back to the mandate default and notes it on the run.
  - Record the resolved id and effort in `RecoveryRecord.agentId` / `effort`. A `resume` run keeps them.
- **RunEngine:**
  - `RunEngine.brand()` and `deps.agentId` become per run. Admission works out the run's agent before the quota check, so the quota-reserve check, the paid-brand ledger split (`PAID_HTTP_BRANDS`, `addCost`) and the brand's gate ledger (`familiarToolGate`) all use the run's own brand.
  - `ExecutionRequest` carries `agentId` and `effort`.
- **Allowed brands:** a shared constant, `FAMILIAR_VERIFIED_BRANDS`, starts as `['claude']`. A brand is added once a live Familiar run on it has passed: gate denials, `kleron_familiar_*` tools, findings, and cost and quota accounting.
  - Antigravity is excluded for good (D22).
  - Codex, Cursor, Kiro and the HTTP brands passed the WS31-1 gate probe but have had no full Familiar run. Note each one's check here as it lands.
- **UI:**
  - In the mandate form, the Limits step gets an agent and effort picker that reuses the chat's agent catalog, filtered to the allowed brands. The Upkeep step gets an optional per-job override, shown only for agent templates.
  - The Runs tab and the brief show the model each run used.
- **Suggested defaults** (shown as hints, not forced): goal runs on Opus 5.5; doc drift on Sonnet 5.5 at `medium` effort.
- **Interplay with WS31-25:** Claude billing mode only applies when the run's brand is `claude`.
- **Spec:** record the decision and add the as-built note.

### Verify
- Unit tests:
  - the precedence (job, card, mandate, default), including a card agent that doesn't resolve;
  - a per-run brand drives the quota check and the ledger split;
  - a brand outside `FAMILIAR_VERIFIED_BRANDS` is refused at save and at admission;
  - a resume keeps the agent and effort.
- Live: run doc drift on Sonnet 5.5 at `medium`. The run's recovery record and the Runs tab show it, and the CLI session started with that model.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the P2 release's integration branch (`ws31/p2-integration`). Push, then In Review.
