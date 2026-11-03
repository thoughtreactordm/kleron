---
title: Krew — Feature Specification — SUPERSEDED
created: '2026-09-30'
updated: '2026-10-24'
---

# Krew

> **Superseded 2026-10-24 by [[spec-familiar]] (WS31). Not implemented, and no cards were cut.** The direction moved to Familiar: one always-on agent per user, with a mandate per project plus a personal one, running in the app first and headless later. The name Krew is retired because AWS ships an AI product called Krew. Familiar §10 lists which decisions below were kept, adapted, reversed or deferred. Most notably, D20 ("no background daemon") is reversed, and the multi-agent roster (Krewlings, crews, peer review, domains) becomes a later phase. This doc stays as the record of those decisions.

Status: scope and intent aligned; specification finalized with the user on 2026-09-30. Ready to inform a future implementation workstream. Approval covers this specification, not creating board cards or starting implementation. Engineering investigations below must resolve implementation details without silently changing the confirmed product behavior.

## Intent

Krew introduces lightly personified agents, called **Krewlings**, with user-defined roles and continuing responsibility for bodies of work, related cards, and wiki documentation. Krewlings can ask peers for help with advanced tasks or work outside their expertise. Build on the delegator and smart router foundations.

A **Krew Project** expresses a directive and must operate in its own integration worktree. Concurrent implementation assignments use separate task worktrees. Atomic commits keep changes organized. Integration requires peer review, affected domain-owner approval, and passing checks. The crew autonomously prepares a local result; pushing, opening a PR, and merging into the parent branch require human approval.

Ouro was removed on 2026-10-12, ahead of the Krew prototype, so there is no Ouro relationship left to decide. An embedded graph designer is not approved scope.

## Scope at a glance

| Area | First-release scope |
| --- | --- |
| Crew | Repository-local reusable names/roles, template snapshots, project-specific owners, routed models, and one active assignment per identity. |
| Projects | Approved chat-drafted mandates spanning workstreams; finite missions and ongoing stewardship; mandatory project and task worktrees. |
| Cooperation | Peer coordination, bounded advice/subtasks, cross-domain owner approval, independent review, and human resolution of unresolved disputes. |
| Experience | Advanced-only Krew panel, project rooms, crew-searchable direct chats, queued messages with interrupt, actionable room requests/badges/toasts, and existing job visibility. |
| Continuity | Durable notes and scoped searchable history, Jev relevance ranking, restart recovery, bounded quota handoffs, and explicit resumption after reopening the app or repository. |
| Autonomy | Existing agent permissions, approved finite limits and recurring stewardship allowances, working-hours inspections, quota reserves around 80%, and restricted automatic model switching. |
| Delivery | Local integration is autonomous after gates; pushing/PRs/parent delivery need approval; wiki becomes canonical with parent delivery; cards require separate human acceptance, and mission completion is manual. |
| Deferred | Dedicated activity feed, richer personas, background daemon, app-wide shared identities, and a graph designer decision. |

**First usable prototype:** complete one finite mission from template and approved brief through peer work, isolated implementation, review, local integration, recovery, and human acceptance. Scheduled stewardship and richer continuity remain part of the full first release, delivered after the vertical slice.

## Confirmed decisions

