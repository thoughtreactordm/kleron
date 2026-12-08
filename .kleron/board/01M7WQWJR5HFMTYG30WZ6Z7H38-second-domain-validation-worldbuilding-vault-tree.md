---
taskId: 01M7WQWJR5HFMTYG30WZ6Z7H38
title: 'Second-domain validation: worldbuilding vault, tree and timeline views'
status: done
priority: low
labels:
  - p5
workstream: WS3
workstreamId: WS3-19
dependsOn:
  - 01M7WQW1YR30HY8MMEM5PWHXFV
branch: vivi/ws3-19-second-domain-validation-worldbuilding-2
prUrl: 'https://github.com/thoughtreactordm/kleron/pull/20'
order: 28
created: '2026-11-20T15:06:05.955Z'
updated: '2026-12-07T00:03:57.246Z'
---
Spec: [[spec-widget-sdk-inspectors]] (P5, W11). Direction: [[direction-positioning-and-design]] §4.3.

Prove the model generalizes past web apps on a domain with no runtime and its schema in front-matter.

## Scope
- Use the P0 story-vault fixture (characters, places, events) as a real working project for a session.
- Inspector `tree` view (`UTree`) for types with a parent field, and a `timeline` view for types with a date or order field.
- Note every place the model or inspector needed a web-specific assumption, and fix it or record it in the spec.
- Tier review: move `panels.enabled.inspector` to `nimble` if the model holds up; update the `spec-experience-modes` tier table either way.

## Done when
- The vault is usable end to end (browse, edit, select into chat, agent edits via `kleron_model_*`) in the dev instance.
- The spec has a "Second domain findings" section and an updated tier decision.
