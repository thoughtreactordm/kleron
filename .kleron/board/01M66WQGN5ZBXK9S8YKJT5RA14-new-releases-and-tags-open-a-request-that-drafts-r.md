---
taskId: 01M66WQGN5ZBXK9S8YKJT5RA14
title: New releases and tags open a request that drafts release notes as an artifact
status: in-review
priority: low
labels:
  - familiar
  - p3
workstream: WS31
workstreamId: WS31-79
dependsOn:
  - 01M66WPYQBWHT04VZ3YDZX5VF6
effort: medium
order: 43
created: '2026-10-30T17:11:43.522Z'
updated: '2026-10-31T02:17:08.445Z'
---
Spec: [[spec-familiar-p3]] §4.4 (`release`).

## Change
- The `release` source detects new tags (`git fetch --tags` in the project, compared with its cursor) and new GitHub releases (`gh release list`, when the repo is on GitHub).
- Each opens a request (`kind: 'tag-created' | 'release-published'`, key the tag) whose ask is: draft release notes from the commits since the previous tag, grouped by Conventional Commit type, as a markdown artifact (`kleron_create_artifact`), attached to the request.
- Commit messages are repo data, fenced untrusted. Publishing the notes to GitHub is `comment`/`send`-class outward work and needs a grant; the default is the artifact only.

## Acceptance
- Tagging `v0.27.0` yields one request with a release-notes artifact attached.
- Lint, typecheck and tests pass.
