---
title: 'Homepage Direction: A Workshop, Not a Factory'
created: '2026-11-25T14:05:55.853Z'
updated: '2026-11-25T18:08:24.480Z'
---
# Homepage Direction: A Workshop, Not a Factory

Draft 2026-11-25, for review. It covers the homepage structure and copy only; no layout work has been done yet. It builds on [[direction-positioning-and-design]] and follows its category, promise, pillars and Use/Avoid table. For the `kleron-site` homepage it replaces the earlier "stock Nuxt UI components, no bespoke visuals" rule. The open questions were settled on 2026-11-25 (WS39-2); see **Settled questions** at the end.

## The idea

Kleron can take you most of the way to a software factory. What sets it apart is that **you choose how far to go**, from typing every line to a squad of Familiars picking up cards. Throughout, it keeps the parts that make you the engineer: understanding your code, deciding what ships, and making the commit.

- **Category:** *development engine* (§2.1). It passed the search for existing uses (see Settled questions).
- **Promise:** *You stay the engineer.* (§2.2)
- **Spine:** the dial, from hands-on to hands-off. Each stop on it is a section of the page.
- **Voice:** *keep your craft*, and *a workshop, not a factory*. Calm, plain, short sentences (§3).
- **Audience:** people who write code and juggle several projects and agents. Say it positively and never sneer at anyone. Don't market Kleron as solo-only.

### Tone rules

- Use the §3 table. Never write: agentic IDE, ADE, AI-powered, autonomous, 10x, ship faster, while you sleep, AI teammates, or vibe coding.
- Talk about judgement, understanding and taste, not speed or volume. Avoid framings like "agents do the work".
- Every capability claim names the control that comes with it: worktree, ask, apply, limit or pause.
- Be concrete. Name the real thing: Changes card, Needs you, Agent To Do.
- No competitor comparisons. "Not a factory" describes a choice and doesn't name anyone.
- A Familiar is "it", never "he" or "she". Describe Familiars as *delegation with oversight*.

## Page structure

**No eyebrows.** Don't put small kicker labels (category, step name, section name) above headings. Each heading has to stand on its own. The stop names appear only in the hero dial, which links to each stop's section.

Section surfaces alternate on purpose. **Dark is reserved for "you're looking at the app"**, meaning the product stages. Sections led by copy sit on warm paper or brand surfaces. In light mode, the paper sections become the default page and the product stages use light captures.

| # | Section | Surface | Visual |
|---|---|---|---|
| 0 | Hero + dial | page | Interactive dial swapping real UI |
| 1 | Manifesto band | full-bleed primary (amber) | Type only |
| 2 | Stop 1: By hand | paper | Editor Mode capture |
| 3 | Stop 2: Side by side | page | Plan card + permission prompt crops |
| 4 | Stop 3: Hand it off | paper | Kanban kickoff → Changes card |
| 5 | Stop 4: Step away (Squad) | dark, avatar marquee | Squad box crop |
| 6 | Keep your craft | page, editorial | Large type, four proofs |
| 7 | How it's different (bento) | paper | §2.4 pillars, real crops or short clips |
| 8 | Start simple (modes) | page | Existing WorkspacePanel tabs |
| 9 | Bring your agents + Local-first | page | Badges, features |
| 10 | CTA | primary-tinted | None |

---

## 0. Hero

**Title:** A workshop, not a factory. *(Owner's decision, 2026-11-25.)*

**Description:** Kleron is a development engine for people who write code. Work by hand, pair with an agent, or hand whole cards off, and move between them whenever you like. Whatever you hand off, you see every step, and nothing lands until you say so.

"You stay the engineer." moved to the manifesto band directly below, so the description no longer ends on it.

**Links:** Download · Read the docs

**The dial** is a segmented control under the copy, labelled "How hands-on today?". Each stop swaps the hero visual and shows a one-line caption:

| Stop | Caption | Visual |
|---|---|---|
| By hand | Your editor, terminal and git. Agents wait until you call them. | Editor Mode capture (**new capture needed**) |
| Side by side | Ask first, see the plan, approve each edit. | `crop-plan` / `crop-permission` |
| Hand it off | Send a card to an agent in its own worktree. Review it when it's back. | `crop-kanban` → `crop-changes` |
| Step away | Familiars pick up Agent To Do cards and ask you when it matters. | `hub` / `crop-squad` |

The dial starts on **Side by side**. It respects reduced motion by skipping the crossfade.

## 1. Manifesto band

**You stay the engineer.**

Agents can write a lot of code. Kleron is built so you keep your craft: knowing what's in your repo, deciding what ships, and the commit with your name on it. Use as much help as the job needs, and no more than you want.

## 2. Stop 1: By hand

**Title:** A real workspace first

**Body:** Kleron has an editor, terminal, git and preview built in. In Editor Mode there's no chat taking the middle of the screen. It's your code, with an agent a shortcut away when you want one.

- **Editor Mode:** No privileged chat zone. Arrange panels your way and save layouts.
- **Terminal and Git:** Commit, push, stash and merge, and follow it all in the History graph.
- **Preview:** Run your app inside Kleron and read its console and network traffic.

## 3. Stop 2: Side by side

**Title:** Pair with an agent, at your pace

**Body:** Start a chat and decide how closely you work together. Have it show you a plan first, ask before every edit and command, or just get on with it. You can change that mid-conversation.

- **Plan first:** Approve or reject the plan before any code changes.
- **Ask before each edit:** Allow, always allow or deny, the moment it asks.
- **Point at it:** Pick an element in Preview, a card or a file, and it becomes chat context.
- **Diffs as they happen:** Read every edit as it's made, not as one wall at the end.

## 4. Stop 3: Hand it off

**Title:** Hand over a card, keep the say

**Body:** Plan on a Kanban board that lives in your repo, then send a card to an agent. It works in its own git worktree, away from your checkout, and comes back as a Changes card you apply, keep or discard. Applying stages the changes. The commit is still yours to make.

- **The plan lives in the repo:** Cards and Wiki docs sit in `.kleron/`, versioned with the code.
- **Isolated worktrees:** Several agents can work at once without touching your branch.
- **Apply, keep or discard:** Nothing reaches your project until you say so.

## 5. Stop 4: Step away (the Squad)

**Background:** three rows of about 28 generated avatars, at about 4% opacity, scrolling slowly in alternating directions. They're `aria-hidden` and pause under `prefers-reduced-motion`. No Familiar is named in the foreground.

**Title:** Delegation, with oversight

**Body:** Familiars are agents you give an outcome to, like "keep main green" or "keep the docs true to the code." They pick up Agent To Do cards and run on schedules, each in its own worktree, and bring anything that needs a decision to you.

**What they're for** (chips or a short list, taken from the built-ins' outcome lines):

