-- 1 while a reply is still being written. It is saved as it runs, so a crash keeps what it had,
-- and stays out of counts, previews and history until its final save clears this.
ALTER TABLE messages ADD COLUMN unfinished INTEGER NOT NULL DEFAULT 0;