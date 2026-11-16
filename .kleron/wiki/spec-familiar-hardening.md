---
title: 'Spec: Familiar hardening (news, closure, asks, lighter directives)'
created: '2026-11-16T16:54:27.789Z'
updated: '2026-11-16T17:40:00.000Z'
---
# Spec: Familiar hardening (news, closure, asks, lighter directives)

Workstream: **WS31 Familiar**. A hardening pass over [[spec-familiar]], [[spec-familiar-summary]], [[spec-familiar-sidekick]] and [[spec-familiar-chains]].
Status: **design scoped 2026-11-16** from a code audit plus a read of the live Familiar store (three weeks of use: 147 runs, 69 approvals, 225 feed cards, 16 briefs). Cards are not cut yet. The inbox layout (§4.2) was settled 2026-11-16 from mocks (artifact "Familiar inbox layout mocks", versions 1 to 3).

## 1. Why

Four things irk in daily use:

1. The brief has said the same thing about Oscine for two weeks, as if Familiar kept working it. It did not: Oscine has had no run since 2026-11-02.
2. The inbox buries results and decisions behind nested disclosures, and its controls are small or appear only on hover.
3. The Policy page is a read-only table that is mostly dashes, with MCP trust at the bottom.
4. Setting up a project access and a directive means two five-step forms and a separate Approve.

They share one cause. **Each surface renders an internal table instead of what changed or what you must decide**: the brief prints store state, the inbox prints one bubble per run, Policy prints the tier table, and the directive form prints the `Directive` type. And **nothing Familiar raises closes by itself**, so it comes back every day.

## 2. What the audit found

### 2.1 Brief and memory

- **Directive roster printed as news.** `directivesBlock` (`src/main/familiar/brief.ts`) lists every live directive with its run count whenever an access has two or more, including "0 runs". The narrative prompt (`briefNarrativePrompt`) asks first for "what the reader asked for… the directives worked", so the model restates the directive purposes as today's work. `templateNarrative` already filters to directives that ran; the Details block does not.
- **An ownership that never ends.** `ownershipBlock` (`src/main/familiar/chainBrief.ts`) emits a block for every `active` ownership. W24 stayed active after its chain landed because a human-only card (W24-11) is still open. The block's `… · landed` line carries no date, and the narrative retold it as fresh work ("I successfully pushed the W24 effort", 2026-11-13).
- **Doc drift cannot stop.** `docDriftTemplate.prompt` (`src/main/familiar/upkeep/templates/docDrift.ts`) returns null only when there are no commits **and** no open findings. With 11 open findings and an unchanged HEAD it started an agent run on almost every slot. Upkeep is report-only, so Familiar cannot close what it found.
- **Memory is a log.** Each of those runs called `kleron_familiar_remember`. Prompts carry the newest 20 notes per access (`memorySection`, `PROMPT_NOTES_MAX`, `src/main/familiar/prompt.ts`), unscoped by directive. 12 of the Kleron access's newest 20 notes are near-identical "0 new commits, all 11 still hold".
- **The narrative has no history.** It gets today's Details only: no previous brief, and no mark of what is new.
- The `briefs` table records `sources` per brief, but nothing reads it to decide whether an item was already reported.

### 2.2 Inbox

- 124 of 225 cards are run status; 27 are requests. Both render as first-person bubbles with the avatar, so "Doc drift: nothing new" carries the weight of "Can I push?".
- A run's result is clamped to three lines (`FamiliarFeedCard.vue`, `embed.summary`). The full text is behind Details; failure output is behind a second collapsible inside Details.
- Timeline, Steer, Show chain and chain pause/stop live only in a hover toolbar of `xs` icon buttons (`FamiliarMessage.vue`, `#tools`).
- Disclosure state is a local ref (`detailsOpen`, request `open`), lost when the tab unmounts.
- Items that wait on you are interleaved by time. The only pointer is an `xs` "N things need you" pill.
- **Bug:** `FamiliarRequestCard.vue` never passes `ask` to `FamiliarMessage`, so a request that waits on you has no `data-ask` and is missing from that pill.

### 2.3 Policy and approvals

