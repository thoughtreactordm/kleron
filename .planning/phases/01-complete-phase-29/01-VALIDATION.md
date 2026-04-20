---
phase: 1
slug: complete-phase-29
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-03-19
---

# Phase 1 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property               | Value                               |
| ---------------------- | ----------------------------------- |
| **Framework**          | vitest (renderer unit) + manual E2E |
| **Config file**        | vitest.config.ts (if present)       |
| **Quick run command**  | `npm run test`                      |
| **Full suite command** | `npm run test && npm run build`     |
| **Estimated runtime**  | ~30 seconds                         |

---

## Sampling Rate

- **After every task commit:** Run `npm run test`
- **After every plan wave:** Run `npm run test && npm run build`
- **Before `/gsd:verify-work`:** Full suite must be green
- **Max feedback latency:** 30 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement     | Test Type    | Automated Command | File Exists | Status     |
| ------- | ---- | ---- | --------------- | ------------ | ----------------- | ----------- | ---------- |
| 1-01-01 | 01   | 1    | CMND-02         | manual+build | `npm run build`   | ❌ W0       | ⬜ pending |
| 1-02-01 | 02   | 1    | TERM-01         | manual+build | `npm run build`   | ❌ W0       | ⬜ pending |
| 1-02-02 | 02   | 1    | TERM-02/03      | manual+build | `npm run build`   | ❌ W0       | ⬜ pending |
| 1-02-03 | 02   | 1    | TERM-04         | manual+build | `npm run build`   | ❌ W0       | ⬜ pending |
| 1-03-01 | 03   | 2    | INSG-01         | manual+build | `npm run build`   | ❌ W0       | ⬜ pending |
| 1-03-02 | 03   | 2    | INSG-02         | manual+build | `npm run build`   | ❌ W0       | ⬜ pending |
| 1-04-01 | 04   | 2    | OLLA-01         | manual+build | `npm run build`   | ❌ W0       | ⬜ pending |
| 1-04-02 | 04   | 2    | OLLA-02/CMMT-01 | manual+build | `npm run build`   | ❌ W0       | ⬜ pending |

_Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky_

---

## Wave 0 Requirements

- [ ] Verify `npm run build` compiles without errors (baseline)
- [ ] Confirm existing test infrastructure is runnable

_Note: This phase is UI/Electron-heavy — most verification is manual. Wave 0 establishes build baseline only._

---

## Manual-Only Verifications

| Behavior                                    | Requirement     | Why Manual                                   | Test Instructions                                                    |
| ------------------------------------------- | --------------- | -------------------------------------------- | -------------------------------------------------------------------- |
| Command palette opens with Ctrl+P           | CMND-02         | Electron keyboard shortcut, no headless test | Launch app, press Ctrl+P, verify palette opens with file search mode |
| Command palette switches to `>` mode        | CMND-02         | UI interaction                               | Type `>` prefix, verify command search mode activates                |
| Terminal splits into 3 panes                | TERM-02         | Electron UI interaction                      | Click split, verify 3 independent panes render                       |
| Terminal pane closes individually           | TERM-03         | Electron UI interaction                      | Close single pane, verify others remain                              |
| Terminal fills panel height on open         | TERM-01         | Visual layout verification                   | Open terminal tab, verify no whitespace at bottom                    |
| Terminal fills panel height on tab switch   | TERM-01         | Visual layout verification                   | Switch terminal tabs, verify fit re-triggers                         |
| Insights Mode activates from file explorer  | INSG-01         | Electron UI interaction                      | Click Insights button, verify mode activates                         |
| Insights view filters file tree             | INSG-02         | Electron UI interaction                      | Select a view in Insights, verify file tree filters                  |
| Ollama drafts commit message                | OLLA-01/OLLA-02 | Requires Ollama running locally              | Stage files, click "Draft with Ollama", verify message populates     |
| Commit message follows Conventional Commits | CMMT-01         | Content quality check                        | Verify drafted message has `type(scope): description` format         |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 30s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
