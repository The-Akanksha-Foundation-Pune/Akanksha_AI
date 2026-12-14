// Since 11 Dec 2026 (user report: "What is the students number in Pune" in a chat fixed on Budget got a refusal
// and no button) the model also calls it when no rule covers the question but it plainly belongs to other
// records; the database may then be empty and the app's Auto picker chooses.
// New-chat hand-off (user request, 8 Dec 2026). When the rules send a question to records this chat does not
// open (staff, consultants, alumni, visits, RAZ), Prism says so and asks the person to ask again in a new chat.
// suggest_new_chat gives that request a shape the app can act on: a button under the answer that opens a new
// chat on the database the rules name and asks the question there, so the person does not retype it.
//
// The turn ends with the call (stop: true), so declining costs no extra model round. The database is kept when
// it exists and this person may open it. When the model names none, one that does not exist, this chat's own
// or the app's database, it is left empty and the app's Auto picker chooses, as long as the person can open some
// database besides this chat's (otherwise there is no button either: see below). The suggestion is stored with the
// answer (message_extras, migration 011), so a reopened chat keeps the button. The client draws it in
// client/src/modules/newchat.jsx. Switch off with module.newchat.enabled = 0.
//
// No button when the database exists but this person may not open it (11 Dec 2026): a role limited to other
// databases, or Budget, Finance or pazy without Kaleidoscope Finance access. Nor when no database is named and
// this chat's is the only one the person can open: the picker would put the new chat back on the same records. Until then the button came with an
// empty database, the Auto picker (which offers only what the person can open) put the new chat on other
// records, Prism declined there and offered a new button, and every press was another charged question with
// no answer at the end. Now the tool tells the model to say plainly that Prism cannot answer this for them;
// the result has no stop, so the turn runs one more round for those sentences, and no button is stored.
//
// Once the new chat exists, POST /started records its id on the answer (newChat.startedChatId), so the button
// stays disabled when the chat is reopened (user request, 8 Dec 2026).
import { Router } from 'express';
import { listDatabases, appDatabase } from '../../db.js';
import { canUseDatabase, filterDatabases } from '../../access.js';
import { financeAllows, isFinanceDb } from '../../financeAccess.js';
import { appPool } from '../../appDb.js';

const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const ID = /^[0-9a-f-]{36}$/i;

const routes = Router();

