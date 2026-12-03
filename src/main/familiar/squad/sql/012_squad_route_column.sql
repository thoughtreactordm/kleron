-- Trigger columns (spec-spec-to-ship K18): the column a card was routed from,
-- `agent-todo` or `agent-planning`. NULL is Agent To Do, as every older route was.
ALTER TABLE squad_routes ADD COLUMN column_id TEXT;
