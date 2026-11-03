-- Familiar's look (WS31-50, spec-familiar-avatar §9): JSON FamiliarAvatar
-- { species, color, eye, tone }. Null is the default look.
ALTER TABLE familiar ADD COLUMN avatar TEXT;
