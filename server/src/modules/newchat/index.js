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
      'New chat hand-off. When the rules tell you to ask the person to ask again in a new chat because the question belongs to records this chat does not open, ' +
      'write one or two plain sentences saying which records answer it, then call suggest_new_chat with the question to ask there and the database the rules name for it. ' +
      'The app shows a button under your answer that starts that new chat and asks the question, so do not tell the person to retype it. ' +
      'Write the question the way the person would, complete on its own: keep their words, and fold in any detail from earlier turns that it depends on. ' +
      'Do not call it for any other reason, and write nothing after the call.',
  }],

  tools: [{
    definition: {
      name: 'suggest_new_chat',
      description: 'Offer the person a button that starts a new chat on the database the rules name and asks the question there. Use only when the rules say to ask again in a new chat. Ends the turn.',
      input_schema: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'The question to ask in the new chat, complete on its own, in the person\'s words, e.g. "List of the Donor Relations team".' },
          database: { type: 'string', description: 'The database the rules name for this question, e.g. AFDW.' },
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
      const database = await usableDatabase(clean(input?.database, 64), ctx);
      const newChat = { question, database };
      (ctx.extras ||= {}).newChat = newChat;
      return { content: 'The person sees a button that starts a new chat with this question. Stop here.', ui: { newChat }, stop: true };
    },
  }],

  routes,
};