| ID | Decision | Implication |
| --- | --- | --- |
| D1 | Krewlings are reusable teammates. | Identity and role persist across Krew Projects within their repository (D17). |
| D2 | Projects explicitly support both finite missions and ongoing stewardship. | Completion and wake-up behavior must distinguish the two. |
| D3 | Krewlings operate within an approved mandate. | They create and execute in-scope work and coordinate help under the ownership, permission, budget, escalation, and delivery rules below. |
| D4 | A peer crew is the primary coordination model. | A permanent lead is not the default. The user also wants elements of direct human coordination and project-specific configuration. |
| D5 | Each Krew Project has a mandatory integration worktree, with separate task worktrees for concurrent implementation and atomic commits. | Review gates, parent refresh, and acceptance-based cleanup apply as defined below. |
| D6 | Krewlings are exclusive domain owners with final review authority. | As clarified by D10, peers may propose cross-domain edits without prior permission; affected owners must approve integration. |
| D7 | First-release peer help supports advice and bounded subtasks. | The original card owner remains accountable. Full card responsibility transfers are not part of the selected help mechanism. |
| D8 | Krewling roles use routed models. | Identity and knowledge persist independently of the execution model; a routing profile selects a model suited to the assignment. |
| D9 | Domains can represent product areas and professional roles, with explicit boundaries. | One accountable owner per card/artifact; use approved descriptions and bindings (D40), with ambiguity resolved by the user. |
| D10 | Cross-domain changes follow edit-then-owner-review. | A task owner may edit another domain in its isolated task worktree; the affected domain owner approves before integration. |
| D11 | Integration requires peer review and checks. | A different Krewling reviews, affected domain owners approve, and required checks pass. Kleron serializes integration into the project branch. |
| D12 | Autonomous delivery stops at a prepared local result. | Ask the user before pushing, opening a PR, or merging into the parent branch. |
| D13 | A dedicated dockable Krew panel is the primary management surface. | It houses projects, roster, responsibilities, and activity, connected to existing panels. Detailed layout remains open. |
| D14 | Communication supports project rooms and direct Krewling chats. | Named speakers and mentions support shared direction; individual conversations are also available. D34–D36 define routing and context boundaries. |
| D15 | First-release personification is name and role only. | Custom personas, backstories, voices, and working-style configuration are outside the selected initial scope. |
| D16 | ~~Decide Ouro's relationship after the Krew prototype.~~ | Superseded: Ouro was removed on 2026-10-12. If the prototype shows graph authoring would help Krew, that is new scope. |
| D17 | Krewlings belong to a repository roster. | Reuse identities across that repository's directives. Other repositories may copy role definitions but do not share the same teammate identity. |
| D18 | Memory includes searchable history and durable notes. | Notes capture domain knowledge, decisions, and lessons linked to cards/wiki. Current-project direct chats are crew-searchable (D35); cross-project history is limited to the Krewling's own past assignments (D36). |
| D19 | Wake-up triggers include work events and opt-in scheduled check-ins. | Assignments, help/review requests, dependency completion, and user messages can wake the crew; scheduled inspections may create and execute work within the mandate. |
| D20 | Pause on shutdown; confirm resumption after reopening. | No background daemon. Persist progress and reconcile interrupted work before asking the user to resume. |
| D21 | Confirm closing only during actual Krew work. | Closing the last project window or quitting prompts while a task, review, check-in, or integration executes. Idle projects pause silently; minimizing is unaffected. Abrupt termination must recover without relying on the modal. |
| D22 | The close modal offers Stay, Pause and close, and Finish current tasks then close. | Finishing blocks new tasks/check-ins and presents a cancellable waiting state. Pausing preserves worktrees and recovery records without forcing commits. Define the drain boundary and hung-task handling before implementation. |
| D23 | Chat drafts the project mandate for human approval. | The brief proposes scope, exclusions, ownership, acceptance criteria, allowed actions, and limits before execution begins. |
| D24 | Projects require finite execution limits. | Configure concurrency, execution time, retries, and help-chain limits; reaching a limit pauses affected work. D48 and D58 define renewal and initial defaults. Cost/token caps apply where accounting supports them. |
| D25 | Automatic capacity-driven model switches cover reads and tasks explicitly marked small and low-risk in the approved plan. | Alternatives must satisfy the routing profile, capabilities, budgets, and quota pools. The router cannot grant this permission itself. Substantial work and any higher-tier move require human approval. |
| D26 | At the quota threshold, attempt a bounded handoff, stop the executor, then route or wait. | Allow up to 30 seconds for notes by default; otherwise retain files and a runtime recovery record. A replacement inspects actual state before continuing. |
| D27 | The reserve applies to every applicable quota window. | Default to approximately 80%, configurable per applicable window. A refreshed short window does not clear a constrained longer or shared window. |
| D28 | Unsupported, stale, or temporarily unavailable usage readings allow continued bounded work with a warning, unless a known block exists. | Do not claim the reserve is enforced without dependable readings. D29 governs known threshold breaches. |
| D29 | Failed polling does not clear a known quota block. | Wait for a fresh reading showing recovery, route to an eligible alternative, or obtain an explicit human override. An expected reset timestamp alone does not clear the block. |
| D30 | Domain owners are assigned per Krew Project. | Repository identities are reusable, but two directives may assign the same domain to different Krewlings. D44 governs cross-project coordination. |
| D31 | One qualified non-author can satisfy independent peer review and affected-domain approval. | Additional affected domain owners still approve their areas. A Krewling that implemented any part of the contribution is not its independent reviewer; changing its execution model does not create independence. |
| D32 | Unavailable required owners/reviewers leave the contribution queued. | Continue unrelated eligible work; the user may review personally or explicitly appoint a temporary substitute. No automatic substitution or bypass. |
| D33 | Disagreements get bounded discussion, then human resolution. | Allow a limited number of evidence-backed revision/review rounds; escalate unresolved issues with options and the participants' positions. |
| D34 | Unaddressed project-room messages route to relevant peers. | Select one or a bounded small set based on ownership and message intent; show who is responding. D38–D39 define Jev reuse and fallback. |
| D35 | Direct chats are crew-searchable within their project. | Direct means a focused conversation, not a private transcript; peers may retrieve relevant passages with source links. |
| D36 | Across directives, a Krewling may search its own past assignments. | Tag history and notes with source project, branch/version, and date; verify applicability to the current worktree. This does not authorize searching every peer's other-project history. |
| D37 | Krew uses the shared repository board and wiki with project-linked views. | Preserve canonical cards/documents; wiki drafts publish with parent delivery (D43); shared planning metadata uses the manual PM commit workflow (D59). |
| D38 | First-release Jev consumers include recipient/helper matching, task/domain triage, and memory relevance ranking. | Reuse the existing DecisionService and model router. Activity-importance scoring is not selected for the first release. |
| D39 | Routing fallback is rules first, then ask. | Use explicit references and unambiguous ownership matches; ask the user to choose recipients if Jev is unavailable/uncertain and ambiguity remains. No speculative fallback agent turns. |
| D40 | Ownership combines role descriptions with explicit approved bindings. | Chat drafts descriptions, file patterns, card/workstream links, and wiki ownership for approval. Ambiguous or unowned changes require resolution. |
| D41 | Ship rooms first; defer the dedicated activity feed. | Post key events into project rooms and reuse existing job visibility. A separate feed and periodic summaries are later scope. |
| D42 | A Krew Project can span multiple workstreams. | Explicitly associate existing workstreams and dependencies with the directive; keep their repository board identities. Per-card execution claims must prevent duplicate work across projects. |
| D43 | Reviewed wiki changes become canonical with parent-branch delivery. | Until human-approved delivery, show proposed changes as project/branch-labeled drafts. Local project integration alone does not replace canonical documentation. |
| D44 | Cross-project overlap is flagged and coordinated before concurrent conflicting implementation. | Warn affected projects, propose ordering or a shared prerequisite, and ask the user to resolve the plan. Unrelated eligible work can continue. |
| D45 | Shared-board Done requires human acceptance. | Track local integration separately from card status. Neither successful local integration nor parent-branch delivery alone marks cards Done; the user marks them or explicitly authorizes acceptance. |
| D46 | Assemble a project from a crew template, refined through chat. | Choose a reusable arrangement of roles, adapt it to the directive, and approve the named crew and domain boundaries with the mandate. Projects snapshot the template (D52). |
| D47 | Each repository Krewling has one active assignment across projects. | Queue additional assignments; parallelism comes from distinct Krewlings and bounded helpers. Waiting tasks release execution slots without surrendering ownership or allowing concurrent writes to their worktree. |
| D48 | Stewardship uses an approved recurring finite allowance. | The mandate defines daily/weekly renewal while the project remains active. Per-task timeouts, retry/help-chain limits, hard total caps, manual pauses, and shutdown confirmation still apply. |
| D49 | First-release schedules support allowed weekdays and working hours. | Configure quiet periods and coalesce missed inspections into one catch-up offered on resumption. Hours constrain scheduled inspections only (D51). |
| D50 | Messages to busy Krewlings queue with an explicit interrupt option. | Show the current assignment. Deliver task-related guidance to the existing run where supported; otherwise queue it. Do not silently create a second assignment. |
| D51 | Working hours constrain scheduled inspections only. | Assigned work, peer requests, reviews, and quota recovery may proceed outside those hours under the mandate. |
| D52 | Projects snapshot their crew template at creation. | Later template edits never silently alter active mandates. The user may explicitly review and apply selected updates. |
| D53 | Unowned in-scope work requires a proposed assignment and human approval. | Suggest extending an existing member's domain or adding a member/new Krewling; hold affected work while unrelated eligible work continues. |
| D54 | Use existing agent permissions. | Respect each executor's existing Kleron permission mode and prompts; add mandate, ownership, routing, and delivery constraints without a separate capability setup. Never silently upgrade the permission mode. |
| D55 | Refresh the project from its parent branch between tasks. | Merge at a clean, idle integration point; revalidate affected work and ask about conflicts. Never rewrite an active task worktree underneath its executor. |
| D56 | Retain task worktrees until human acceptance of their cards. | After acceptance, automatically remove only clean worktrees whose contributions are integrated and preserved. Dirty, interrupted, or otherwise outstanding work remains for resolution. |
| D57 | The first usable prototype completes one finite mission end to end. | Template, approved brief, at least two peers, isolated work, independent review, local result, human acceptance, and basic recovery form the vertical slice. Stewardship and richer continuity follow within the full workstream. |
| D58 | Adopt the reviewed configurable starting limits. | 2 active assignments/project, 4/repository; 10-minute attempts; 1 safe retry; 2 review rounds; help depth/fan-out of 2; 30-second handoff grace. Stewardship allowances are explicitly chosen in the brief. |
| D59 | Shared planning metadata uses the existing manual PM commit workflow. | Save through existing services; leave changes visible for the user's normal commits. Krew implementation commits must not sweep in shared planning changes. |
| D60 | Human attention uses room requests, panel badges, and non-blocking toasts. | Keep an actionable room request and waiting badge; toast newly blocked decisions. Do not force focus or add desktop notifications in the initial scope. |
| D61 | Krew initially requires Advanced mode. | Ship feature/panel tier metadata, corresponding settings controls, commands, and shortcut support. A simpler Nimble entry is later consideration. |
| D62 | Leaving a repository uses the same pause/close behavior. | When the repository is no longer open, offer Stay, Pause, or Finish current tasks if work is running; otherwise pause quietly. Reopening requires resume confirmation. Changing the visible project room alone does not pause work. |
| D63 | Finite-mission completion is manual. | Card acceptance never automatically completes the directive. The user explicitly marks the mission complete and then decides whether to archive it. Completion, archive, delivery, acceptance, and worktree cleanup are distinct operations. |

