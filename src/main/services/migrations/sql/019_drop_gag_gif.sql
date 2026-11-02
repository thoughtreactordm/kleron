-- Gag GIF feature removed. Drop the per-message JSON blob column that held the
-- chosen GIPHY result. Nothing reads or writes it any more.

ALTER TABLE messages DROP COLUMN gagGif;