- Keep main green and open PRs moving
- A morning pass across your projects: what moved, what's stuck
- Keep the board honest, and turn a ready spec into draft cards
- Check the app still looks and works as designed
- Keep the docs true to the code, and explain every release
- Keep you fluent in your own codebase as it changes

**Make your own:** Describe an outcome in a sentence, and Kleron drafts a Familiar you can read and edit before turning it on. *(Ships in 0.28: the Squad list's **New Familiar** button opens `SquadNewFamiliarModal.vue`, which calls `squad:draft-familiar` and shows the draft to check and edit before you add it. The modal asks for "the domain it should own"; "outcome" matches the built-ins' `outcome:` lines, so either word is accurate.)*

**Lines it won't cross** (feature grid):

- **Hard lines, not promises:** It never pushes to main and never edits itself. Git hooks enforce this, not instructions.
- **Asks before it matters:** Merging, posting as you, spending money and deleting always wait for you.
- **Limits you set:** A weekly allowance, how many jobs run at once, and a time limit per job.
- **Answer from anywhere:** Needs you in the Hub, or Discord and ntfy on your phone.

**Note:** Off by default, and part of Advanced mode.

**Do not claim** the event triggers (CI failed, PR activity, release tags). `builtIns.ts` marks them P3.

## 6. Keep your craft

An editorial layout: a large statement on the left and four numbered proofs on the right. It follows §4.1 (engagement through legibility): the proofs are about seeing and shaping, and nudges come last.

**Title:** Help that doesn't cost you your edge

1. **Their work stays isolated.** By default, agents work in their own Git worktrees, so nothing reaches your checkout until you apply it. Familiars never push to main. *(Don't claim agents never commit: a chat agent commits whenever it's asked to, or decides to.)*
2. **See and shape what agents touch.** Plans, diffs, tool calls and the running app are all in view and all editable. You correct the work directly instead of re-prompting.
3. **Interruptions in one place.** Every question and permission prompt, from every project, collects under Needs you. You answer on your schedule, not theirs.
4. **Stay fluent.** An optional Familiar sends digests and short quizzes on what changed, so you still know your codebase when you open a file. *(Ships in 0.28 and is off by default: Rydia is a built-in in `builtIns.ts` with `on: false` and `code: false`, a Friday "Weekly digest" and a weekday "Daily questions" schedule.)*

Small footnote line: *Wellbeing reminders and timers are there too, if you want them.* Per §4.1, nudges are seasoning and don't lead.

## 7. How it's different (bento)

This is the "How it's different" section from §6 of the direction doc, built from the §2.4 pillars. Each cell uses a real crop, or a short clip later (§5).

- **Every agent, one place:** The same board, wiki, tools, questions and approvals on Claude Code, Codex, Cursor, Kiro, Antigravity and local models.
- **Standards enforced by tools, not hope:** Specs, cards and their lifecycle are actions the agent takes, not text it has to remember.
- **See and shape:** Diff cards, Preview with element picking, the Hub and Spaces.
- **Keep your place across projects:** Spaces keep running when you leave them, and Needs you gathers what's waiting.

This section **replaces the current Hub step (labelled "Home") entirely**, along with the agents feature grid. There is no separate Hub section; see Settled questions for where its content goes.

## 8. Start simple

Keep the current modes section, with a new title: **Grows with you, not ahead of you.** The body stays as it is.

## 9. Agents + Local-first