Jev scope is settled in D38–D39; per-consumer question contracts, confidence thresholds, and non-routing fallbacks remain implementation design work.

Confirmed capability, mechanics under refinement: monitor provider subscription windows, curtail usage around 80%, and periodically check for renewed capacity so eligible work can resume. Reuse the existing provider usage service; do not assume every model has an independent five-hour allowance.

Deferred: a dedicated activity feed alongside project rooms and direct chats. Initial visibility uses room events and existing job surfaces (D41).

Coordination synthesis from D4 and subsequent decisions: peers coordinate without a permanent lead; the user approves the mandate, can assign work, resolves escalated disputes and cross-project overlaps, and accepts completed cards. Template policies configure the project within those boundaries.

## End-to-end workflow — synthesis for review

1. Choose a crew template and describe a finite mission or stewardship remit in chat. Draft a project brief containing workstreams, roster, domain bindings, routing profiles, allowed actions, acceptance criteria, limits, and any working-hours schedule.
2. Approve the brief. Establish the project's mandatory integration worktree and a project room. Select or create repository Krewling identities; assign responsibilities within this project.
3. Route incoming messages and eligible work using explicit rules, then Jev where useful. Each identity runs at most one assignment; implementation uses an isolated task worktree. Claims and overlap checks prevent duplicate or uncoordinated conflicting work.
4. Krewlings request advice or bounded contributions from peers while retaining card accountability. Waiting releases execution capacity. Context can include current-project crew chats and the Krewling's own past assignments, with source/version checks.
5. Obtain affected-owner approval and qualified non-author review, pass required checks, and serialize integration into the project branch. Escalate unresolved disputes after bounded discussion. Shared cards expose progress; wiki changes remain labeled drafts.
6. Prepare the local result for the user. Publishing, pushing, and parent-branch integration need approval; canonical wiki publication follows parent delivery. Shared-board Done separately requires human acceptance.
7. Stewardship waits for eligible events or scheduled inspections, using finite recurring allowances. Capacity waits obey quota and switching rules. Closing during work offers Stay, Pause and close, or Finish current tasks then close; reopening requires confirmation to resume.
8. Leaving the repository follows the same pause/drain behavior, without background execution for closed repositories. For finite missions, the user explicitly marks the directive complete when satisfied; accepted cards do not trigger that transition. Archival is a separate choice.