- **69 of 69 approvals were approved.** None was denied.
- **50 of 147 runs are resumes** after an approval (about $22, and up to 54 minutes of waiting per ask).
- **32 asks labelled "Merge" were lint and typecheck commands** that redirected output to `/tmp`. `locationClass` (`src/main/familiar/policy/classify.ts`) classes any write outside the worktree or scratch folder as `merge`. All 32 date from 2026-10-28..31, before the scratch folder; the class still means two unrelated things ("Merge, or touch the main checkout").
- **At least 18 of 27 push and open-PR asks** targeted Familiar's own `familiar/*` branches.
- The Policy page (`FamiliarPolicy.vue`) has no controls. It omits what the gate also applies: directive tightenings, the run-kind layer (`runTiersFor`), one-shot grants, connector tables and the checks allowlist. `Directive.trustedMcp` is enforced and has no editor.
- The same 14-select tier grid appears three times: Policy (read-only), the access form, the directive form.
- Copy errors: the intro names only Money and Config as fixed (`unknown` and `mcp-trusted` are too); "All tools… tells you in the feed" is untrue for read-verb tools, which stay `read`.

### 2.4 Directives and onboarding

- The directive form is five steps and about 45 controls; the access form is five steps and about 31. Saving an access leaves it a draft that needs Approve.
- Use in the store: none of the three directives sets tier overrides, a budget, an agent or a routing profile, and one has match rules. Of 27 filings, 20 were explicit, 5 fell to the default, 1 was Jev and 1 the supervisor.
- A Sidekick directive is seeded live with every access, so the real minimum is one access. Nothing says so.
- Bugs: the connector channel is on by default with no switch (`FamiliarAccessForm.vue`); runs per day `0` means unlimited; a new access defaults billing to `overflow` while a saved one without the field reads as `subscription`; upkeep options are clamped silently (`upkeep.ts`); Scheduled requests has an empty state with no way to add one.

## 3. Decisions

| # | Decision |
|---|---|
| FH1 | **The brief reports news, not state.** Every Details line has a key and a state. A line is **new** when its key or state differs from the last brief that reported it; otherwise it is **standing**. |
| FH2 | Standing items collapse into one **Still open** block with ages ("W24-11 waits on you · 14 d"). A standing item that waits on you is said again in the narrative once a week, not daily. |
| FH3 | **A quiet day sends one line** ("Nothing new since Friday. 1 thing still waits on you."), with no model call. |
| FH4 | The narrative sees only the new items, the standing count and the window's start date. It must not describe a standing item as work done. The directive roster leaves the brief. |
| FH5 | **Things close.** An ownership whose chain landed and whose remaining cards are all human-only goes **idle**: it stops contributing to the brief, and its human-only cards move to Still open. |
| FH6 | **Upkeep skips when nothing changed.** The host compares the default branch's HEAD with the one the job last checked and starts no run when they match. Open findings are re-verified when a commit touches their doc or weekly, whichever comes first. |
| FH7 | A findings group gets a **Fix these** action that hands the findings to the default directive as a request. Upkeep itself stays report-only. |
| FH8 | **Notes can be keyed.** `kleron_familiar_remember` takes an optional `key`; a note with a key replaces the earlier one. Upkeep and scheduled jobs are told to use one. Notes carry the directive that wrote them, and a prompt takes that directive's notes first. |
| FH9 | A run's prompt gets a **work history**: its directive's last five runs (date, trigger, outcome, HEAD), read from `runs`. No new store. |
| FH10 | **Standing grants.** A project access may hold pattern grants for `push` and `open-pr` on branches matching a pattern (default `familiar/*`). A call that matches runs as `auto-report`. `merge`, `send` and `comment` stay one-shot. Force flags, `--delete` and `--mirror` stay denied (D13). This loosens D6 for Familiar's own branches, chosen 2026-11-16. |
| FH11 | An approval card for a grantable ask offers **Always allow in this project**, which adds the standing grant. A human click, so D18 holds. |
| FH12 | **Split the `merge` class.** A write outside the worktree becomes `outside-write` (default Ask); `merge` means merging a PR only. |
| FH13 | **Policy becomes a review of asks**, per project access: MCP servers first and editable in place, then standing grants, then what was asked (pattern, count, your answers), then only the tiers that differ from the default. The full table moves behind **All defaults**. |
| FH14 | One tier editor. The access owns it. A directive shows only its differences, behind **Tighten permissions**. |
| FH15 | **A directive is a name and a sentence.** It is created inline on the Directives tab and is live at once. Schedule, upkeep, limits, filing rules and tightening are opt-in sections on one page. |
| FH16 | **Saving a form you typed approves it.** The separate Approve remains only for changes Familiar proposes (D18). |
| FH17 | **First run is one screen:** "Let {name} work in this project", with the project root, detected checks, the spend cap, billing, and the standing grant for its own branches. Sidekick is seeded and named on that screen. |
| FH18 | The inbox separates **what needs you**, **conversations** and **activity**, as a **list with a reading pane** (mock layout B). This narrows SK3: the avatar and Familiar's voice move to the pane's resting page and to request threads, and runs become rows. |
| FH19 | **Triage.** While anything needs you and nothing is selected, the pane shows the **oldest** ask. Deciding it advances to the next oldest. |
| FH20 | **The pane rests on one page** when nothing needs you: Familiar's face with a one-line state, a live card only while a run works, the since-last-brief list, and the composer. Each block shows only when it has something to say. |
| FH21 | **The Brief tab stays.** The resting page's "Earlier briefs" link opens it. |
| FH22 | **Starters are a proof of concept.** They are built only from open items, each one an action that already exists (Fix these, take the next ready card). No generic or model-written suggestions; with nothing open there are none. |

