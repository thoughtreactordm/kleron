-- WS48-5: the chat list sorts by (pinned DESC, updatedAt DESC) on every load,
-- which was a full scan plus a temp-tree sort.
CREATE INDEX idx_conversations_pinned_updated ON conversations(pinned DESC, updatedAt DESC);

-- A subagent run's status was only inside its JSON, so countSubagentRuns ran
-- json_valid + json_extract over every row. It is a column now, written with
-- the row. NULL marks a row whose JSON is corrupt (those stay uncounted); a
-- valid snapshot with no status reads ''.
ALTER TABLE subagent_runs ADD COLUMN status TEXT;
UPDATE subagent_runs
   SET status = COALESCE(json_extract(data, '$.task.status'), '')
 WHERE json_valid(data);
CREATE INDEX idx_subagent_runs_status ON subagent_runs(conversationId, status);