This sequence summarizes the aligned scope. The engineering investigations below resolve implementation mechanics before dependent work begins.

## Implementation sequence for the future workstream

The workstream should deliver a usable vertical slice before adding every autonomous trigger. This sequencing does not remove any confirmed first-release requirement.

1. **Contracts and capability audit:** define project/roster/template/assignment/approval shapes and lifecycle transitions; audit existing session, delegate, worktree, permissions, usage, board, wiki, and chat seams. Establish which executors support required interruption, context recovery, tool restrictions, and review evidence. Surface unsupported capabilities instead of assuming parity across brands.
2. **Visible project setup:** Krew panel, template selection, chat-drafted mandate, roster and domain bindings, project/workstream associations, project room/direct chat identities, and mandatory integration worktree.
3. **Bounded execution and cooperation:** durable queue, one active assignment per Krewling, task worktrees, existing router integration, scoped context, peer requests, Jev recipient/triage decisions, and room/job visibility.
4. **Review and local integration:** ownership checks, independent review, bounded revision rounds, serialized integration and validation, versioned wiki drafts, local-result review, and human delivery/acceptance gates.
5. **Recovery and capacity:** checkpoints, close confirmation/draining, restart reconciliation, quota-aware waiting and controlled switching, recurring allowances, and clear intervention states.
6. **Stewardship and continuity:** working-hours inspections, event deduplication/catch-up behavior, durable notes and Jev-ranked scoped history, template update adoption, and project archival.
7. **Release validation:** end-to-end failure/recovery cases, all supported executor paths, commands, shortcuts, settings/tier metadata, and an explicit prototype-based decision on whether graph authoring is needed.

