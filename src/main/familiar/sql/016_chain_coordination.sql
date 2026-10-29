-- Chain coordinator turns (WS31-48, spec-familiar-chains CH7, §4.7): each turn
-- an episode had, what it was called for and what it decided (JSON
-- ChainCoordination[]). `coordinator_turns` stays the budget's count.
ALTER TABLE chains ADD COLUMN coordination TEXT;
