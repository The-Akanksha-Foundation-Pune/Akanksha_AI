-- Evaluation runs (`npm run eval --prefix server`). The test questions themselves live in
-- server/eval/cases.json, reviewed like code; these tables keep what each run found, so the Admin page can
-- show whether answers got better or worse after a change to the prompt, the rules file or the model.
CREATE TABLE IF NOT EXISTS eval_runs (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  started_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at   DATETIME NULL,
  label         VARCHAR(120) NULL COMMENT 'free text from --label, e.g. "after RAZ rule change"',
  git_commit    VARCHAR(40) NULL,
  model         VARCHAR(64) NULL COMMENT 'fixed model, or NULL when the router chose per question',
  effort        VARCHAR(16) NULL,
  cases_total   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  passed        SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  failed        SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  errored       SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  cost_usd      DECIMAL(10,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS eval_results (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  run_id        INT UNSIGNED NOT NULL,
  case_id       VARCHAR(64) NOT NULL COMMENT 'id from cases.json',
  database_name VARCHAR(64) NULL COMMENT 'database the answer used (Auto cases: the one picked)',
  question      TEXT NOT NULL,
  status        ENUM('pass','fail','error') NOT NULL,
  score         DECIMAL(5,3) NULL COMMENT 'share of checks passed',
  checks        JSON NULL COMMENT '[{name, ok, detail}]',
  expected      JSON NULL COMMENT 'reference query result',
  answer        MEDIUMTEXT NULL,
  queries       JSON NULL COMMENT 'SQL the answer ran, with errors',
  model         VARCHAR(64) NULL,
  route         VARCHAR(16) NULL,
  cost_usd      DECIMAL(10,6) NOT NULL DEFAULT 0,
  latency_ms    INT UNSIGNED NULL,
  error         TEXT NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_eval_results_run (run_id),
  KEY idx_eval_results_case (case_id, created_at),
  CONSTRAINT fk_eval_results_run FOREIGN KEY (run_id) REFERENCES eval_runs (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