Before task implementation, frontload UI states and shared data shapes. Shared IPC/preload/schema/database work must be sequenced to avoid overlapping ownership. Reuse existing services and stores where they already provide the required behavior; this outline does not authorize parallel replacement abstractions or agent dispatch.

## Existing foundations inspected

- `src/main/services/delegate/DelegateJobService.ts`: conversation-bound, in-memory jobs, bounded concurrency, result collection, lifecycle events, and routed failure escalation. Durable Krewling responsibility cannot rely on live job state alone.
- `src/shared/delegate/route.ts`: routing profiles, task classes, complexity, capability needs, tier ladders, and escalation paths. Selecting a responsible peer and selecting an execution model are separate design questions.
- `src/shared/loop/types.ts` (deleted; Ouro was removed on 2026-10-12, recoverable from git history before `62a000eb`): Ouro graph definitions, tasks, guards, branches, board sources, human checkpoints, and persisted run shapes.
- `src/main/services/TaskWorktreeService.ts`: existing card/worktree/conversation bindings and chat checkout checks provide execution ownership foundations. These conversation bindings do not define durable domain stewardship.
- `src/main/services/KanbanService.ts`: card writes resolve against the open project management root, not an agent's task worktree. The spec must decide how shared card/wiki metadata is committed alongside isolated code changes.
- `src/shared/providerUsage.ts`: normalized account usage windows include percent used, reset times, durations, model/pool applicability, and source information. The existing display already marks 80% as its danger threshold; that is not an execution gate.
- `src/main/services/usage/ProviderUsageService.ts`: shared fetching, caching, in-flight request coalescing, activity-triggered refresh, 30-minute polling, and sleep after an hour of inactivity. Capacity waits need an explicit polling lifecycle. On transient failure, retained window values can receive a newer snapshot timestamp; scheduling must track successful observation freshness separately instead of treating that timestamp as fresh quota evidence.
- `src/shared/decision/types.ts` and `src/main/services/decision/DecisionService.ts`: generic typed choice/score/probability decisions, validated results, timeout/cancellation, transport fallback, and circuit breakers. The service has no generic semantic fallback; each Krew consumer must define its own. Reuse `getDecisionService()` rather than introduce a parallel Jev client.
- `src/main/services/delegate/router/profileQuestions.ts` and `router/route.ts`: existing example of semantic task profiling followed by deterministic eligibility, capability, tier, and budget rules. Krew must preserve its stricter approval rules when reusing this path, including model escalation.
- `src/main/git/WorktreeService.ts`, `src/main/ipc/worktreeHandlers.ts`, and `TaskWorktreeService.handleWorktreeMerged`: existing merge behavior targets the current checkout, can stage/commit all dirty files when no commits exist, and can mark the bound card Done and remove its binding. Krew requires an explicit integration target, reviewed commits only, retained bindings until acceptance, and no automatic Done on integration. Extend the existing service seams deliberately; do not reuse this interactive merge action unchanged.

## Execution and persistence requirements

These requirements translate confirmed product decisions into reviewable implementation constraints. Exact schema/file names are to be finalized during the first workstream task, after auditing existing persistence.

