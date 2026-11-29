-- Six features asked for on 29 Nov 2026: the coverage strip, "prove it", the team board, the fact of the
-- day, the city map and the chart reveal. Three tables, all new, nothing existing is changed.
--
-- message_extras  what belongs to an answer besides its text: the coverage strip, and (when charts are on)
--                 the chart and map data. One row per answer that has any. Until now these lived only in
--                 the browser while the answer streamed, so a reopened chat lost them.
-- board_pins      answers people have pinned to the team board. The question and answer are copied, so the
--                 pin stays when the chat is deleted. tables_used decides who may see it (access rules).
-- daily_facts     one row per fact found by the nightly job (server/src/modules/daily), per day and probe.
--
-- Times are UTC.

CREATE TABLE IF NOT EXISTS message_extras (
  message_id  CHAR(36) NOT NULL,
  extras      JSON     NOT NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (message_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS board_pins (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id            INT UNSIGNED NOT NULL,
  source_message_id  CHAR(36)     NULL,
  database_name      VARCHAR(64)  NOT NULL,
  tables_used        JSON         NULL,
  question           TEXT         NOT NULL,
  answer             MEDIUMTEXT   NOT NULL,
  extras             JSON         NULL,
  note               VARCHAR(255) NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_at         DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_board_pins_message (source_message_id),
  KEY ix_board_pins_live (removed_at, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS daily_facts (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  fact_date      DATE         NOT NULL,
  probe          VARCHAR(64)  NOT NULL,
  database_name  VARCHAR(64)  NOT NULL,
  tables_used    JSON         NULL,
  headline       VARCHAR(300) NOT NULL,
  question       VARCHAR(500) NOT NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_daily_facts (fact_date, probe)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
