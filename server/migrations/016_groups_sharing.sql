-- Groups, and sharing an answer or a whole chat with a group or with everyone (user request, 9 Dec 2026).
-- Until now an answer could only be pinned for everyone (board_pins) and a chat could not be shared at all.
--
-- user_groups         a named set of colleagues; anyone can make one. removed_at hides it.
-- user_group_members  who is in a group. The creator is a member too.
-- board_pins          gains an audience: 'all' (as before) or 'group' with group_id.
-- shared_chats        a whole conversation shared read-only with everyone or one group. The chat is not
--                     copied: the viewer reads the live messages, each answer checked against their own
--                     access rules when it is opened.
--
-- "groups" is a reserved word in MySQL 8, hence user_groups. Times are UTC.

CREATE TABLE IF NOT EXISTS user_groups (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(80)  NOT NULL,
  created_by  INT UNSIGNED NOT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_at  DATETIME     NULL,
  PRIMARY KEY (id),
  KEY ix_user_groups_live (removed_at, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS user_group_members (
  group_id  BIGINT UNSIGNED NOT NULL,
  user_id   INT UNSIGNED    NOT NULL,
  added_by  INT UNSIGNED    NOT NULL,
  added_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (group_id, user_id),
  KEY ix_group_members_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE board_pins
  ADD COLUMN audience ENUM('all','group') NOT NULL DEFAULT 'all' AFTER note,
  ADD COLUMN group_id BIGINT UNSIGNED NULL AFTER audience,
  ADD KEY ix_board_pins_group (group_id);

CREATE TABLE IF NOT EXISTS shared_chats (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  conversation_id  CHAR(36)        NOT NULL,
  owner_id         INT UNSIGNED    NOT NULL,
  audience         ENUM('all','group') NOT NULL DEFAULT 'all',
  group_id         BIGINT UNSIGNED NULL,
  shared_at        DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_at       DATETIME        NULL,
  PRIMARY KEY (id),
  KEY ix_shared_chats_conv (conversation_id, removed_at),
  KEY ix_shared_chats_live (removed_at, shared_at),
  KEY ix_shared_chats_group (group_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