| Concept | Required information and relationships |
| --- | --- |
| Repository Krewling | Stable identity, name, role, reusable configuration, source template reference, and current assignment/queue references. No model-specific identity. |
| Template snapshot | Versioned role arrangement and policy defaults copied into a project; later adoption is an explicit reviewed change. |
| Project mandate | Mission/stewardship type; versioned approved scope/exclusions; workstreams; roster and ownership bindings; routing policies; limits; schedule; acceptance criteria; explicit parent branch and integration worktree. |
| Assignment | Project, card or bounded subtask, accountable Krewling, parent help request, context references, task worktree, approved base/version, allowed routing, attempts, and independent completion/delivery/acceptance facts. |
| Review | Contribution commit(s), target base, reviewer identity, authorship eligibility, affected domains, verdict, evidence, and mandate version. Approval must not silently apply to a changed contribution. |
| Recovery record | Last known task stage, executor/session identity, progress notes or incomplete-note marker, worktree, commits and uncommitted files, pending commands, validation evidence, and reason for stopping. |
| Memory | Source conversation/card/wiki, owning Krewling/project, source branch/commit/date, provisional versus delivered status, and retrieval visibility. Preserve source references after summarization. |
| Human decision | Scoped request, relevant project/card/contribution version, available actions, resolution, and timestamp. A stale answer must be reconciled against changed state before applying it. |

**State is not one status flag.** Keep project lifecycle (draft/active/paused/completed/archived), assignment stage (queued/executing/review/integrating/prepared), wait reasons, parent delivery, and human acceptance separately representable. An assignment can be locally integrated and still undelivered and unaccepted. Waiting for quota, a peer, user input, or a permission prompt does not release card accountability. Distinguish releasing an execution slot from releasing the exclusive writer lease on a task worktree. Only an explicit user action completes a finite directive; stop its autonomous dispatch on completion. Card acceptance alone never triggers completion or archival.

**Durability and isolation.** Reuse repository-local database and chat persistence for runtime records and searchable transcripts; keep reusable, reviewable definitions aligned with existing git-tracked project-file conventions. Exact split and migration strategy require an implementation audit. No live process registry alone is sufficient for recovering assignments. Persist transition intent before side effects and reconcile the actual git/process outcome after interruption; do not promise exactly-once external command execution.

**Cooperation.** Reject cyclic help dependencies; cap depth, fan-out, attempts, and total budget for the whole assignment tree. Peer subtasks remain linked to the original accountable card. Suspended work must not occupy every execution slot while waiting for queued helpers/reviewers. Use isolated contribution worktrees for simultaneous writers; never let an old executor and its replacement mutate the same tree concurrently.

**Integration.** Serialize writes to each integration branch, pin the reviewed commits and target base, and recheck after any intervening integration or parent refresh. Changed contributions require renewed applicable review. Validate the combined result before reporting success; a failed integration check holds further integration for repair rather than claiming a prepared result. Git conflicts leave a clear blocked state and actionable human options. Atomic commits contain one coherent task change; no stage-all fallback or forced checkpoint commit may sweep unrelated edits.

**Shared metadata.** The canonical board remains live at the repository PM root. Krew assignment state references existing card ids rather than cloning boards. Wiki drafts retain stable source-document references and branch/version labels, and only publish canonically with approved parent delivery. Shared planning metadata must not be lost when branches merge, duplicated across worktrees, or accidentally included in implementation commits. Save through existing services and leave the shared changes visible for the manual PM commit workflow (D59). Dirty shared metadata is not permission to stash, overwrite, or commit it automatically during parent delivery; resolve delivery blockers with the user.

**Shutdown.** Stop new dispatch before draining. A drain includes only already-started bounded work, not endless help/review/schedule expansion; if an active task needs new work, checkpoint it and report why it cannot finish during shutdown. Preserve state before normal teardown closes databases and kills processes. A force-close or crash relies on persisted records and git inspection. Restart never auto-resumes execution; a budget renewal or quota reset cannot override that gate.

**Repository departure.** Apply the same guard when a repository is being closed or replaced, before unbinding its services. When work is active, the user can stay, pause and leave, or finish current bounded work then leave. Idle projects pause quietly. Preserve durable state and require resume confirmation when reopened. Navigating between rooms or hiding a still-open repository's panel does not constitute closing the repository. Do not add background execution for closed repositories in this release.

**Permission compatibility.** Existing agent permissions remain authoritative, but Krew must still enforce its approved delivery and ownership boundaries. Audit which restrictions are enforceable in each executor. A runner unable to satisfy mandatory execution boundaries must be visibly ineligible for that operation; prompt instructions alone must not be described as enforcement.

## Confirmed operational defaults

All limits are visible and configurable in the project brief. D58 confirms these starting values; D48 covers recurring allowances and D61 sets the experience tier.

