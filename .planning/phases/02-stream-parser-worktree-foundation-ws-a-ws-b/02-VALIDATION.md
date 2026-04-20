---
phase: 2
slug: stream-parser-worktree-foundation-ws-a-ws-b
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-03-20
---

# Phase 2 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property               | Value                                              |
| ---------------------- | -------------------------------------------------- |
| **Framework**          | None installed — Wave 0 installs vitest if desired |
| **Config file**        | None — Wave 0 installs                             |
| **Quick run command**  | `npm run typecheck`                                |
| **Full suite command** | `npm run typecheck && npm run lint`                |
| **Estimated runtime**  | ~15 seconds                                        |

---

## Sampling Rate

- **After every task commit:** Run `npm run typecheck`
- **After every plan wave:** Run `npm run typecheck && npm run lint && npm run build`
- **Before `/gsd:verify-work`:** Full suite must be green
- **Max feedback latency:** 15 seconds

---

## Per-Task Verification Map

| Task ID  | Plan | Wave | Requirement | Test Type    | Automated Command   | File Exists | Status     |
| -------- | ---- | ---- | ----------- | ------------ | ------------------- | ----------- | ---------- |
| 02-01-01 | 01   | 1    | TMLN-01     | type-check   | `npm run typecheck` | N/A         | ⬜ pending |
| 02-01-02 | 01   | 1    | TMLN-02     | manual smoke | —                   | N/A         | ⬜ pending |
| 02-01-03 | 01   | 1    | TMLN-03     | manual smoke | —                   | N/A         | ⬜ pending |
| 02-02-01 | 02   | 1    | TMLN-04     | manual smoke | —                   | N/A         | ⬜ pending |
| 02-03-01 | 03   | 2    | WTREE-01    | manual smoke | —                   | N/A         | ⬜ pending |
| 02-03-02 | 03   | 2    | WTREE-02    | manual smoke | —                   | N/A         | ⬜ pending |
| 02-04-01 | 04   | 2    | WTREE-03    | manual smoke | —                   | N/A         | ⬜ pending |
| 02-04-02 | 04   | 2    | WTREE-04    | manual smoke | —                   | N/A         | ⬜ pending |

_Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky_

---

## Wave 0 Requirements

- [ ] No unit test framework installed — if unit tests for `processStreamEvent` are desired, install vitest: `npm install -D vitest`
- [ ] No test fixtures for Claude stream-json output — would need to be created from real agent output

_Existing infrastructure (typecheck + lint + build) covers type-safety validation for all phase requirements._

---

## Manual-Only Verifications

| Behavior                                                 | Requirement | Why Manual                                      | Test Instructions                                                                    |
| -------------------------------------------------------- | ----------- | ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| Timeline displays all event types without runtime errors | TMLN-02     | Vue component rendering; needs app launch       | Launch app, run agent, verify thinking/file-edit/shell-cmd events render in timeline |
| Icon/color correct per event type                        | TMLN-03     | Visual verification                             | Launch app, run agent, verify distinct icons/colors per event type                   |
| History survives app restart                             | TMLN-04     | Requires actual electron-store read/write cycle | Run agent, close app, reopen, verify timeline shows previous run                     |
| Worktree created on kickoff                              | WTREE-01    | Requires git repo + PTY spawn                   | Run agent, verify `git worktree list` shows new entry                                |
| Active Worktrees section renders                         | WTREE-02    | Requires running worktree                       | Run agent, verify Active Worktrees section in Timeline panel                         |
| Review and Merge actions work                            | WTREE-03    | Requires completed agent run                    | Complete agent run, click Review, verify diff, click Merge                           |
| Worktree cleaned up after merge/discard                  | WTREE-04    | Requires completed agent run                    | After merge/discard, verify `git worktree list` no longer shows entry                |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 15s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
