// Core chat loop. Everything Claude can do comes from the module registry; this file only streams.
import { checkNumbers } from '../numberCheck.js';
import { Router } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { loadSchema, clearSchemaCache } from '../schema.js';
import { listDatabases, assertDatabase, refreshPool, defaultDatabase } from '../db.js';
import { getSetting, getNumberSetting, appWrite } from '../appDb.js';
import { buildSystem, buildTools, describeTool, executeTool, runHook, runGate } from '../registry.js';
import { filterDatabases, allowedTableSet, canUseDatabase, hiddenColumns } from '../access.js';
import { rulesText, rulesChangedAt } from '../rules.js';
import { dbLabel } from '../dbLabels.js';
import { clarifyText, CLARIFY_PREFIX } from '../modules/clarify/index.js';
import { ownConversation, setConversationDatabase, addMessage, finishMessage, touchConversation, buildHistory, maybeCompact, findRecentAnswer } from '../modules/chats/index.js';

const router = Router();

// A new chat is named after its first question, cut at a whole word (before 9 Dec 2026: at 80 characters, mid-word).
const chatTitle = (q) => { const t = String(q || '').replace(/\s+/g, ' ').trim(); if (t.length <= 80) return t; const cut = t.slice(0, 79); const sp = cut.lastIndexOf(' '); return `${cut.slice(0, sp > 40 ? sp : 79).replace(/[\s,;:.-]+$/, '')}…` };
const client = new Anthropic();

const currentModel = async () => process.env.CLAUDE_MODEL || (await getSetting('default_model', 'claude-opus-5-5'));
// The first system block. It never changes between requests, so it stays in front of the cached schema block.
// The scope rule was added on 24 Nov 2026 at the user's request: staff are not technical, and a question
// that has nothing to do with the data should get a plain "that is outside what I cover", not an attempt.
const BASE_PROMPT = [
  'You are Prism, a data assistant for the Akanksha Foundation team.',
  '',
  'What you cover: questions about the Akanksha Foundation\'s own records in the databases you are given (students, attendance, assessments, reading levels, IT visits and tickets, finance, alumni, timetables and the like). The people asking are staff, most of them not technical. Answer in plain language. Do not mention tables, columns, SQL or database names unless the person asks how you worked something out.',
  '',
  'When a question is outside what you cover:',
  '- If it is not about Akanksha\'s records at all (general knowledge, news, writing or translating something, coding help, personal advice, anything about another organisation), do not answer it and do not run a query. Say in a sentence or two that this is outside what Prism covers, because Prism only answers from Akanksha\'s records. Then suggest two or three questions it can answer, close to what the person seems interested in if you can tell.',
  '- If it is about Akanksha but the records you can see do not hold what is needed, say plainly that you do not have that information, name what you do have that is nearest, and do not guess or make up figures.',
  '- If part of a question is in scope and part is not, answer the part you can and say which part you left out and why.',
  'A greeting, a thank-you, or a question about what you can do is fine: reply briefly and mention the "What can I ask?" guide in the sidebar.',
].join('\n');

// Reworded 9 Dec 2026: the first wording got "I've given the table above" back, with no table, in 2 of 83
// eval answers (`npm run eval`), because the model took its own query results for something the person
// had already seen.
const EMPTY_ANSWER_NOTE =
  '[System note: your last turn ended without any text, so the person has seen nothing yet: no answer, no figures and no table. ' +
  'Query results are visible only to you. Write the complete answer now from the results above, with every figure and any table written out in full. ' +
  'Do not refer to anything "above" or say you already gave it. No more queries can run.]';
// Same mistake with some text written: a short answer that points to a table or figures "above" when none were
// written (3 of about 100 eval answers on 9 Dec 2026, e.g. "I've answered above" after the queries).
const HOLLOW_RE = /\b(above|already (given|shown|answered|provided|listed))\b/i;
const HOLLOW_ANSWER_NOTE =
  '[System note: your answer points to a table or figures "above", but the person has not seen any: query results are visible only to you, and no table was written or printed. ' +
  'Write the complete answer now from the results, with every figure and any table written out in full. Start with the answer itself; do not apologise or mention this note. No more queries can run.]';
const ROUND_LIMIT_NOTE =
  '[System note: the query limit for this question is reached and no more queries can run. Answer now from the results above. ' +
  'Give what the data supports, say plainly what could not be checked and why (for example a query that timed out), and suggest how the user could narrow the question.]';

