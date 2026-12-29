-- Where the agent's own session can be cut so that it ends with this reply (JSON). Null for
-- replies of brands that can't be rewound, and for ones saved before this column.
ALTER TABLE messages ADD COLUMN rewind_point TEXT;
