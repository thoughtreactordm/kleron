-- Routing memory (spec-familiar-squad U29): the card's labels and workstream
-- when it was routed, next to its title, so your answers can be shown to Jev as
-- few-shot examples after the card has changed or left the board.
ALTER TABLE squad_routes ADD COLUMN labels TEXT;   -- JSON: string[]
ALTER TABLE squad_routes ADD COLUMN workstream TEXT;
CREATE INDEX squad_routes_by ON squad_routes (by, updated_at);