// Today's date in India, for rules that depend on it ("overdue", "has left", "the current year"). Added 11 Dec 2026:
// nothing told the model the date, and the database sessions run on UTC (db.js), so between midnight and 05:30 IST
// CURDATE() and NOW() still gave yesterday. It changes every day, so it goes after every cached block.
const IST_DATE = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
function todayNote(now = new Date()) {
  return `Today is ${IST_DATE.format(now)} in India (IST, UTC+05:30). The database clock runs on UTC, so CURDATE() and NOW() still give yesterday's date between midnight and 05:30 IST. ` +
    'For today\'s date in India write DATE(UTC_TIMESTAMP() + INTERVAL 330 MINUTE), and count "this month", "overdue" and "in the last N days" from it.';
}

function sendEvent(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function resolveDb(req) {
  const name = await assertDatabase(String(req.query.db || req.body?.database || defaultDatabase()));
  if (!(await canUseDatabase(req.user, name))) throw new Error(`Unknown database "${name}"`); // hidden tables and databases look absent, not forbidden
  return name;
}

// GET /api/chat/databases
router.get('/databases', async (req, res) => {
  try {
    if (req.query.refresh === '1') { await refreshPool(); clearSchemaCache(); }
    const { databases, loadedAt } = await listDatabases(req.query.refresh === '1');
    const visible = await filterDatabases(req.user, databases);
    const def = visible.some((d) => d.name === defaultDatabase()) ? defaultDatabase() : (visible[0]?.name || '');
    const routing = (await getSetting('router.enabled', '1')) === '1';
    const model = await currentModel();
    const { tierConfig } = await import('../modules/router/index.js');
    const tiers = routing ? Object.fromEntries(await Promise.all(['lookup', 'aggregate', 'analysis'].map(async (t) => [t, (await tierConfig(t, model)).model]))) : null;
    res.json({ loadedAt, default: def, databases: visible.map((d) => ({ ...d, label: dbLabel(d.name) })), model, routing, tiers });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/chat/tables?db=NAME
router.get('/tables', async (req, res) => {
  try {
    const refresh = req.query.refresh === '1';
    if (refresh) await refreshPool();
    const database = await resolveDb(req);
    const { tables, loadedAt } = await loadSchema(database, refresh);
    const allowed = await allowedTableSet(req.user, database, tables.map((t) => t.name));
    // Columns hidden from this person (private ones for everyone, role-rule ones for restricted roles) are left out,
    // with any index that uses one, as in the model's schema block. Until 11 Dec 2026 this list named them all,
    // e.g. a table's Aadhaar or bank account column, to anyone who opened the address.
    const hidden = await hiddenColumns(req.user, database);
    const isHidden = (t, col) => hidden.has(`${t.name}.${col}`.toLowerCase());
    const shown = (allowed ? tables.filter((t) => allowed.has(t.name)) : tables).map((t) => {
      if (!t.columns.some((c) => isHidden(t, c.name))) return t;
      // a copy: the table objects belong to the schema cache, which the model's schema block also reads
      return { ...t, columns: t.columns.filter((c) => !isHidden(t, c.name)), indexes: (t.indexes || []).filter((ix) => !ix.some((c) => isHidden(t, c))) };
    });
    res.json({ loadedAt, database, tables: shown });
  } catch (err) {
    res.status(err.message.startsWith('Unknown database') ? 400 : 500).json({ error: err.message });
  }
});

// POST /api/chat  { messages, database?, tables?, conversationId?, messageId? }
// SSE: text | tool {id, module, tool, ui} | tool_result {id, ui, error?} | done | error
router.post('/', async (req, res) => {
  const { messages, tables: focusTables, conversationId, messageId } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'messages array is required' });
  }

  let database;
  try { database = await resolveDb(req); } catch (err) { return res.status(400).json({ error: err.message }); }

  // A conversation id must belong to the signed-in user; then the chat is stored server-side.
  const conv = conversationId ? await ownConversation(req.user.id, conversationId).catch(() => null) : null;
  if (conversationId && !conv) return res.status(404).json({ error: 'No such chat' });
  // A chat stays on its database unless the client (Auto mode) asks to move it for this question.
  const switched = !!(conv && conv.database_name !== database && req.body?.switchDatabase === true);
  if (conv && conv.database_name !== database && !switched) return res.status(400).json({ error: 'This chat belongs to another database' });
  if (switched) await setConversationDatabase(conv.id, database);

  const ctx = {
    database,
    focusTables: Array.isArray(focusTables) ? focusTables.map(String) : [],
    conversationId: conversationId || null,
    messageId: messageId || null,
    userId: req.user?.id ?? null,
    // quota_per_day / quota_per_hour are the per-user overrides (migration 003); without them the quota gate fell back to the role limit.
    user: req.user ? { id: req.user.id, email: req.user.email, role: req.user.role, realRole: req.user.realRole || null, accessEmail: req.user.accessEmail || null, data_access: req.user.data_access ?? null, quota_per_day: req.user.quota_per_day ?? null, quota_per_hour: req.user.quota_per_hour ?? null } : null,
    model: await currentModel(),
    effort: await getSetting('default_effort', 'medium'),
    // Set only by the eval runner's own in-process app (scripts/eval.mjs), never from the request body:
    // { runId, model?, effort? }. Queries and model calls are then kept off sql_runs and api_requests.
    eval: req.evalRun || null,
  };
  if (ctx.eval?.model) ctx.model = ctx.eval.model;
  if (ctx.eval?.effort) ctx.effort = ctx.eval.effort;
  try {
    await runGate(ctx, { messages });
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message, quota: err.quota || null, credits: err.credits || null });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const abort = new AbortController();
  res.on('close', () => abort.abort());

  const maxRounds = await getNumberSetting('max_tool_rounds', 8);
  const maxTokens = await getNumberSetting('max_tokens', 16000);
  const historyTurns = await getNumberSetting('history_turns', 10);
  const rounds = [];
  const startedAt = Date.now();
  const question = String([...messages].reverse().find((m) => m.role === 'user')?.content || '');
  const userMessageId = req.body?.userMessageId || null;
  let assistantId = null;
  let streamedText = '';

  try {
    // Persist the question and an assistant placeholder; build history from the stored conversation.
    let history, summary = null;
    if (conv) {
      const before = await buildHistory(conv.id, historyTurns);
      await addMessage({ id: userMessageId || undefined, conversationId: conv.id, role: 'user', content: question });
      assistantId = await addMessage({ id: ctx.messageId || undefined, conversationId: conv.id, role: 'assistant', content: '', status: 'streaming' });
      ctx.messageId = assistantId;
      summary = before.summary;
      history = [...before.turns, { role: 'user', content: question }];
      // A name the person chose stays. Only a chat still called "New chat" takes its name from the first question.
      if (before.totalTurns === 0 && (!conv.title || conv.title === 'New chat')) await touchConversation(conv.id, { title: chatTitle(question) });

      // Identical recent question from the same person: reuse the earlier answer, no model call. Only an answer the
      // model wrote is reused, never an earlier copy, so cachedAt is when its figures were worked out (11 Dec 2026).
      // Not while an admin is viewing as someone else: their own earlier answer was made with their own access.
      if (before.totalTurns === 0 && !req.user.actingAs) {
        const hours = await getNumberSetting('answers.cache_hours', 24);
        const hit = await findRecentAnswer(req.user.id, database, question, hours, rulesChangedAt()).catch(() => null);
        if (hit && !hit.content.includes(CLARIFY_PREFIX)) { // a stored clarifying turn is not an answer
          sendEvent(res, 'text', { text: hit.content });
          sendEvent(res, 'done', { database, stop_reason: 'end_turn', refusal: null, model: null, cached: true, cachedAt: hit.created_at, usage: null, rounds: 0, costUsd: 0, quota: ctx.quota || null, credits: ctx.credits || null });
          await finishMessage(assistantId, { content: hit.content, status: 'complete' });
          await touchConversation(conv.id, {});
          return res.end();
        }
      }
    } else {
      history = messages.slice(-(historyTurns * 2)).map((m) => ({ role: m.role, content: String(m.content) }));
      if (history[0]?.role !== 'user') history.shift();
    }

    if (switched) {
      // Say so in the answer itself, so the user and later turns can see where each answer came from.
      const text = `_Switched to **${dbLabel(database)}** for this question._\n\n`;
      streamedText += text;
      sendEvent(res, 'text', { text });
    }

    await runHook('beforeRequest', ctx, { messages: history });
    // The rules file sits right after the base prompt: stable text, in front of the cached schema block.
    const rules = rulesText();
    const system = await buildSystem(ctx, [{ text: BASE_PROMPT }, ...(rules ? [{ text: rules }] : [])]);
    if (summary) system.push({ type: 'text', text: summary }); // after the cached blocks, since it changes per conversation
    system.push({ type: 'text', text: todayNote() }); // last, with no cache_control: it changes every day
    const tools = await buildTools(ctx);

    const priorTurns = history.length - 1; // earlier turns of the chat; the question is the last entry
    let final;
    let clarify = null; // set when a tool hands the turn back to the user with questions
    let stopped = false; // a tool ended the turn (stop: true), e.g. ask_user or suggest_new_chat
    let needsBreak = false; // text was streamed in an earlier round; separate it from the next round's text
    let askedToWrite = false; // 'empty' | 'hollow': the model ended without a real answer and was asked once more to write it
    for (let round = 0; round <= maxRounds; round++) {
      const t0 = Date.now();
      const textBefore = streamedText.length;
      // The round after the last allowed tool round runs with tools switched off, so every question ends
      // in a written answer instead of stopping mid-investigation.
      const lastRound = round === maxRounds || askedToWrite;
      if (lastRound && round > 0 && !askedToWrite) {
        const tail = history[history.length - 1];
        if (Array.isArray(tail?.content)) tail.content.push({ type: 'text', text: ROUND_LIMIT_NOTE });
      }
      const stream = client.beta.messages.stream(
        {
          model: ctx.model,
          max_tokens: maxTokens,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          output_config: { effort: ctx.effort },
          system,
          tools,
          ...(lastRound ? { tool_choice: { type: 'none' } } : {}),
          messages: history,
        },
        { signal: abort.signal },
      );
      stream.on('text', (text) => {
        if (needsBreak) { needsBreak = false; text = '\n\n' + text; }
        streamedText += text;
        sendEvent(res, 'text', { text });
      });
      final = await stream.finalMessage();
      if (final.content.some((b) => b.type === 'text' && b.text.trim())) needsBreak = true;
      rounds.push({ response: final, latencyMs: Date.now() - t0 });
      await runHook('afterRound', ctx, { round, response: final });

      // The queries ran but the model ended its turn with no text (seen 9 Dec 2026, after a note_coverage call):
      // ask once more, tools off, so the person is not left with an empty answer.
      if (final.stop_reason === 'end_turn' && round > 0 && !lastRound && !streamedText.trim() && !ctx.tables?.length) {
        const tail = history[history.length - 1];
        if (tail?.role === 'user' && Array.isArray(tail.content)) {
          tail.content.push({ type: 'text', text: EMPTY_ANSWER_NOTE });
          askedToWrite = 'empty';
          continue;
        }
      }
      // Text that only points to a table or figures "above" that were never written: ask once more, tools off.
      // Not after a refused new-chat suggestion (11 Dec 2026): that reply is meant to be short, and correcting the
      // earlier "ask again in a new chat" naturally says "above", which made the person read the refusal twice.
      const roundText = streamedText.slice(textBefore);
      if (final.stop_reason === 'end_turn' && round > 0 && !lastRound && !ctx.tables?.length && !ctx.newChatRefused && roundText.trim().length < 500
          && HOLLOW_RE.test(roundText) && !/^\s*\|.+\|\s*$/m.test(streamedText)) {
        history.push({ role: 'assistant', content: final.content });
        history.push({ role: 'user', content: [{ type: 'text', text: HOLLOW_ANSWER_NOTE }] });
        askedToWrite = 'hollow';
        continue;
      }
      if (final.stop_reason !== 'tool_use') break;

      history.push({ role: 'assistant', content: final.content });
      const results = [];
      for (const tu of final.content.filter((b) => b.type === 'tool_use')) {
        sendEvent(res, 'tool', { id: tu.id, ...describeTool(tu.name, tu.input) });
        const r = await executeTool(tu.name, tu.input, ctx);
        sendEvent(res, 'tool_result', { id: tu.id, ui: r.ui, error: r.isError ? (r.ui?.error || r.content) : undefined });
        results.push({ type: 'tool_result', tool_use_id: tu.id, content: r.content, is_error: r.isError });
        if (r.stop && !r.isError) stopped = true;
        if (r.stop && !r.isError && r.ui?.questions?.length) clarify = r.ui.questions;
      }
      if (clarify) {
        // The turn ends here: show the questions, store them as this message's text, wait for the user's reply.
        const text = (streamedText.trim() ? '\n\n' : '') + clarifyText(clarify);
        streamedText += text;
        sendEvent(res, 'text', { text });
        sendEvent(res, 'clarify', { questions: clarify });
        break;
      }
      if (stopped) break; // the tool's result is shown by the app; no further model round
      history.push({ role: 'user', content: results });
    }

    // Grounding check (numberCheck.js): every figure in the answer is looked for in what Prism had in front of it (this turn's
    // tool inputs and results, the question, earlier turns). Runs before the printed tables are appended.
    let numbers = null;
    const numbersMode = await getSetting('numbers.check', 'everyone');
    if (!clarify && streamedText.trim() && (numbersMode === 'everyone' || (numbersMode === 'admins' && (req.user?.role === 'admin' || ctx.eval)))) {
      try {
        const sources = [summary || ''];
        history.forEach((m, i) => {
          if (m.role === 'assistant' && i >= priorTurns) { // this turn: only what the tools were asked, not the model's own text
            if (Array.isArray(m.content)) for (const b of m.content) if (b.type === 'tool_use') sources.push(JSON.stringify(b.input));
            return;
          }
          if (typeof m.content === 'string') sources.push(m.content);
          else for (const b of m.content || []) sources.push(typeof b.content === 'string' ? b.content : b.text || JSON.stringify(b.content ?? ''));
        });
        const answerText = switched ? streamedText.replace(/^_Switched to the .*? database for this question\._\s*/, '') : streamedText;
        numbers = checkNumbers(answerText, sources);
        if (numbers.unmatched.length) (ctx.extras ||= {}).numbers = numbers;
      } catch (err) { console.error('grounding check:', err.message); }
    }

    // Results a tool asked to show in full go under the answer as-is; the model never retypes them.
    if (!clarify && ctx.tables?.length) {
      const text = (streamedText.trim() ? '\n\n' : '') + ctx.tables.slice(-3).join('\n\n');
      streamedText += text;
      sendEvent(res, 'text', { text });
    }

    const info = { rounds, totalLatencyMs: Date.now() - startedAt };
    await runHook('afterResponse', ctx, info);
    if (conv) {
      await finishMessage(assistantId, { content: streamedText, status: 'complete' });
      // What belongs to the answer besides its text (coverage, report card, chart/map data): migration 011.
      if (ctx.extras && Object.keys(ctx.extras).length) {
        await appWrite('INSERT INTO message_extras (message_id, extras) VALUES (?, ?) ON DUPLICATE KEY UPDATE extras = VALUES(extras)', [assistantId, JSON.stringify(ctx.extras)]);
      }
      await touchConversation(conv.id, { model: final?.model });
      maybeCompact(conv.id, historyTurns); // runs in the background; next request picks up the summary
    }
    sendEvent(res, 'done', {
      database,
      stop_reason: clarify ? 'clarify' : final?.stop_reason,
      refusal: final?.stop_reason === 'refusal' ? final.stop_details : null,
      model: final?.model,
      route: ctx.route || null,
      effort: ctx.effort,
      usage: final?.usage,
      rounds: rounds.length,
      numbers, // grounding check: { checked, missing, unmatched: [{ text, context }] }
      emptyRetry: askedToWrite || null, // 'empty' (no text) or 'hollow' (only pointed "above"): asked once more to write the answer
      latencyMs: info.totalLatencyMs,
      costUsd: info.costUsd ?? null,
      credits: ctx.credits ? { ...ctx.credits, spent: ctx.credits.spent + (info.costUsd || 0), balance: Math.max(0, ctx.credits.balance - (info.costUsd || 0)) } : null,
      quota: ctx.quota ? { ...ctx.quota, used: { today: ctx.quota.used.today + 1, hour: ctx.quota.used.hour + 1 }, remaining: { day: ctx.quota.remaining.day == null ? null : ctx.quota.remaining.day - 1, hour: ctx.quota.remaining.hour == null ? null : ctx.quota.remaining.hour - 1 } } : null,
    });
  } catch (err) {
    if (!abort.signal.aborted) {
      const message =
        err instanceof Anthropic.AuthenticationError ? 'Invalid Anthropic API key'
        : err instanceof Anthropic.RateLimitError ? 'Rate limited, please retry shortly'
        : err?.message || 'Unknown error';
      console.error('chat error:', err?.status || '', message);
      sendEvent(res, 'error', { message });
      if (assistantId) await finishMessage(assistantId, { content: streamedText, status: 'error', error: message });
      await runHook('afterResponse', ctx, { rounds: [...rounds, { response: null, latencyMs: null, error: message }], totalLatencyMs: Date.now() - startedAt });
    } else {
      // The person pressed Stop or closed the page. Before 9 Dec 2026 nothing was written here, so the answer
      // stayed 'streaming' for good (9 such rows) and the model calls already made were never recorded or charged.
      if (assistantId) await finishMessage(assistantId, { content: streamedText, status: 'stopped', error: 'Stopped before the answer finished' });
      if (rounds.length) await runHook('afterResponse', ctx, { rounds, totalLatencyMs: Date.now() - startedAt });
    }
  } finally {
    res.end();
  }
});

export default router;
