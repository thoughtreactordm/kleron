-- Request threads (WS31-54, spec-familiar-sidekick SK2–SK4, §4.1, §5). A
-- `request` card is one owner ask and its replies; `request` holds its JSON
-- RequestCardFields. Every supervisor turn of a request, and every run one of
-- them started, carries the card's id in `runs.request_id`.
ALTER TABLE familiar_cards ADD COLUMN request TEXT;
ALTER TABLE runs ADD COLUMN request_id TEXT;
CREATE INDEX IF NOT EXISTS idx_runs_request ON runs (request_id, created_at);

-- Each steer card a Tell turn wrote becomes a single-turn request under its
-- run's directive, filed by default; its card id stays as it was.
UPDATE familiar_cards
SET kind = 'request',
    request = json_object(
      'source', 'tell',
      'filing', json_object(
        'by', 'default',
        'directiveId', COALESCE((SELECT directive_id FROM runs WHERE runs.id = familiar_cards.run_id), '')
      ),
      'pins', json('[]')
    )
WHERE kind = 'steer';

UPDATE runs
SET request_id = (
  SELECT c.id FROM familiar_cards c WHERE c.kind = 'request' AND c.run_id = runs.id
)
WHERE request_id IS NULL
  AND EXISTS (SELECT 1 FROM familiar_cards c WHERE c.kind = 'request' AND c.run_id = runs.id);