| Limit | Initial default |
| --- | --- |
| Concurrent execution | 2 assignments per project, 4 across the repository; one active assignment per identity remains mandatory. |
| One executor attempt | 10 minutes, with one automatic retry only when replay is safe and allowed by routing/permission rules. |
| Review discussion | 2 revision/review rounds before escalation to the user. |
| Peer help | At most 2 nested help levels and 2 parallel help requests per assignment; child work shares the parent's budget. |
| Handoff grace | Up to 30 seconds to obtain notes, followed by interruption and state reconciliation. |
| Stewardship allowance | Require explicit finite active-execution and task-count allowances in the approved brief; offer daily or weekly renewal. Require a spend/token ceiling when supported, with unsupported accounting shown. |
| Experience tier | Advanced initially, exposed alongside the feature's commands, shortcuts, and settings; tier metadata and rationale required. |

Do not apply the 10-minute attempt limit to human wait time or a five-hour capacity wait. Separately cap total attempts and active execution so restarting a job or changing models cannot reset the assignment's budget. Provider polling intervals should respect provider throttling, share requests across projects, and distinguish fresh observations from cached/error snapshots; tune their exact defaults in the usage capability spike.

## Acceptance scenarios

1. **Finite mission:** from a template, approve a directive spanning two workstreams; two Krewlings implement and independently review a contribution in isolated worktrees. Integrate locally without pushing, changing the parent branch, publishing canonical wiki text, or marking cards Done. Explicit delivery and acceptance separately advance those outcomes.
2. **Cross-domain help:** an owner edits another domain, requests bounded help, and obtains all affected approvals. One qualified non-author may also satisfy peer review. Missing ownership asks the user; no contribution self-approves by switching models.
3. **Overlap:** two directives select the same card or overlapping file/wiki scope. Prevent duplicate execution, surface the overlap, and hold affected implementation until the user resolves ordering; unrelated tasks continue.
4. **Quota handoff:** a fresh applicable window crosses its threshold. Save a bounded handoff, end the old writer, and either switch an approved small task within its limits, ask for a substantive/elevated switch, or wait. Failed polling never clears a known block; shorter-window recovery does not clear a longer-window block.
5. **Restart:** interrupt during execution, review, and git integration. Reconcile real state without replaying completed writes, preserve dirty worktrees, and wait for resume confirmation. Quota/budget events cannot silently restart paused work.
6. **Jev unavailable:** explicit mentions and unambiguous bindings still route; ambiguous recipients ask the user. Memory retrieval does not expand visibility when semantic ranking fails.
7. **Memory boundaries:** peers search current-project direct chats; cross-directive retrieval returns only the querying Krewling's own past assignments. Historical proposals and undelivered code are labeled and checked against the current tree.
8. **Review changes:** a commit changes after approval or the integration base advances. Invalidate/reconcile affected evidence and validate the combined result before reporting integration success.
9. **Stewardship:** scheduled inspections obey weekdays/hours; assigned work can proceed outside them. Missed inspections coalesce, allowance renewals obey the approved schedule, and manual/shutdown pauses persist.
10. **Acceptance and cleanup:** accepting a card permits cleanup only when the clean task worktree's contribution is preserved in integration history. Dirty/interrupted work remains; accepting a card does not itself authorize pushing or parent delivery.
11. **Repository departure:** leaving an open repository while a task executes offers Stay/Pause/Finish; idle departure pauses quietly. Other still-open repositories remain unaffected. Reopening requires confirmation, while merely navigating between project rooms does not pause execution.
12. **Manual mission completion:** accepting the last card leaves the directive's completion under human control. Only the explicit completion action stops it as a completed mission; neither delivery nor acceptance automatically archives it or deletes the integration worktree.

## Jev integration — selected applications and boundaries

| Application | Jev contribution | Explicit rules that remain authoritative |
| --- | --- | --- |
| Room routing | Select a relevant recipient or score a bounded candidate set. | Mentions, project membership, eligibility, fan-out limits, and user recipient overrides. |
| Peer help/review matching | Rank relevant expertise among eligible peers. | Domain ownership, non-author review requirement, capacity, and no automatic owner substitution. |
| Task triage | Classify work and suggest affected domains, complexity, duplicate candidates, or scope uncertainty. | Approved mandate, declared ownership, human-approved small-task labels, and existing card claims. |
| Memory retrieval | Rank already-accessible search results for relevance. | Filter project/identity access before ranking; retain source/version labels and revalidate claims. |
| Activity triage (deferred) | Could classify routine updates versus attention-worthy events later. | Not selected for the first release; required questions, failures, and stop reasons remain visible. |
| Execution model routing | Reuse existing task profiling through the smart router. | Allowed models, capabilities, quota gates, budgets, and explicit permission for substantial switches or elevation. |

