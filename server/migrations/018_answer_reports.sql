-- Capturing wrong answers (user request, 9 Dec 2026, from the accuracy review).
--
-- feedback.reason: what a person said was wrong when they gave a thumbs down (a fixed list, chosen in the
-- dialog under the answer), next to their own words in feedback.comment.
--
-- answer_reports: one row per answer someone said was wrong, from a thumbs down (source 'feedback') or from a
-- super admin in Admin > Questions (source 'admin'). A super admin reviews it: writes what the right answer
-- is and, ideally, a reference SELECT that works the right answer out from the data at run time, then adds it
-- to the eval set (status 'in_eval'). `npm run eval` asks those questions as well as eval/cases.json.
-- Additive only, so a rollback to the previous commit still works.

ALTER TABLE feedback
  ADD COLUMN reason VARCHAR(32) NULL COMMENT 'wrong_number | wrong_data | misunderstood | incomplete | other' AFTER rating;

CREATE TABLE IF NOT EXISTS answer_reports (
  id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  message_id      CHAR(36) NOT NULL COMMENT 'the answer reported (messages.id)',
  conversation_id CHAR(36) NULL,
  asked_by        INT UNSIGNED NULL COMMENT 'who asked the question',
  reported_by     INT UNSIGNED NULL COMMENT 'who said it was wrong',
  source          ENUM('feedback','admin') NOT NULL,
  database_name   VARCHAR(64) NULL,
  question        TEXT NULL,
  answer          MEDIUMTEXT NULL COMMENT 'the answer as it was when reported',
  reason          VARCHAR(32) NULL,
  comment         TEXT NULL COMMENT 'what the reporter said was wrong',
  status          ENUM('open','in_eval','dismissed') NOT NULL DEFAULT 'open',
  correct_answer  TEXT NULL COMMENT 'the right answer in words, written by the reviewer',
  reference_sql   TEXT NULL COMMENT 'one SELECT that works the right answer out at run time',
  expect          JSON NULL COMMENT 'eval checks: {label_column, columns, pair, tolerance}',
  case_extra      JSON NULL COMMENT 'other eval case fields: uses_tables, avoids_tables, includes, excludes',
  reviewed_by     INT UNSIGNED NULL,
  reviewed_at     DATETIME NULL,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_answer_reports_message (message_id),
  KEY idx_answer_reports_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
