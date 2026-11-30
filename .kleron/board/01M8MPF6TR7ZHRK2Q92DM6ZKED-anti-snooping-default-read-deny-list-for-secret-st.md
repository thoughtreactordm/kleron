---
taskId: 01M8MPF6TR7ZHRK2Q92DM6ZKED
title: 'Anti-snooping: default read-deny list for secret stores (S8)'
status: backlog
priority: medium
labels:
  - sandboxing
  - security
workstream: WS44
workstreamId: WS44-4
dependsOn:
  - 01M8MPEHVCB6PB858B76CVDYAP
order: 59
created: '2026-11-29T22:23:05.558Z'
updated: '2026-11-29T22:23:05.558Z'
---
Spec: [[spec-agent-sandboxing]] S8 (SBX-4b). No brand blocks reading `~/.ssh` by default (§8 A2–A4).

- One shared default list in `src/shared/`, per platform: `~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.config/gcloud`, `~/.azure`, `~/.kube`, `~/.docker/config.json`, `~/.npmrc`, `~/.pypirc`, `~/.netrc`, `~/.git-credentials`, keyrings (`~/.local/share/keyrings`, `~/Library/Keychains`), browser profiles, and the agent CLIs' own credential files (`~/.claude/.credentials.json`, `~/.codex/auth.json`, `~/.config/cursor`). Exclude whatever the sandboxed agent itself needs to run.
- Claude: `sandbox.filesystem.denyRead` from the list, in the same inline `--settings`.
- Codex: probe for a read-deny equivalent (codex-cli ≥ 0.168). If there is none, say so in the per-brand line ("writes and network confined; reads not").
- Settings: let the user add paths, and show the list in the Agents tab.
- Copy for the site and privacy page: "Kleron uses your OS secret managers and also blocks sandboxed agents from reading secret stores."

Done when: a sandboxed Claude run can't `cat ~/.ssh/config`, Codex's status is recorded and shown, and the list is user-extendable.