## 4. Design

### 4.1 Brief (FH1–FH4)

Each line the brief can print gets an item key and a state string:

| Line | Key | State |
|---|---|---|
| Finished run | `run:<id>` | `done` or `failed` |
| Parked or interrupted run | `run:<id>` | state plus stop reason |
| Pending approvals | `approvals:<accessId>` | sorted approval ids |
| Card in review | `card:<taskId>` | `in-review` |
| Chain | `chain:<id>` | status plus merged step count |
| Human-only card | `card:<taskId>` | `human-only` |
| Upkeep findings | `finding:<template>:<key>` | `open` or `resolved` |

`produceBrief` writes them into `sources` as `{ kind: 'item', key, state, firstReportedAt }`. The next brief reads the previous brief's items: same key and state means standing, and it keeps `firstReportedAt`, which is the age FH2 prints.

Sections become **New** (per access, as today) and **Still open** (one list across accesses, oldest first). A no-news upkeep run ("nothing new") is not a Done line; a job that ran and found nothing counts once in a "Checks run" tally.

The narrative prompt is given the New section, a sentence stating how many items are standing and which of them wait on the reader, and "since {date}". Paragraph one changes from "what the reader asked for" to "what was worked on and why, from the runs below". With no new items the brief is the one template line of FH3, and the digest card shows that line without a Details disclosure.

### 4.2 Inbox (FH18–FH22)

**The list** (left, about 40% at wide widths) has three groups, each a dense row (status dot, title, one line, age or time):

- **Needs you**: approvals, proposals, parked or interrupted runs, requests waiting on a reply, human-only cards from idle ownerships. Sorted oldest first, with a count on the tab.
- **Conversations**: request threads.
- **Activity**: runs, chain progress, schedules. Repeats coalesce into one row ("Doc drift 5× · skipped: main unchanged").

**The pane** (right) shows the selected row in full, with nothing collapsed: title, every action as a labelled button, facts, the result or thread, and the timeline. It replaces in-place Details, the nested Full output disclosure and the hover toolbar. A request's reply box is in the pane.

**Triage (FH19).** With asks open and no selection, the pane shows the oldest one with its position ("1 of 3 waiting on you"). Allow, Deny or any other reply advances to the next oldest. Picking another row leaves triage; **Back to triage** returns. Keys: `A` allow, `D` deny, `J`/`K` next and previous, registered with the panel's other shortcuts.

**Resting page (FH20).** With nothing open and no selection, top to bottom:

1. Familiar's face and one line in its voice ("All clear. Next up is Doc drift tonight.").
2. **Working on**, only while a run is live: its title, cost so far, the last three timeline lines, Steer and Stop.
3. **Since {last brief}**: New, Still open (with ages) and Checks, each line opening its row. An **Earlier briefs** link opens the Brief tab (FH21).
4. The composer (Tell Familiar…), with starters (FH22) under it.

**Starters (FH22).** A starter is a button for an action Familiar already offers on an open item, so it cannot be stale: it exists while the item does. First set: Fix these (open findings), Take the next ready card (an owned workstream with one). Anything broader waits for evidence that these get used.

**Rail width.** There is no pane. The resting page folds into a one-line strip above the list (face, state line); tapping it or a row opens the page or the detail as a drill-in with Back. Triage does not auto-open in the rail; Needs you stays the first group.

