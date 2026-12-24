# Slop audit: handoff

A line-by-line audit of this repo for the junk LLM agents leave behind. **It is half verified and paused.** This folder is everything another agent needs to finish it. Nothing in `src/` has been changed.

Audited at commit `06942eb4` (0.30.0-beta.6). All line numbers refer to that commit.

## The task, as the owner set it

1. Build a catalog of slop types from real examples on the web.
2. Read every source and test file in full against it. No sampling.
3. Give every finding to a second agent whose job is to **prove the code is needed**. Imports are not the only callers: check config, entry points, build scripts, dynamic loading and anything other people install or fork.
4. Merge duplicates so each line is counted once.

**Do not change any code.** The deliverable is a report: types of slop, where they are, how many lines can go, how risky each group is, and any real bugs found.

## Status

| Step | State |
|---|---|
| Catalog | Done: `CATALOG.md`, 22 types (S01-S22) |
| Full read | Done: 2,317 files, 521,095 lines, 95 batches. Checked against the readers' tool calls: no line unread |
| Defence of findings | 861 of 1,629 done. The other 768 are `"verdict": "unverified"` |
| Bug checks | 164 of 288 done (150 confirmed, 8 refuted, 6 plausible). The rest are `"verdict": "unchecked"` |
| Cross-file sweeps | Not started (scopes below) |
| Completeness check | Not started |
| Merge and report | Not started |

Lines that can go so far, each line counted once and replacement code subtracted. The two rows were merged separately, so adding them slightly overstates the total:

| | Findings | Net lines |
|---|---|---|
| Survived a skeptic, low risk | 723 | about 18,600 |
| Survived a skeptic, medium risk | 110 | about 4,600 |
| Survived a skeptic, high risk | 2 | 35 |
| Not yet verified | 768 | about 15,300 (expect less) |

About 6,450 of the verified lines are old design mocks under `scripts/mocks/`. Whether those are junk or an archive is the owner's call, so report them separately.

**Treat the verdicts with some suspicion.** The skeptics rejected only 19 of 861 findings, and they ran on a smaller model than the readers. Recheck every medium and high risk item, anything over 100 lines and every high-severity bug before relying on it.

## Files

- `findings.jsonl`: one finding per line. `verdict` is `removable`, `partly` (ranges already corrected), `needed`, `unsure` or `unverified`. `ranges` are the lines that would go; `replacement_lines` is what must be written instead.
- `bugs.jsonl`: real defects noticed while reading.
- `helpers.tsv`: general-purpose helpers seen in each file, the raw material for finding logic written several times.
- `leads.txt`: output of static scripts. These are **leads, not proof**, and many are false. `CLONE` is an exact copy, `DEAD`/`TESTONLY` are symbols, `STORE-MEMBER` and `IPC` are names never referenced elsewhere, `CHANNEL-ONCE`, `CSS`, `PROP` and `EMIT` speak for themselves.

`bugs.jsonl` omits 8 items on purpose, because this repo is public. The owner has them. If you find a way around a sandbox, permission, approval or secret-handling control, do not write it to this branch: tell the owner directly.

## What is left

1. **Defend the 768 unverified findings.** Open the code, not just the claim. Look for every route in "How code is reached" below, and use `git log`/`git blame`: a fix commit is a strong defence. For a test, name a realistic code change that only this test would catch; if there is one, it is needed. Correct the ranges.
2. **Check the unchecked bugs** by trying to refute each one. "Confirmed" needs a traced path from a reachable input to the wrong result.
3. **Run the cross-file sweeps**, skipping anything already in `findings.jsonl`:
   - Duplicate helpers in `src/main`, in `src/renderer`, in `src/shared`, and between them (start from `helpers.tsv`)
   - Duplicate test fixtures, fakes and builders across test files
   - `CLONE` leads
   - `DEAD` and `TESTONLY` symbols, then chains: code used only by code already marked removable
   - `STORE-MEMBER` leads in stores and composables
   - IPC: channels, preload methods and events with no caller, sender or listener
   - Settings keys nobody reads, and command ids nothing dispatches
   - CSS classes, props and emits
   - Legacy and compatibility code against what 0.28.x really wrote to disk
   - Tests that read the repo's own source text
   - Unused dependencies, npm scripts, assets, fixtures and config
4. **Ask what was missed**, and follow up.
5. **Merge and report.** Where findings overlap, the larger one owns the shared lines. `CATALOG.md` ends with the precedence rules.

## Rules for judging

- No packaged releases yet, but testers build from source and 0.28.x shipped on `main`. Data on their disks is real: the SQLite chat DB, settings JSON, `.kleron/` files, layouts, themes and widgets. Code that reads an older stored format is high risk unless that format never left a feature branch.
- Applied SQL migrations are never removable.
- Comments that carry a constraint, a platform quirk or a regression warning are not slop (see `AGENTS.md`).
- Dropping only the word `export` saves no lines.

### How code is reached, besides imports

IPC channel names (`src/main/ipc`, `src/preload`, `src/shared/ipc/contract.ts`); `electron.vite.config.ts` entries; workers; `import.meta.glob` and dynamic `import()`; Dockview panels by string id; Nuxt UI components auto-imported in templates, in either case style; template refs and `defineExpose`; command ids; settings keys as strings; MCP tool names called by agents; DB columns; CSS classes injected by Dockview, CodeMirror, xterm or Nuxt UI, or built by concatenation; CSS variables in custom themes; npm scripts, `.github/workflows`, electron-builder hooks and `scripts/eslint`; `docs/widgets` and `packages/*`, which widget authors copy or install; `.kleron/*.json`; spawned child processes; `resources/`.

## Setup notes

- Needs Node 24 (`engine-strict`). `npm ci` runs a postinstall that downloads Electron. Without network access for that, use `npm ci --ignore-scripts && npm rebuild node-pty`, which is enough for the tests.
- Baseline on Linux: all tests pass, apart from 10 skipped, and `tsc` on `tsconfig.node.json` is clean. Lint and the renderer typecheck were not run.
- The clone this ran from was shallow (history back to 2026-10-20).
