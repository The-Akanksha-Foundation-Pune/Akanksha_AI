// Since 11 Dec 2026 (user report: "What is the students number in Pune" in a chat fixed on Budget got a refusal
// and no button) the model also calls it when no rule covers the question but it plainly belongs to other
// records; the database may then be empty and the app's Auto picker chooses.
// New-chat hand-off (user request, 8 Dec 2026). When the rules send a question to records this chat does not
// open (staff, consultants, alumni, visits, RAZ), Prism says so and asks the person to ask again in a new chat.
// suggest_new_chat gives that request a shape the app can act on: a button under the answer that opens a new
// chat on the database the rules name and asks the question there, so the person does not retype it.
//
// The turn ends with the call (stop: true), so declining costs no extra model round. The database is kept only
// if it exists and this person may open it; otherwise it is left empty and the app's Auto picker chooses. The
// suggestion is stored with the answer (message_extras, migration 011), so a reopened chat keeps the button.
// The client draws it in client/src/modules/newchat.jsx. Switch off with module.newchat.enabled = 0.
//
// Once the new chat exists, POST /started records its id on the answer (newChat.startedChatId), so the button
// stays disabled when the chat is reopened (user request, 8 Dec 2026).
import { Router } from 'express';
import { listDatabases, appDatabase } from '../../db.js';
import { canUseDatabase } from '../../access.js';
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

async function usableDatabase(name, ctx) {
  if (!name || name === ctx.database || name === appDatabase()) return '';
  const { databases } = await listDatabases();
  if (!databases.some((d) => d.name === name)) return '';
  return (await canUseDatabase(ctx.user, name)) ? name : '';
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
      'Write nothing after the call.',
  }],

  tools: [{
    definition: {
      name: 'suggest_new_chat',
      description: 'Offer the person a button that starts a new chat on the database the rules name and asks the question there. Use when the question belongs to records this chat does not open. Ends the turn.',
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
      // A hand-off ends the turn. After queries have run, the person is owed the answer to the part this chat
      // can answer: a two-part question once ended on a working note instead (11 Dec 2026).
      if (ctx.queriesRun) {
        return { content: 'No button was shown, because you have already run queries in this turn. Write the full answer to the part this chat can answer, then say in one sentence which records hold the other part and that the person can ask it in a new chat.' };
      }
      const database = await usableDatabase(clean(input?.database, 64), ctx);
      const newChat = { question, database };
      (ctx.extras ||= {}).newChat = newChat;
      return { content: 'The person sees a button that starts a new chat with this question. Stop here.', ui: { newChat }, stop: true };
    },
  }],

  routes,
};
