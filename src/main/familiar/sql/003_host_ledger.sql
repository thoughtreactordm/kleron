-- Host-level spend (WS31-19, spec-familiar §5.3): the brief's summary call is
-- charged to `ledger` under a host key (`host:brief`), which no mandate row
-- backs. SQLite can't drop a foreign key in place, so the table is rebuilt
-- without it, and a trigger keeps the cascade for mandate rows.
CREATE TABLE ledger_next (
  mandate_id TEXT NOT NULL,
  day TEXT NOT NULL,
  runs INTEGER NOT NULL DEFAULT 0,
  spend_usd REAL NOT NULL DEFAULT 0,
  quota_draw TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (mandate_id, day)
);

INSERT INTO ledger_next (mandate_id, day, runs, spend_usd, quota_draw)
SELECT mandate_id, day, runs, spend_usd, quota_draw FROM ledger;

DROP TABLE ledger;

ALTER TABLE ledger_next RENAME TO ledger;

CREATE TRIGGER IF NOT EXISTS ledger_mandate_deleted
AFTER DELETE ON mandates
BEGIN
  DELETE FROM ledger WHERE mandate_id = OLD.id;
END;
