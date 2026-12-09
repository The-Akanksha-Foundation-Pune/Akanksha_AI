-- Group chats in the Chat panel (server/src/modules/people/groupChat.js; user request, 9 Dec 2026).
-- The groups themselves are user_groups and user_group_members from migration 016.
--
-- group_messages  one row per message written in a group. Everyone in the group reads it.
-- group_reads     how far each person has read in each group (the id of the newest message they have seen),
--                 which is what the unread count is worked out from. One row per person per group, written
--                 when they open the group's chat.
--
-- Times are UTC. Names and pictures come from the users table, so nothing about a person is copied here.

CREATE TABLE IF NOT EXISTS group_messages (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  group_id   BIGINT UNSIGNED NOT NULL,
  sender_id  INT UNSIGNED    NOT NULL,
  body       TEXT            NOT NULL,
  sent_at    DATETIME(3)     NOT NULL,
  PRIMARY KEY (id),
  KEY ix_group_messages_group (group_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS group_reads (
  group_id      BIGINT UNSIGNED NOT NULL,
  user_id       INT UNSIGNED    NOT NULL,
  last_read_id  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  read_at       DATETIME(3)     NOT NULL,
  PRIMARY KEY (group_id, user_id),
  KEY ix_group_reads_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
