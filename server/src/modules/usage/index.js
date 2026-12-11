// Usage module: records every Claude API call in api_requests with its cost.
import { appPool, appWrite } from '../../appDb.js';

let pricingCache = { at: 0, rows: [] };

export async function priceFor(model) {
  if (Date.now() - pricingCache.at > 5 * 60_000) {
    try {
      const [rows] = await appPool().query('SELECT model, input_per_mtok, cache_read_per_mtok, cache_write_per_mtok, output_per_mtok FROM model_pricing WHERE effective_from <= CURDATE() ORDER BY effective_from DESC');
      pricingCache = { at: Date.now(), rows };
    } catch { pricingCache.at = Date.now(); }
  }
  return pricingCache.rows.find((r) => r.model === model) || null;
}

// What one call cost, from its usage and the model's prices (model_pricing). Cache writes are priced by how long
// they are saved for (11 Dec 2026): five minutes at cache_write_per_mtok (1.25x input), one hour at 2x input.
// Before, every write was priced at the five-minute rate, so the one-hour save of chat's schema block (and the tools,
// base prompt and rules in front of it) was booked at 62.5% of what Anthropic charges. The API gives the one-hour
// part in usage.cache_creation; without that field every write counts as five-minute, as before.
export function costOf(usage, price) {
  if (!price || !usage) return 0;
  const per = (n, p) => (Number(n) || 0) * Number(p) / 1_000_000;
  const writes = Number(usage.cache_creation_input_tokens) || 0;
  const hour = Math.min(writes, Number(usage.cache_creation?.ephemeral_1h_input_tokens) || 0);
  return per(usage.input_tokens, price.input_per_mtok)
    + per(usage.cache_read_input_tokens, price.cache_read_per_mtok)
    + per(writes - hour, price.cache_write_per_mtok)
    + per(hour, 2 * Number(price.input_per_mtok))
    + per(usage.output_tokens, price.output_per_mtok);
}

export default {
  name: 'usage',
  order: 100,
  hooks: {
    // info: { rounds: [{ response, latencyMs, error? }], totalLatencyMs }
    async afterResponse(ctx, info) {
      let total = 0;
      for (const [i, r] of (info.rounds || []).entries()) {
        const u = r.response?.usage || {};
        const model = r.response?.model || ctx.model;
        const cost = costOf(u, await priceFor(model));
        total += cost;
        if (ctx.eval) continue; // eval runs (`npm run eval`) keep their cost in the eval report, not in people's usage
        appWrite(
          `INSERT INTO api_requests (message_id, conversation_id, user_id, database_name, model, effort, round_no, stop_reason,
             input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, thinking_tokens, cost_usd, latency_ms, error)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [ctx.messageId, ctx.conversationId, ctx.userId, ctx.database, model, ctx.effort, i + 1, r.response?.stop_reason || null,
           u.input_tokens || 0, u.cache_read_input_tokens || 0, u.cache_creation_input_tokens || 0, u.output_tokens || 0,
           u.output_tokens_details?.thinking_tokens || 0, cost.toFixed(6), r.latencyMs ?? null, r.error || null],
        );
      }
      info.costUsd = total;
    },
  },
};
