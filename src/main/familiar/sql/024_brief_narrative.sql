-- The brief as prose (WS31-70, spec-familiar §5.10, amended 2026-10-30). The
-- narrative sits beside the markdown, which now holds only the Details. A
-- brief from before keeps an empty narrative and its markdown is the whole page.

ALTER TABLE briefs ADD COLUMN narrative TEXT NOT NULL DEFAULT '';
