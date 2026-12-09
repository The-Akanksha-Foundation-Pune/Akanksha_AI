-- The launch film shown after sign-in. intro_watched_at is empty until the person has watched it to the end
-- once (until then it covers the whole window with no close button); intro_hidden is set when they tick
-- "Don't show me next time" on a later showing.
ALTER TABLE users
  ADD COLUMN intro_watched_at DATETIME NULL,
  ADD COLUMN intro_hidden TINYINT(1) NOT NULL DEFAULT 0;
