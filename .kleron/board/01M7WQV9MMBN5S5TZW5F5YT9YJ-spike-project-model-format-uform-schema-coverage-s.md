---
taskId: 01M7WQV9MMBN5S5TZW5F5YT9YJ
title: 'Spike: project model format, UForm schema coverage, SQLite read path'
status: done
priority: high
labels:
  - p0
  - spike
workstream: WS3
workstreamId: WS3-12
branch: vivi/ws3-12-spike-project-model-format-uform-schema-3
prUrl: 'https://github.com/thoughtreactordm/kleron/pull/13'
order: 23
created: '2026-11-20T15:05:23.857Z'
updated: '2026-12-06T21:13:12.197Z'
---
Spec: [[spec-widget-sdk-inspectors]] (P0, §4.1, §6 Q1–Q3). Research only, no runtime change.

Settle the facts the P2 cards build on before any code lands.

## Scope
- Draft `.kleron/model.json` (version 1) against two very different sample projects:
  - a web app with JSON data (`json-file` and `json-dir` sources plus `*.schema.json`)
  - a front-matter story vault (characters, places, events)
  Record where the format strains (ids, title field, relations between types).
- `UForm` coverage: which JSON Schema constructs render natively (string/number/boolean/enum/array/object/`$ref`/`oneOf`/formats) and which need the CodeMirror JSON fallback.
- SQLite: open read-only with the existing `better-sqlite3`, read the schema for one table, page through rows. Measure cost, and how to detect changes (polling interval, `PRAGMA data_version`).
- Record ids: what keys a record in each source (file name, a field, rowid) and how a rename is handled.
- Answer §6 Q1 (`model.json` vs schemas next to the data) and Q4 (whether Kanban cards and wiki docs should be inspector sources too).

## Out of scope
SQLite writes (§6 Q3). v1 is read-only.

## Done when
- A "Probe findings" section in the spec locks the `model.json` shape, the record-id rule per source, the `UForm` fallback list and the SQLite change-detection approach.
- The two sample projects are committed under a fixtures folder for P2 tests.
