-- No run window on ownerships (WS31-68, spec-familiar-chains amendments
-- 2026-10-30). Chains run whenever they're eligible, held only by caps, quota,
-- the access's quiet periods and pauses, so an ownership that ran in or outside
-- working hours now runs at any time.

ALTER TABLE ownerships DROP COLUMN run_window;
