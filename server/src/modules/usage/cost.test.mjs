// node src/modules/usage/cost.test.mjs — costOf: what one call costs, with five-minute and one-hour cache writes.
// No database needed: the prices are given here as model_pricing returns them (mysql2 gives DECIMAL as strings).
import assert from 'node:assert/strict';
import { costOf } from './index.js';

const sonnet = { input_per_mtok: '2.0000', cache_read_per_mtok: '0.1000', cache_write_per_mtok: '2.5000', output_per_mtok: '10.0000' };
const haiku = { input_per_mtok: '0.1000', cache_read_per_mtok: '0.0100', cache_write_per_mtok: '0.1250', output_per_mtok: '0.5000' };
const usd = (usage, price = sonnet) => costOf(usage, price).toFixed(6); // as api_requests.cost_usd stores it

// No cache fields: input and output only.
assert.equal(usd({ input_tokens: 1_000_000, output_tokens: 100_000 }), '3.000000');
// The SDK sends null for what did not happen.
assert.equal(usd({ input_tokens: 1000, cache_read_input_tokens: null, cache_creation_input_tokens: null, cache_creation: null, output_tokens: 10 }), '0.002100');

// Five-minute writes only: cache_write_per_mtok (1.25x input).
assert.equal(usd({ input_tokens: 1000, cache_creation_input_tokens: 1_000_000, cache_creation: { ephemeral_5m_input_tokens: 1_000_000, ephemeral_1h_input_tokens: 0 } }), '2.502000');
// Writes with no split by duration count as five-minute, as before 11 Dec 2026.
assert.equal(usd({ cache_creation_input_tokens: 1_000_000 }), '2.500000');

// One-hour writes only: 2x input.
assert.equal(usd({ cache_creation_input_tokens: 1_000_000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 1_000_000 } }), '4.000000');

// Mixed: input 1.00 + read 0.20 + five-minute writes 1.25 + one-hour writes 4.00 + output 2.00.
assert.equal(usd({
  input_tokens: 500_000, cache_read_input_tokens: 2_000_000, output_tokens: 200_000,
  cache_creation_input_tokens: 1_500_000, cache_creation: { ephemeral_5m_input_tokens: 500_000, ephemeral_1h_input_tokens: 1_000_000 },
}), '8.450000');

// A one-hour count above the total written is held to the total.
assert.equal(usd({ cache_creation_input_tokens: 100_000, cache_creation: { ephemeral_1h_input_tokens: 1_000_000 } }), '0.400000');

// The Auto picker on Haiku 5.5: the first pick in an hour saves 10,000 tokens of rules, the next reads them back.
assert.equal(usd({ input_tokens: 40, cache_creation_input_tokens: 10_000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 10_000 }, output_tokens: 60 }, haiku), '0.002034');
assert.equal(usd({ input_tokens: 40, cache_read_input_tokens: 10_000, output_tokens: 60 }, haiku), '0.000134');

// No price (a model missing from model_pricing) or no usage: nothing is booked.
assert.equal(costOf({ input_tokens: 1000 }, null), 0);
assert.equal(costOf(null, sonnet), 0);

console.log('costOf: all checks passed');
