---
title: 'About Page Direction: Why Kleron Exists'
created: '2026-11-25T14:47:52.152Z'
updated: '2026-11-25T14:47:52.152Z'
---
# About Page Direction: Why Kleron Exists

Draft 2026-11-25, for review. This is a new `/about` page for the `kleron-site`. It carries the philosophy and the founder story that are too long for the homepage. It follows [[direction-positioning-and-design]] (voice, Use/Avoid table, what we don't claim) and the design rules in [[homepage-direction]]: no eyebrows, varied surfaces, and dark used only for product stages.

The homepage links here once, from the manifesto band ("Why Kleron exists →"). The header nav gets an **About** item.

## Shape of the page

| # | Section | Surface | Visual |
|---|---|---|---|
| 1 | Opening: why I built it | page, editorial, narrow column | Signed, first person |
| 2 | What I believe | paper | Numbered principles, large type |
| 3 | The honest claim | page | One pulled quote with sources |
| 4 | Case study: Oscine | dark (product stage) | Oscine's real Kleron board and wiki, plus a stats row |
| 5 | Built in Kleron, too | paper | Short note |
| 6 | CTA | primary-tinted | None |

This page is a story read top to bottom. It's not a feature list, so it uses no feature grids.

---

## 1. Opening: why I built it

First person and signed. The voice is calm and plain, with no hype. **This needs your words.** I haven't written your story for you. Answer these and I'll shape the answers into about 300 words:

- What did you use before? VS Code, Cursor, Windsurf, terminal CLIs (Claude Code, Codex), or a mix? For how long?
- What specifically broke for you? For example: losing track of what agents changed, being pushed toward full autonomy, a separate PM app per project, losing context between tools, cost, or feeling you were losing touch with your own code.
- Was there a moment you decided to build your own? (Kleron's first commit was 2026-03-10.)
- What did you refuse to give up: the editor, the commit, the board in the repo?
- Who do you hope Kleron is for?

**Working headline:** A workshop, not a factory.

**Working opening (placeholder to replace):** *I build software for a living, and I like it. When agents got good, every editor I used started pulling me toward the same place: describe what you want, wait, accept. I wanted the help without handing over the craft, so I built a place to work where I decide how much to hand off.*

## 2. What I believe

Numbered and in large type, each with one or two plain sentences. They are drawn from the direction doc's pillars and §4.1.

1. **You stay the engineer.** Agents work on the same project you can see and shape. They don't work in a black box you check on later.
2. **How hands-on to be is your call.** It changes per task, so it has to be easy to change. You might type every line in the morning and hand off a card in the afternoon.
3. **Standards belong in tools, not in hope.** Specs, cards and approvals are actions the agent takes, not text it has to remember to follow.
4. **Every agent, one way of working.** The same board, wiki, questions and approvals, whichever brand you run today.
5. **Legibility over nudges.** People stay engaged when they can see and touch the work. Reminders don't do that.
6. **Your machine, your accounts, your code.** No Kleron account and no Kleron server. *(The "no telemetry" wording waits for the [[spec-security-hardening]] claim gate.)*

## 3. The honest claim

A short section that sets Kleron apart by being candid. It's sourced from §1 of the direction doc.

> Kleron won't make your app better than a disciplined developer with a terminal and good notes. That's not the point. It keeps you oriented and in charge while you use as much help as you want.

There's room for one sourced line, for example METR's 2025 study finding that experienced developers were slower with AI tools while believing they were faster. It's used to explain why Kleron doesn't sell speed. Link the source and never name a competitor.

## 4. Case study: Oscine

**Title:** Oscine, built entirely in Kleron

**Body (draft):** Oscine is a local music player for large libraries, for Windows and Linux. It indexes your folders into a SQLite library, plays every common format, and has no streaming and no account. All of its development happened inside Kleron, and so did its website: planning, specs, code, review, git and releases. No other editor, no separate terminal app, no outside project-management tool.

**Stats row** (from the repos on 2026-11-25; recheck before launch):

| Stat | Oscine | oscine.app |
|---|---|---|
| Time | Jul 26 → Nov 17, 2026 (about 4 months) | Aug 26 → Nov 17, 2026 |
| Commits on main | 560 | 63 |
| Kanban cards | 102 | 22 |
| Wiki docs | 22 | 1 |
| Source lines | about 235k (ts/vue/rs/css, excluding generated) | about 8k |
| Version | 1.2.0-beta.1, MIT licensed | Live |

**Agents used, from commit trailers:** Claude (Opus 4.8, Opus 5, Opus 5.5, Fable 5) and Cursor, all run through Kleron. This supports the "every agent, one place" pillar.

**How the work flowed** (three short beats, each with a real capture):

1. **Planned in the repo.** Oscine's Kanban board and wiki specs, in `.kleron/`. *(New capture of Oscine's own board.)*
2. **Handed off by card, at the level each task needed.** Some features were written side by side, others were handed off whole. *(Ask the user for one example of each.)*
3. **Reviewed and landed by a person.** Every change came back as a diff to apply, and every commit was made by a person. *(Recheck that wording; Familiars may have opened PRs.)*

**Links:** Visit oscine.app · Oscine on GitHub

**To verify with the user:**

- The **Cursor** co-author trailers (26 in Oscine, Aug 22 – Sep 10; 7 in oscine-web) need confirming as the Cursor *agent CLI run inside Kleron*, not the Cursor editor. The "no Cursor" claim depends on it.
- "100% within Kleron" should be stated as plainly as the user said it. Is there any exception, such as GitHub's web UI for releases or Vercel for deploys? Being honest about edge cases makes the claim stronger.
- Is a quote from you about the experience OK? One line would do.

## 5. Built in Kleron, too

A short paper-surface note: Kleron has been built in Kleron since early on. Its board and wiki history are in git (§5.1 of the direction doc). Give a date from which this is true, if you know it.

## 6. CTA

**Title:** Try the workshop

**Description:** Kleron 1.0 arrives with signed builds for macOS, Windows and Linux, and the source.

**Links:** See what's coming · Read the docs

---

## Build notes

- A new `app/pages/about.vue` with `app/data/about.ts` and types, following the homepage pattern.
- New captures for the case study: Oscine's Kanban board and one Oscine wiki spec, shot with the existing pipeline by pointing it at the Oscine repo. Plus one Oscine app screenshot, taken from oscine-web's own captures.
- A signature or headshot is optional. Ask the user.
- SEO title: "About Kleron: a workshop, not a factory" (no "agentic").