// Only the person whose chat holds the answer can mark it, and only with a chat of their own.
routes.post('/started', async (req, res) => {
  const messageId = String(req.body?.messageId || '');
  const chatId = String(req.body?.chatId || '');
  if (!ID.test(messageId) || !ID.test(chatId)) return res.status(400).json({ error: 'messageId and chatId are required' });
  try {
    const [r] = await appPool().query(
      `UPDATE message_extras e
         JOIN messages m ON m.id = e.message_id
         JOIN conversations c ON c.id = m.conversation_id
          SET e.extras = JSON_SET(e.extras, '$.newChat.startedChatId', ?)
        WHERE e.message_id = ? AND c.user_id = ? AND JSON_EXTRACT(e.extras, '$.newChat') IS NOT NULL
          AND EXISTS (SELECT 1 FROM conversations x WHERE x.id = ? AND x.user_id = ?)`,
      [chatId, messageId, req.user.id, chatId, req.user.id],
    );
    res.json({ ok: r.affectedRows > 0 });
  } catch (err) {
    console.error('[newchat]', err.message);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// The database for the button: { database } with the name the model gave when this person may open it, or '' when
// it named none, one that does not exist, this chat's own or the app's database (the Auto picker chooses);
// { refused } with the database's own name when it exists but this person may not open it: no button at all.
// The name is matched in any case and without quotes or backticks (RULES.md writes names as `Budget`), so a
// known database is never taken for an unknown one, which would bring back the button that loops (11 Dec 2026).
// When the picker would choose, the person must be able to open some database other than this chat's: with only
// this one, the picker would choose it again and the button would loop the same way ({ refused: '' }; re-check,
// 11 Dec 2026).
async function targetDatabase(named, ctx) {
  const bare = String(named || '').replace(/[`'"]/g, '').trim();
  const { databases } = await listDatabases();
  const name = bare ? databases.find((d) => d.name.toLowerCase() === bare.toLowerCase())?.name : null;
  if (name && name !== ctx.database && name !== appDatabase()) return (await canUseDatabase(ctx.user, name)) ? { database: name } : { refused: name };
  const others = (await filterDatabases(ctx.user, databases)).filter((d) => d.name !== ctx.database && d.name !== appDatabase());
  return others.length ? { database: '' } : { refused: '' };
}

// What the model is told instead of a button. The Finance line only when Kaleidoscope is what closes the
// database (the same advice as the finance module's note); a role rule is not explained, since hidden databases
// look absent everywhere else too (access.js).
async function noAccessNote(name, ctx) {
  const finance = isFinanceDb(name) && !(await financeAllows(ctx.user, name));
  return 'No button is shown: this person cannot open the records the question you passed needs, so a new chat would not help them. ' +
    'Do not call suggest_new_chat again, and run no query for that question. ' +
    'Write one or two plain sentences telling them that Prism cannot answer that question for them, without naming any database, and follow any note in your instructions about their access. ' +
    (finance ? 'It is a budget, spending or finance question and their Kaleidoscope Finance access does not cover it: say that finance questions in Prism follow their Kaleidoscope Finance access, which the Finance team can grant. ' : '') +
    // After queries (one part of a two-part question answered here), the person is still owed that answer.
    (ctx.queriesRun ? 'You have already run queries in this turn: first write the full answer to the part this chat can answer, then those sentences about the other part. ' : '') +
    'If you already asked them to ask again in a new chat, say that a new chat would not help. ' +
    'Write it so it reads on its own: do not refer to anything "above".';
}

export default {
  name: 'newchat',
  order: 14, // static text, in front of the glossary's cache breakpoint

  prompt: () => [{
    text:
      'New chat hand-off. When a question is about Akanksha\'s records but belongs to records this chat does not open ' +
      '(the rules tell you to ask the person to ask again in a new chat, or the question is plainly about other data than this database holds: ' +
      'for example student numbers, attendance, assessment marks, staff or tickets asked in a budget chat), ' +
      'write one or two plain sentences saying which records answer it, then call suggest_new_chat with the question to ask there. ' +
      'Give the database the rules name for it; when no rule names one, give an empty database and the app chooses. ' +
      'Never end such an answer by telling the person to ask elsewhere without the call: the button is how they get there. ' +
      'Call it before any query, as the only thing you do in the turn. When a question has one part this chat can answer and one it cannot, do not call it: answer the first part and say in words where the other belongs. ' +
      'The hand-off comes before any clarifying question: never use ask_user for a question that belongs to other records (for example which POC is meant, asked outside the donor records). ' +
      'Do not call it for a question that is outside what Prism covers altogether, or for data this person has not been given access to. ' +
      'The app shows a button under your answer that starts that new chat and asks the question, so do not tell the person to retype it. ' +
      'Write the question the way the person would, complete on its own: keep their words, and fold in any detail from earlier turns that it depends on. ' +
      'Write nothing after the call, unless its result asks you to write something: then write what it asks for.',
  }],

  tools: [{
    definition: {
      name: 'suggest_new_chat',
      description: 'Offer the person a button that starts a new chat on the database the rules name and asks the question there. Use when the question belongs to records this chat does not open. Ends the turn, unless the result asks for a written reply.',
      input_schema: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'The question to ask in the new chat, complete on its own, in the person\'s words, e.g. "List of the Donor Relations team".' },
          database: { type: 'string', description: 'The database the rules name for this question, e.g. AFDW. Empty when no rule names one: the app then chooses.' },
        },
        required: ['question', 'database'],
        additionalProperties: false,
      },
      strict: true,
    },
    describe: () => ({}),
    async execute(input, ctx) {
      const question = clean(input?.question, 300);
      if (!question) throw new Error('question is required');
      // Once refused in this turn, a second call (with another or no database) gets the same answer, not a
      // button that would start the round again.
      if (ctx.newChatRefused) return { content: ctx.newChatRefused };
      const { database, refused } = await targetDatabase(clean(input?.database, 64), ctx);
      if (refused !== undefined) {
        ctx.newChatRefused = await noAccessNote(refused, ctx);
        // No stop, no ui and no button: the model writes the reply next round. noAccess keeps that reply out of
        // answer reuse (chats module), since it depends on the person's access, which can change.
        (ctx.extras ||= {}).noAccess = true;
        return { content: ctx.newChatRefused };
      }
      // A hand-off ends the turn. After queries have run, the person is owed the answer to the part this chat
      // can answer: a two-part question once ended on a working note instead (11 Dec 2026).
      if (ctx.queriesRun) {
        return { content: 'No button was shown, because you have already run queries in this turn. Write the full answer to the part this chat can answer, then say in one sentence which records hold the other part and that the person can ask it in a new chat.' };
      }
      const newChat = { question, database };
      (ctx.extras ||= {}).newChat = newChat;
      return { content: 'The person sees a button that starts a new chat with this question. Stop here.', ui: { newChat }, stop: true };
    },
  }],

  routes,
};