D38 selects routing, matching, triage, and memory ranking alongside existing execution-model routing; activity triage is deferred. Prefer deterministic handling for explicit mentions, direct ownership matches, quota arithmetic, deadlines, and dependency checks. Decision calls consume budget and need bounded context, a bounded overall deadline, traceable outcomes, and consumer-specific fallback. Jev does not generate handoff notes or replace substantive peer review. Semantic outputs never grant permissions or clear approval/ownership gates.

## Capacity-aware execution

- Reuse provider usage fetchers and shared polling; inspect the actual windows/pools applicable to the chosen model rather than hardcoding five-hour windows.
- A threshold near 80% gates new work on the constrained allowance. This is best-effort: telemetry delay, in-flight jobs, and other clients can overshoot it.
- A reported reset time schedules a fresh check, not proof of clearance. D29 preserves known blocks through failed refreshes; D28 permits warned continuation only when no known block exists. All mandate/review/lifecycle gates still apply.
- Capacity waiting is distinct from manual pause, shutdown pause, and exhausted project budgets. A quota reset must not clear those other stop reasons.
- Poll without inference calls, coalesce across waiting projects, and back off on errors/rate limiting. Finalize cadence and provider-specific recovery detection in the quota investigation; preserve the confirmed blocking and resumption rules.
- Existing fetchers include provider endpoints and session-log fallbacks; their presence in code is not proof of live availability. Verify supported sources and freshness during the implementation spike.
- Checkpoint records capture progress, decisions, worktree/branch, changed files, validation results, and unfinished work. Stop the old executor and its mutating commands before a replacement takes over the same task worktree. Verify repository/process state on continuation rather than trusting notes alone. A bounded attempt to obtain agent notes may consume additional quota; if unavailable, retain a runtime-generated recovery record and mark it incomplete. No forced commit or claim that in-flight work can always stop at exactly 80%.
- Auto-switching preserves Krewling identity and domain/card ownership. A change of execution model is not a transfer to a different Krewling.

## Implementation investigations and prototype exit gates

These are concrete engineering tasks within the proposed workstream, not permission to change confirmed product behavior.

| Investigation | Required outcome before dependent implementation |
| --- | --- |
| Executor compatibility | Enumerate every existing executor/model option and verify interruption, notes/recovery, permissions, context injection, and usable run duration. Record supported operations and explicit exclusions; do not assume CLI flags or enforceability transfer across brands. |
| Quota observations | Verify sources, timestamps, account/pool identity, shared consumption across repositories, polling/backoff, and resets. Distinguish unavailable data from a known block, and block stale observations from falsely clearing the latter. |
| Durable ownership and events | Define versioned schemas, migrations, idempotent dispatch/reconciliation, queue fairness, lease recovery, source-scoped memory, and identity concurrency without duplicating existing job/chat state. |
| Worktree and wiki integration | Define explicit target branches, reviewed-commit merges, retained acceptance records, stable wiki draft identity, dirty-root behavior, and safe parent refresh. Prove existing merge-to-Done behavior cannot leak into Krew integration. |
| UI interaction model | Review the Krew panel's project/roster/waiting views, project-room event density, direct-chat source labels, template/mandate diff, and local-result/acceptance actions before building them with existing Nuxt UI primitives. |
| Project lifecycle | Implement manual completion (D63) and repository-departure pause (D62); specify archive/cancellation mechanics, preservation of unaccepted work, schedule timezone/DST handling, and close/drain recovery. Bring any new product-policy choice back to the user. |

The first finite-mission prototype must demonstrate the entire local workflow plus restart recovery before stewardship is enabled. Full release must pass all acceptance scenarios and verify the selected Jev consumers, quota behavior, schedules, memory boundaries, and settings/tier coverage. Run the repository's required lint/typecheck and targeted behavioral tests; no broad refactor is justified by this feature alone.

Ouro was removed on 2026-10-12. After the prototype, record whether users need editable branching/retry flows beyond the approved mandate and review policies; if they do, that is new scope rather than an Ouro revival.

## Alignment record

On 2026-09-30, after reviewing the accumulated scope and settling repository departure and manual mission completion, the user explicitly selected **“Aligned—finalize the spec.”** The 63 decisions above are the scope baseline. This specification includes the implementation sequence, required engineering investigations, operational defaults, and acceptance scenarios needed to prepare a workstream. No implementation workstream/cards are created by this document. Any later change to the confirmed product behavior must be identified as a scope change rather than silently inferred during implementation.
