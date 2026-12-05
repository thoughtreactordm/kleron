-- WS50-5: external tracker ticket snapshots (spec-kanban-v2 §5.1, V17).
-- One row per bound workstream, keyed by workstream_tag, holding the latest
-- fetched NormalizedTicket (current_json) alongside the last-reviewed baseline
-- (baseline_json) so drift diffs run locally without bloating workstreams.json.

CREATE TABLE ticket_snapshots (
  workstream_tag TEXT PRIMARY KEY,
  provider       TEXT NOT NULL,
  ticket_key     TEXT NOT NULL,
  url            TEXT NOT NULL,
  current_json   TEXT NOT NULL,
  baseline_json  TEXT NOT NULL,
  fetched_at     INTEGER NOT NULL,
  reviewed_at    INTEGER NOT NULL
);
