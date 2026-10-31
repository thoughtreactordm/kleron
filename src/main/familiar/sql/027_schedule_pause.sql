-- Pause from the Schedules list (WS31-75, spec-familiar-p3 P5, §4.3). A paused
-- source keeps its row and registration but never fires; the slots it misses
-- are skipped like `paused` ones, so Resume picks up at the next slot. It's
-- the list's own switch, apart from a job's `enabled` or a paused access.
ALTER TABLE schedule_state ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
