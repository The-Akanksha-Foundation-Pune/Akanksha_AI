-- My Files: one row per file Prism built for a person (Word, slides, and the other
-- formats the history page can list). The bytes live on disk under server/data/files,
-- named by storage_key. That key is never sent to the browser.
--
-- The same answer downloaded again as the same format updates this row instead of
-- adding another. A renamed display name is left as the person set it.
-- Times are UTC.

CREATE TABLE IF NOT EXISTS user_files (
  id                  CHAR(36)      NOT NULL,
  user_id             INT UNSIGNED  NOT NULL,
  conversation_id     CHAR(36)      NULL,
  message_id          CHAR(36)      NOT NULL,
  display_name        VARCHAR(255)  NOT NULL,
  format              VARCHAR(8)    NOT NULL,
  variant             VARCHAR(32)   NOT NULL DEFAULT '',
  mime                VARCHAR(160)  NOT NULL,
  size_bytes          INT UNSIGNED  NOT NULL,
  storage_key         CHAR(36)      NOT NULL,
  content_hash        CHAR(64)      NOT NULL,
  created_at          DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_downloaded_at  DATETIME      NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_files_source (user_id, message_id, format, variant),
  KEY ix_user_files_user_created (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
