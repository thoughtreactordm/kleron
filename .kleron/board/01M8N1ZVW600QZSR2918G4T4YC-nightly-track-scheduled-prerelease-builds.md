---
taskId: 01M8N1ZVW600QZSR2918G4T4YC
title: 'Nightly track: scheduled prerelease builds'
status: todo
priority: medium
labels:
  - ci
  - release
  - infra
workstream: WS16
workstreamId: WS16-29
dependsOn:
  - 01KYTG0BGRZRHE95D6HFBJ4CZY
effort: medium
order: 127
created: '2026-11-30T01:44:25.733Z'
updated: '2026-11-30T01:44:25.733Z'
---
**Spec:** [[spec-release-tracks]] (R4, R5, R8, §3.1). Builds on WS16-2's `release.yml` and its packaging workflow.

**Goal:** once a day, if the nightly branch has moved, publish a prerelease on the Nightly track.

### Scope
- **Triggers.** Add `schedule` (daily, 07:00 UTC) and `workflow_dispatch` to `release.yml`.
- **Branch.** Build the **active integration branch**, named in the repo variable `NIGHTLY_BRANCH` (set to `ws43/integration` on 2026-11-29). Never `main`, which is the latest stable build. If the variable is unset or the branch doesn't exist, skip with a `::warning::`, don't fail (R4).
- **Skip if unchanged.** Compare the branch head to the target commit of the newest `-nightly` release and stop when they match.
- **Version stamp.** Stamp `x.y.z-nightly.YYYYMMDD.RUN` from the branch's base version with `npm version --no-git-tag-version` inside the job, and never commit it. Tag the release `v<that>`; `electron-updater` needs a semver tag on each release.
- **Publishing.** Use the same draft → upload → publish flow and artifact set, with `--prerelease --latest=false`. Notes are the commit list since the previous nightly.
- **Prune.** Keep the newest **7** nightlies, deleting each older release *and* its tag (`gh release delete --cleanup-tag`).
- **No overlap.** Set `concurrency` so a slow nightly never races the next one or a beta/stable run.

### Verify
- Dispatching with no new commits skips; so does an unset or missing `NIGHTLY_BRANCH`, with a warning.
- Dispatching after a new commit publishes a prerelease with every R9 file, not marked *Latest*.
- The eighth nightly prunes the oldest, release and tag both.
- `npm run lint && npm run typecheck`.

Branch `ws16/nightly-track`. Push → in-review.