Keep both as they are. The local-first title is **Your machine, your accounts, your code.** "No telemetry" and the privacy link both pass the [[spec-security-hardening]] claim gate and stay. See Settled questions for the evidence.

## 10. CTA

**Title:** Kleron 1.0 is on its way

**Description:** Built for people who write code. Signed builds for macOS, Windows and Linux, and the source, arrive with 1.0.

*(Flag: the claim gate marks "Signed builds" as **No** until SEC-7, and the signing budget is still an open question in [[spec-security-hardening]]. Here it's a 1.0 promise, not a present claim, so it stays. If signing slips past 1.0, cut "Signed" rather than softening it.)*

---

## Light mode plan

1. `nuxt.config.ts`: default to `system` rather than forced dark.
2. `main.css`: give the `--kl-*` product-surface tokens light values under `:root` and keep the dark values under `.dark`. Remove the forced `dark` class from `WorkspacePanel.vue`.
3. Capture pipeline: add `--theme light|dark` to `tools/capture/shoot.mjs`, which currently hard-codes dark at around line 317. Export `<key>-light-<w>` variants and add them to `screenshots.json`.
4. `ProductShot.vue`: pick the variant from `useColorMode()`.
5. Re-shoot both themes against 0.28, and add the new Editor Mode capture.

## Settled questions

Settled 2026-11-25 for WS39-2. App checks were run against the `kleron` repo on `0-28-0/integration` at `1d3ede62` (`0.28.0-rc.6`), reading the source. The running app wasn't driven for these checks.

| Question | Answer | Checked against |
|---|---|---|
| Does the Familiar drafting UI ("Make your own") ship in 0.28? | **Yes.** The Squad list has a **New Familiar** button and menu item that open a two-step modal: describe it in a sentence, then check and edit the draft before adding it. | `src/renderer/src/components/hub/SquadList.vue:22,149,394`; `SquadNewFamiliarModal.vue` (last changed `c8c0e880`, 2026-11-22) calls `window.api.squadDraftFamiliar` → `squad:draft-familiar` (`src/main/familiar/squad/squadMain.ts:812,868`) |
| Does Rydia ship, and is it off by default? | **Yes, and yes.** It's the fifth built-in, with `on: false`, `code: false` and outcome "Keeps you fluent in your own codebase, as it changes under you." | `src/main/familiar/squad/builtIns.ts:1-4,192-203,277` |
| H1 | **"A workshop, not a factory."** (owner's decision). "You stay the engineer." becomes the manifesto band's title, and the hero description drops its closing line so it isn't repeated. | Owner, 2026-11-25 |
| Does "development engine" survive the search for existing uses? | **Yes.** No developer tool or AI coding product uses it as its category; current listings say "agentic development environment", "AI-native development platform" or similar. USPTO: "DEVELOPMENT ENGINE" (serial 75939944) is **abandoned**. "PRODUCT DEVELOPMENT ENGINE" (CoreObjects, 78658191) covers development services for others, a different mark and use; its live status wasn't confirmed. The phrase also reads as "game development engine", so the hero keeps "for people who write code" right after it. This was a web search, not legal clearance; a USPTO check before 1.0 would close it. | Web searches, 2026-11-25 (Justia trademark records 75939944 and 78658191; SourceForge, Slashdot and Product Hunt listings) |
| Does the bento replace the current Hub step entirely? | **Yes.** The Hub step's content is all covered elsewhere. The full-window `hub` capture is the hero dial's Step away visual. "Spaces keep running" and "Needs you" are the bento's "Keep your place across projects" cell, and "See and shape" names the Hub and Spaces. The only thing that goes is the "Spaces strip" feature, which is too small for a homepage claim. Delete the `loop.steps` `hub` entry with the deprecated `loop` section. | `kleron-site` `app/data/homepage.ts:81,185-218` (working tree on `w2/release-refresh`) |
| "No telemetry" vs the claim gate | **Passes, keep it.** The gate row "No Kleron account. No telemetry." is *Can say now: Yes* (V1, V2). Re-checked at rc.6: there's no analytics or crash-reporting library and no update checker in `package.json` or `src/`. | [[spec-security-hardening]] §4; `kleron` `1d3ede62` |
| Privacy link vs the claim gate | **Passes, keep it.** The spec's privacy-page card depends on SEC-1 to SEC-3. The page claims only SEC-1 (keys encrypted by the OS keychain), and that's in the code: `src/main/services/SecretsService.ts` uses `safeStorage`, and WS38-1 to WS38-5 are all Done. The page makes no SEC-2 or SEC-3 claims (browser reachability, Preview isolation). Its connection list matches the code: PokéAPI is listed, `open-meteo` is only in the CSP with no fetch, and there's no update check. **Follow-up:** the gate table still says SEC-1 is "No" because it was validated at `0.28.0-beta.2`, so update that row in [[spec-security-hardening]]. | `kleron-site` `app/pages/privacy.vue:22-77,83,130-143`; board WS38 |

**Claims cut:** none. Every claim checked here ships in 0.28 or passes the gate. The CTA's "Signed builds" is a 1.0 promise with an open dependency (§10 flag), not a present claim.
