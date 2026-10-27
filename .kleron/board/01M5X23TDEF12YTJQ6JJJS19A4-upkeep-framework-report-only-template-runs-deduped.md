---
taskId: 01M5X23TDEF12YTJQ6JJJS19A4
title: >-
  Upkeep framework: report-only template runs, deduped findings to triage cards,
  stale-branches template
status: in-progress
priority: medium
labels:
  - familiar
  - architecture
workstream: WS31
workstreamId: WS31-20
dependsOn:
  - 01M5X231AV9F419QJ41X9NPMTC
  - 01M5X23BX7YXXK8MEPTV8RDTBF
effort: high
order: 3
created: '2026-10-26T21:33:25.292Z'
updated: '2026-10-27T02:26:48.541Z'
---
**Goal:** Recurring upkeep per project mandate that reports and never edits. Findings become deduped triage cards plus a brief section. You assign a triage card to Familiar when you want it fixed. Spec: [[spec-familiar]] D4, D5, D15, D19, §5.4, §6, §12 P2.

**Decided 2026-10-26:** upkeep is report-only. P3's conditional rules may loosen this later.

### Scope
- **Template registry** (`src/main/familiar/upkeep/`):
  ```ts
  interface UpkeepTemplate {
    id: string; title: string; description: string
    defaultCadence: { weekdays: Weekday[]; times: string[] }
    collect?(ctx): Promise<UpkeepFinding[]>   // deterministic, runs in the host, no agent
    prompt?(ctx): string                      // agent template: a RunEngine run; must end on an explicit ask
  }
  interface UpkeepFinding { key: string; severity: 'info' | 'warn' | 'high'; title: string; body: string }
  ```
- **Jobs:** the mandate form gets an Upkeep section listing the templates, each with an on/off switch and a cadence. It writes `schedule.jobs` (WS31-18's shape), and changing it clears `approvedAt`. Register one scheduler source per enabled job:
  - A `collect` template runs in the host. It is recorded as a `schedule` run, so it shows in Runs.
  - A `prompt` template queues a `trigger: 'schedule'` run with `{ jobId, templateId, catchUp }`.
- **Report-only enforcement:** for upkeep runs, the gate forces `worktree-write`, `push`, `open-pr`, `merge`, `comment` and `send` to `never`, whatever the mandate overrides. `read`, `run-checks` and `pm-write` keep their tiers. This is a run-level tier layer applied in the existing tier lookup order; it is not a second gate.
- **Where agent templates run:** in the Familiar worktree, detached at the project's default-branch HEAD, under the writer lease (D15). There's no `wt/familiar-<card>` branch and no card binding.
- **Findings:**
  - Agent templates report through a new Familiar-profile tool, `kleron_familiar_findings` (class `read`; the host does the writing). Collect templates return findings directly.
  - The host files each new finding as a triage card: `bug` for `high`, `suggestion` otherwise. The card carries the label `familiar-upkeep` and the finding key in its body.
  - An `upkeep_findings(mandate_id, template_id, key, card_task_id, first_seen, last_seen, resolved_at)` table (in the next migration) dedupes across runs.
  - A finding that disappears is marked resolved. Its card is left alone, and the brief notes it.
  - Trigger content (branch names, commit text) is fenced as untrusted (D19).
- **Brief contributor:** findings that are new or resolved since the last brief.
- **First template, stale branches** (`collect`):
  - Report local and remote branches that are merged into the default branch, or have no commits in 30 days (configurable on the job).
  - Exclude the checked-out branch and `wt/*` branches bound to a live run or chat.
  - Report only. It never deletes anything.
- **Runs tab:** upkeep runs show their template name.

### Verify
- Unit tests:
  - registry and source registration
  - the forced tier layer (a mandate override can't lift `worktree-write` for upkeep)
  - finding dedupe across two runs, and resolution
  - stale-branch selection on a fixture repo
- Live: enable stale branches on a mandate, set it due in 2 minutes. You get one triage card per stale branch, and none are duplicated on the next run.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into the P2 release's integration branch. Push, then In Review.
