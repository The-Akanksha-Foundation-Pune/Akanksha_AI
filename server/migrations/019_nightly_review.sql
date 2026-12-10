-- Nightly answer review (user request, 10 Dec 2026: "every day take all the questions asked and the answers
-- generated, verify the answers and optimize the accuracy"). The user chose free checks plus a model review of
-- each answer against its own query results, and a queue plus suggested rule changes that a super admin approves
-- (nothing changes Prism by itself).
--
-- review_runs:      one row per day reviewed (Indian date), with what it cost.
-- answer_reviews:   one row per answer reviewed: the verdict, what the free checks and the model found.
-- rule_suggestions: rule changes the review proposes from the day's mistakes. Only 'approved' ones are read into
--                   Prism's prompt (after server/prompts/RULES.md); 'retired' takes one out again.
-- answer_reports gains the source 'nightly': answers the review thinks are wrong go into the same review queue as
-- a thumbs down (Admin > Accuracy > Reported answers).
-- Additive only, so a rollback to the previous commit still works.

ALTER TABLE answer_reports
  MODIFY COLUMN source ENUM('feedback','admin','nightly') NOT NULL;

CREATE TABLE IF NOT EXISTS review_runs (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  review_date      DATE NOT NULL COMMENT 'the Indian date whose answers were reviewed',
  status           ENUM('running','done','failed') NOT NULL DEFAULT 'running',
  started_by       INT UNSIGNED NULL COMMENT 'NULL = the nightly job',
  answers_total    INT UNSIGNED NOT NULL DEFAULT 0,
  answers_checked  INT UNSIGNED NOT NULL DEFAULT 0,
  flagged          INT UNSIGNED NOT NULL DEFAULT 0,
  suggestions      INT UNSIGNED NOT NULL DEFAULT 0,
  cost_usd         DECIMAL(10,6) NOT NULL DEFAULT 0,
  model            VARCHAR(64) NULL,
  note             TEXT NULL COMMENT 'why it stopped early or failed',
  started_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at      DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_review_runs_date (review_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS answer_reviews (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  run_id       INT UNSIGNED NOT NULL,
  message_id   CHAR(36) NOT NULL COMMENT 'the answer reviewed (messages.id)',
  verdict      ENUM('ok','doubtful','wrong','skipped') NOT NULL,
  confidence   ENUM('low','medium','high') NULL,
  summary      TEXT NULL COMMENT 'one or two sentences: what is wrong, or why it is fine',
  checks       JSON NULL COMMENT 'what the free checks found',
  issues       JSON NULL COMMENT 'what the model review found: [{kind, detail}]',
  right_answer TEXT NULL COMMENT 'the figure or wording the review thinks is right, when it can tell',
  cost_usd     DECIMAL(10,6) NOT NULL DEFAULT 0,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_answer_reviews_message (message_id),
  KEY idx_answer_reviews_run (run_id, verdict)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rule_suggestions (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  run_id       INT UNSIGNED NULL,
  title        VARCHAR(200) NOT NULL,
  rule_text    TEXT NOT NULL COMMENT 'the rule as Prism will read it (Markdown)',
  why          TEXT NULL COMMENT 'which mistakes it would have prevented',
  message_ids  JSON NULL COMMENT 'the answers that led to it',
  status       ENUM('open','approved','dismissed','retired') NOT NULL DEFAULT 'open',
  decided_by   INT UNSIGNED NULL,
  decided_at   DATETIME NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_rule_suggestions_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