**Fixes carried with it:** `FamiliarRequestCard` passes `ask`; the selection and scroll position live in the store so a tab switch keeps them.

### 4.3 Closure (FH5–FH7)

- **Idle ownership.** After a chain lands, if `planChain` has no card Familiar can take, the ownership's status becomes `idle`. Assigning or unblocking a card it can take makes it `active` again. The Chains view still lists it.
- **Upkeep precheck.** `schedule_state` gains the HEAD sha the job last checked. Agent templates expose `unchanged(ctx)`; when it returns true the host records the slot as skipped and writes no run, card or note. Doc drift re-verifies open findings when `git log <lastSha>..HEAD -- <doc>` is non-empty for a finding's doc, or seven days after the last verification.
- **Fix these.** On a findings group in the brief and on the triage card: opens a request under the default directive with the findings' titles and keys as its body.

### 4.4 Memory and history (FH8, FH9)

- `notes` gains `key` and `directive_id`. A keyed write upserts on `(access_id, key)`.
- `memorySection` takes up to `PROMPT_NOTES_MAX` notes: the running directive's first, then the access's, newest first.
- Upkeep and scheduled-request prompts say: "Keep one note for this job, with the key `{jobId}`."
- Migration: collapse existing notes that share a first 40 characters and an access into the newest one. Reviewed by hand first; the store is small.
- The history section is five lines: `2026-11-15 · schedule · done · 14ed78fd · No new doc drift…`.

### 4.5 Policy and grants (FH10–FH14)

- `ProjectAccess.standingGrants: { action: 'push' | 'open-pr'; branch: string; remote: string }[]`. The gate checks them in `evaluate` before queuing an approval; a match is `auto-report`. Editing them in the access form is a human save (FH16).
- The approval card shows **Always allow in this project** when the grant is a git push or open-PR whose target matches `familiar/*`.
- `outside-write` joins `ActionClass` with default `ask`; `locationClass` and `writeClass` return it. Existing `merge` overrides are copied to `outside-write` on migration so nothing loosens.
- Policy page per access, top to bottom: **MCP servers** (each server the project configures, with Off / Reads / All tools), **Standing grants**, **Asked recently** (grouped by class and target pattern, with counts and a grant action where one applies), **Changed from default**, then **All defaults** as a disclosure. `Directive.trustedMcp` gets its editor under the directive's Tighten permissions.
- Copy fixes from §2.3.

### 4.6 Directives and onboarding (FH15–FH17)

- Directives tab: an inline row (name, what it is for) adds a live directive. Edit opens one page with the body and collapsed sections: Schedule, Upkeep, Limits, Filing rules, Tighten permissions. A section shows a summary when set and nothing when not.
- Upkeep templates appear as three one-click presets on the directive.
- The access form becomes the first-run screen of FH17 plus a **More** disclosure for the rest. Save creates and approves in one confirmed action.
- Fixes: a connector channel switch; runs per day `0` reads "No limit" with a warning when billing can spend; one billing default; upkeep option validation in the form; an Add action on Scheduled requests.

## 5. Data shapes (draft)

```ts
// brief sources
type BriefSource =
  | /* existing kinds */
  | { kind: 'item'; key: string; state: string; firstReportedAt: number }

// notes
interface FamiliarNote { /* existing */ key?: string; directiveId?: string }

// access
interface StandingGrant { action: 'push' | 'open-pr'; branch: string; remote: string }
interface ProjectAccess { /* existing */ standingGrants?: StandingGrant[] }

// ownership
type OwnershipStatus = 'active' | 'idle' | 'released'

// policy
type ActionClass = /* existing */ | 'outside-write'
```

## 6. Order of work

1. **Brief and closure** (FH1–FH9): defects with small fixes, and the largest gain in trust.
2. **Grants and class split** (FH10–FH12): removes most asks and a third of runs.
3. **Inbox** (FH18–FH22).
4. **Policy page** (FH13, FH14).
5. **Directives and onboarding** (FH15–FH17).

## 7. Open questions

1. At what panel width does the pane appear, and is the split resizable?
2. Should the standing grant for `familiar/*` be on by default for a new access, or offered on the first ask? Draft: on by default, shown on the first-run screen.
3. Should existing accesses get a one-time proposal card for the standing grant?
4. Does the weekly re-mention of a standing ask (FH2) reset when you open the item?
5. Does Fix these (FH7) need its own directive preset, or is Sidekick enough?
