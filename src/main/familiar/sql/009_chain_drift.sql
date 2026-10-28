-- Phase branch (WS31-42, spec-familiar-chains §4.3): the base branch's tip when
-- it moved past the episode's base mid-episode (JSON { sha, seenAt }), for landing.
ALTER TABLE chains ADD COLUMN drift TEXT;
