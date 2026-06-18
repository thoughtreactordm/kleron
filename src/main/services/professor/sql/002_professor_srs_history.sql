-- Professor review history (WS5-2 / Professor P2).
-- One row is written for each completed lesson review. Current SRS state lives
-- on `lessons`; this table preserves the user feedback stream that produced it.

CREATE TABLE lesson_reviews (
  id        TEXT    PRIMARY KEY,     -- ULID
  lessonId  TEXT    NOT NULL,
  quality   INTEGER NOT NULL CHECK (quality >= 0 AND quality <= 5),
  timeTaken INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  FOREIGN KEY (lessonId) REFERENCES lessons(id) ON DELETE CASCADE
);

CREATE INDEX idx_lesson_reviews_lesson ON lesson_reviews(lessonId);
CREATE INDEX idx_lesson_reviews_created ON lesson_reviews(createdAt);
