---
title: 'Homepage Direction: A Workshop, Not a Factory'
created: '2026-11-25T14:05:55.853Z'
updated: '2026-11-25T15:00:00.000Z'
---
# Homepage Direction: A Workshop, Not a Factory

Draft 2026-11-25, for review. It covers the homepage structure and copy only; no layout work has been done yet. It builds on [[direction-positioning-and-design]] and follows its category, promise, pillars and Use/Avoid table. For the `kleron-site` homepage it replaces the earlier "stock Nuxt UI components, no bespoke visuals" rule.

## The idea

Kleron can take you most of the way to a software factory. What sets it apart is that **you choose how far to go**, from typing every line to a squad of Familiars picking up cards. Throughout, it keeps the parts that make you the engineer: understanding your code, deciding what ships, and making the commit.

- **Category:** *development engine* (§2.1). It has to pass the search for existing uses first.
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

**Title:** A workshop, not a factory.

**Description:** Kleron is a development engine for people who write code. Work by hand, pair with an agent, or hand whole cards off, and move between them whenever you like. Whatever you hand off, you see every step, and nothing lands until you say so. You stay the engineer.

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

**Keep your craft.**

Agents can write a lot of code. Kleron is built so you keep what matters: knowing what's in your repo, deciding what ships, and the commit with your name on it. Use as much help as the job needs, and no more than you want.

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

**Make your own:** Describe an outcome in a sentence, and Kleron drafts a Familiar you can read and edit before turning it on. *(Verify this ships in the 0.28 UI. `squad:draft-familiar` is wired up.)*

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

1. **The commit is yours.** Agent changes are staged in your project. Familiars never push to main, and chats never commit for you.
2. **See and shape what agents touch.** Plans, diffs, tool calls and the running app are all in view and all editable. You correct the work directly instead of re-prompting.
3. **Interruptions in one place.** Every question and permission prompt, from every project, collects under Needs you. You answer on your schedule, not theirs.
4. **Stay fluent.** An optional Familiar sends digests and short quizzes on what changed, so you still know your codebase when you open a file. *(Rydia is off by default. Verify it ships.)*

Small footnote line: *Wellbeing reminders and timers are there too, if you want them.* Per §4.1, nudges are seasoning and don't lead.

## 7. How it's different (bento)

This is the "How it's different" section from §6 of the direction doc, built from the §2.4 pillars. Each cell uses a real crop, or a short clip later (§5).

- **Every agent, one place:** The same board, wiki, tools, questions and approvals on Claude Code, Codex, Cursor, Kiro, Antigravity and local models.
- **Standards enforced by tools, not hope:** Specs, cards and their lifecycle are actions the agent takes, not text it has to remember.
- **See and shape:** Diff cards, Preview with element picking, the Hub and Spaces.
- **Keep your place across projects:** Spaces keep running when you leave them, and Needs you gathers what's waiting.

This section replaces the current Home step and the agents feature grid.

## 8. Start simple

Keep the current modes section, with a new title: **Grows with you, not ahead of you.** The body stays as it is.

## 9. Agents + Local-first

Keep both as they are. The local-first title is **Your machine, your accounts, your code.** "No telemetry" and the privacy link wait for the [[spec-security-hardening]] claim gate (§2.4). The current site already states them, so flag that before launch.

## 10. CTA

**Title:** Kleron 1.0 is on its way

**Description:** Built for people who write code. Signed builds for macOS, Windows and Linux, and the source, arrive with 1.0.

---

## Light mode plan

1. `nuxt.config.ts`: default to `system` rather than forced dark.
2. `main.css`: give the `--kl-*` product-surface tokens light values under `:root` and keep the dark values under `.dark`. Remove the forced `dark` class from `WorkspacePanel.vue`.
3. Capture pipeline: add `--theme light|dark` to `tools/capture/shoot.mjs`, which currently hard-codes dark at around line 317. Export `<key>-light-<w>` variants and add them to `screenshots.json`.
4. `ProductShot.vue`: pick the variant from `useColorMode()`.
5. Re-shoot both themes against 0.28, and add the new Editor Mode capture.

## Open questions

- Does the Familiar drafting UI ship in 0.28? Does Rydia?
- Hero: "A workshop, not a factory." as the H1, or "You stay the engineer."? The other line could move to the manifesto band.
- Does "development engine" survive the search for existing uses (§8 of the direction doc)?
- Should the bento replace the current Hub step entirely?
