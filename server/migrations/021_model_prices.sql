-- Prices for the models a call can be answered by (11 Dec 2026), checked against the claude-api skill that day.
-- Prices are USD per million tokens. Numbered 021 because main took 020 (020_person_data_access.sql) first.
--
-- Sonnet 5.5 cache reads cost $0.10 (0.05x its $2 input price), but the seed row in 001_init.sql says $0.20. So the
-- part of every Sonnet round read back from the cache was booked at twice its cost: in people's credit, on the
-- Admin cost pages and against the nightly review's review.max_usd.
--
-- The models the server-side fallback answers with had no row at all, so a round they answered was booked at $0
-- (chat.js and the other callers send fallbacks: 'default', and the round is recorded under the model that
-- answered). Sonnet 5.5 falls back to Sonnet 5 (claude-sonnet-5: $2 input, $10 output); Opus 5.5, if an admin
-- picks it, to Opus 5 and Opus 4.8 (claude-opus-5, claude-opus-4-8: $5 input, $25 output). For all three, cache
-- reads are 0.1x input and five-minute cache writes 1.25x input.
--
-- All rows are dated 10 Dec 2026. The usage module's priceFor takes the newest row dated today or earlier, so calls
-- costed after this is applied use them (within five minutes, the life of its price cache). Costs already booked in
-- api_requests stay as they are. cache_write_per_mtok is the five-minute rate; costOf prices one-hour cache writes
-- at 2x input itself. Additive only, so a rollback to the previous commit still works.

INSERT IGNORE INTO model_pricing (model, input_per_mtok, cache_read_per_mtok, cache_write_per_mtok, output_per_mtok, effective_from) VALUES
  ('claude-sonnet-5-5', 2.00, 0.10, 2.50, 10.00, '2026-12-10'),
  ('claude-sonnet-5',   2.00, 0.20, 2.50, 10.00, '2026-12-10'),
  ('claude-opus-5',     5.00, 0.50, 6.25, 25.00, '2026-12-10'),
  ('claude-opus-4-8',   5.00, 0.50, 6.25, 25.00, '2026-12-10');
