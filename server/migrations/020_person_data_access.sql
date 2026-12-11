-- Which databases and tables one person may ask about, chosen when they are given access (Admin > People).
-- NULL = everything their role may see, which is what everyone had before this file. Otherwise a JSON object:
-- { "<database>": "*" } for all tables of a database, { "<database>": ["table", ...] } for some of them.
-- A database that is not named is closed to the person. Admins are never limited by it.
-- Numbered 020 because 015 to 019 belong to work on other branches.
ALTER TABLE users ADD COLUMN data_access JSON NULL;
