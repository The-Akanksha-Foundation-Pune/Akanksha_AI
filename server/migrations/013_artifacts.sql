-- Artifacts (user request, 9 Dec 2026): every web page made from an answer ("Open as page" / "Download page") is
-- kept here, listed on the sidebar's Artifacts page, and can be shared by link or removed. One new table, nothing
-- existing is changed. The HTML is built by the server (server/src/modules/export/page.js), never taken from the
-- browser. A shared link (token) opens only for people signed in to Prism. Times are UTC.

CREATE TABLE IF NOT EXISTS artifacts (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  token              CHAR(32)     NOT NULL,
  user_id            INT UNSIGNED NOT NULL,
  conversation_id    CHAR(36)     NULL,
  source_message_id  CHAR(36)     NULL,
  content_key        CHAR(40)     NOT NULL,
  title              VARCHAR(200) NOT NULL,
  question           TEXT         NULL,
  database_name      VARCHAR(64)  NULL,
  theme              VARCHAR(16)  NOT NULL,
  layout             VARCHAR(16)  NOT NULL,
  planned            TINYINT(1)   NOT NULL DEFAULT 0,
  html               MEDIUMTEXT   NOT NULL,
  shared_at          DATETIME     NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_at         DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_artifacts_token (token),
  KEY idx_artifacts_user (user_id, removed_at, id),
  KEY idx_artifacts_content (user_id, content_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
